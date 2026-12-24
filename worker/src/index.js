// Direct booking backend for staalhouse.com.
// GET  /quote?home=staal&arrive=YYYY-MM-DD&leave=YYYY-MM-DD&guests=N  -> live price + availability from Hospitable
// POST /checkout  {home, arrive, leave, guests, name, email, message}  -> Stripe Checkout URL for a 1/3 deposit
// POST /stripe-webhook  -> on payment, blocks the dates in Hospitable (or refunds if they are gone)
// POST /minut-alert     -> Minut noise email (via Apps Script) -> friendly message to the current guest (src/minut.js)
// GET  /nuki-arrivals   -> guests who used their own Keypad code, for the host's 'guest is in' email (src/arrivals.js)

import { runNuki } from './nuki.js';
import { minutAlert } from './minut.js';
import { nukiArrivals } from './arrivals.js';

const HOMES = {
  staal: { uuid: 'c38894d5-b84b-4819-a6d5-fea30183cc75', name: 'The Staal House', maxGuests: 4, feeVar: 'CLEANING_FEE_STAAL', page: '/' },
  designer: { uuid: '0a74b582-9202-4ec3-a805-c6fdc2ca4a5c', name: 'The Designer Room', maxGuests: 2, feeVar: 'CLEANING_FEE_DESIGNER', page: '/designer-room.html' },
};
const HOSPITABLE = 'https://public.api.hospitable.com/v2';
const STRIPE = 'https://api.stripe.com/v1';
const DAY = 86400000;

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runNuki(env).catch((e) => console.error(e.stack || e)));
  },
  async fetch(req, env) {
    const url = new URL(req.url);
    const cors = {
      'Access-Control-Allow-Origin': env.SITE_ORIGIN,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Vary': 'Origin',
    };
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    try {
      if (url.pathname === '/quote' && req.method === 'GET') {
        const p = Object.fromEntries(url.searchParams);
        return json(await quote(env, p), 200, cors);
      }
      if (url.pathname === '/availability' && req.method === 'GET') {
        const p = Object.fromEntries(url.searchParams);
        return json(await availability(env, p), 200, { ...cors, 'Cache-Control': 'public, max-age=60' });
      }
      if (url.pathname === '/checkout' && req.method === 'POST') {
        return json(await checkout(env, await req.json()), 200, cors);
      }
      if (url.pathname === '/minut-alert' && req.method === 'POST') {
        const r = await minutAlert(env, req);
        return json(r.body, r.status);
      }
      if (url.pathname === '/nuki-arrivals' && req.method === 'GET') {
        const r = await nukiArrivals(env, req);
        return json(r.body, r.status);
      }
      if (url.pathname === '/stripe-webhook' && req.method === 'POST') {
        return await webhook(env, req);
      }
      return json({ error: 'Not found' }, 404, cors);
    } catch (e) {
      const status = e instanceof UserError ? 400 : 500;
      if (status === 500) console.error(e.stack || e);
      return json({ error: status === 400 ? e.message : 'Something went wrong. Please try again or email info@staalhouse.com.' }, status, cors);
    }
  },
};

class UserError extends Error {}

function json(body, status, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

function parseDate(s, label) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) throw new UserError(`Please choose a valid ${label} date.`);
  const d = new Date(s + 'T00:00:00Z');
  if (isNaN(d)) throw new UserError(`Please choose a valid ${label} date.`);
  return d;
}
const iso = (d) => d.toISOString().slice(0, 10);

function taxRate(env, arrive) {
  const year = arrive.getUTCFullYear();
  if (year <= 2026) return Number(env.TOURIST_TAX_2026);
  return Number(env.TOURIST_TAX_2027);
}

function validate(env, p) {
  const home = HOMES[p.home];
  if (!home) throw new UserError('Unknown home.');
  const arrive = parseDate(p.arrive, 'arrival');
  const leave = parseDate(p.leave, 'departure');
  const today = new Date(iso(new Date()) + 'T00:00:00Z');
  if (arrive < today) throw new UserError('The arrival date is in the past.');
  if (leave <= arrive) throw new UserError('The departure date must be after the arrival date.');
  if ((leave - today) / DAY > Number(env.MAX_DAYS_AHEAD)) throw new UserError('These dates are too far ahead to book online. Please email info@staalhouse.com.');
  const guests = parseInt(p.guests, 10);
  if (!(guests >= 1 && guests <= home.maxGuests)) throw new UserError(`${home.name} sleeps up to ${home.maxGuests} guests.`);
  return { home, arrive, leave, guests, nights: Math.round((leave - arrive) / DAY) };
}

async function hospitable(env, path, init = {}) {
  const r = await fetch(HOSPITABLE + path, {
    ...init,
    headers: { Authorization: `Bearer ${env.HOSPITABLE_TOKEN}`, Accept: 'application/json', 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  if (!r.ok) throw new Error(`Hospitable ${r.status}: ${await r.text()}`);
  return r.json();
}

async function calendar(env, home, arrive, leave) {
  const q = `?start_date=${iso(arrive)}&end_date=${iso(leave)}`;
  const data = await hospitable(env, `/properties/${home.uuid}/calendar${q}`);
  const byDate = {};
  for (const d of data.data.days) byDate[d.date] = d;
  return byDate;
}

// Price and availability for a stay. Throws UserError when it cannot be booked.
async function priceStay(env, v, { ignoreNote, ownCode } = {}) {
  const days = await calendar(env, v.home, v.arrive, v.leave);
  const first = days[iso(v.arrive)];
  const last = days[iso(v.leave)];
  if (!first) throw new UserError('These dates cannot be booked online.');
  if (first.closed_for_checkin) throw new UserError('Check-in is not possible on this day. Please pick another arrival date.');
  if (last && last.closed_for_checkout) throw new UserError('Check-out is not possible on this day. Please pick another departure date.');
  if (first.min_stay && v.nights < first.min_stay) throw new UserError(`The minimum stay for these dates is ${first.min_stay} nights.`);
  const discount = Number(env.DIRECT_DISCOUNT) || 0;
  const nightly = [];
  for (let t = v.arrive.getTime(); t < v.leave.getTime(); t += DAY) {
    const date = iso(new Date(t));
    const d = days[date];
    const ours = d && ((ignoreNote && (d.note || '').includes(ignoreNote)) || (ownCode && d.reservation_code === ownCode));
    if (!d || (!d.status.available && !ours)) throw new UserError('Sorry, these dates are not available. Please try other dates.');
    if (d.price.currency !== 'EUR') throw new Error('Unexpected currency ' + d.price.currency);
    nightly.push({ date, amount: Math.round(d.price.amount * (1 - discount)) });
  }
  const stay = nightly.reduce((s, n) => s + n.amount, 0);
  const cleaning = Number(env[v.home.feeVar]) || 0;
  const rate = taxRate(env, v.arrive);
  const tax = Math.round((stay + cleaning) * rate);
  const total = stay + cleaning + tax;
  // Guests pay 1/3 of the total (incl. tourist tax) online; the rest on arrival.
  const deposit = Math.round(total / 3);
  return { nightly, stay, cleaning, tax, taxRate: rate, total, deposit, balance: total - deposit, currency: 'EUR' };
}

// Day-by-day availability for the calendar on the site (no prices, just what can be picked).
async function availability(env, p) {
  const home = HOMES[p.home];
  if (!home) throw new UserError('Unknown home.');
  const today = new Date(iso(new Date()) + 'T00:00:00Z');
  let from = p.from ? parseDate(p.from, 'start') : today;
  if (from < today) from = today;
  const last = new Date(today.getTime() + Number(env.MAX_DAYS_AHEAD) * DAY);
  let to = new Date(from.getTime() + 62 * DAY);
  if (to > last) to = last;
  if (to <= from) return { days: [] };
  const days = await calendar(env, home, from, to);
  return {
    maxDate: iso(last),
    days: Object.values(days).map((d) => ({
      date: d.date,
      available: !!d.status.available,
      checkin: !!d.status.available && !d.closed_for_checkin,
      checkout: !d.closed_for_checkout,
      minStay: d.min_stay || 1,
    })),
  };
}

async function quote(env, p) {
  const v = validate(env, p);
  const price = await priceStay(env, v);
  return { home: v.home.name, arrive: iso(v.arrive), leave: iso(v.leave), nights: v.nights, guests: v.guests, ...price };
}

function form(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, val] of Object.entries(obj)) {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (val === undefined || val === null) continue;
    if (typeof val === 'object') form(val, key, out);
    else out.append(key, String(val));
  }
  return out;
}

async function stripe(env, path, body, idempotencyKey) {
  const headers = { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const r = await fetch(STRIPE + path, { method: body ? 'POST' : 'GET', headers, body: body ? form(body) : undefined });
  const data = await r.json();
  if (!r.ok) throw new Error(`Stripe ${r.status}: ${JSON.stringify(data.error)}`);
  return data;
}

async function checkout(env, p) {
  const v = validate(env, p);
  const name = String(p.name || '').trim().slice(0, 100);
  const email = String(p.email || '').trim().slice(0, 200);
  if (!name) throw new UserError('Please fill in your name.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UserError('Please fill in a valid email address.');
  const message = String(p.message || '').trim().slice(0, 450);
  const price = await priceStay(env, v);
  const fmtDate = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const desc = `${fmtDate(v.arrive)} – ${fmtDate(v.leave)} · ${v.nights} nights · ${v.guests} guest${v.guests > 1 ? 's' : ''}`;
  const eur = (c) => '€' + (c / 100).toFixed(2);
  const items = [{ price_data: { currency: 'eur', unit_amount: price.deposit, product_data: {
    name: `Deposit · ${v.home.name}`,
    description: `${desc}. Total ${eur(price.total)} incl. ${eur(price.tax)} tourist tax. You pay 1/3 now; the remaining ${eur(price.balance)} is due on arrival.`,
  } }, quantity: 1 }];
  const metadata = { home: p.home, arrive: iso(v.arrive), leave: iso(v.leave), guests: String(v.guests), name, stay: String(price.stay), tax: String(price.tax), total: String(price.total), deposit: String(price.deposit), balance: String(price.balance), message };
  const session = await stripe(env, '/checkout/sessions', {
    mode: 'payment',
    line_items: items,
    customer_email: email,
    customer_creation: 'always',
    locale: 'auto',
    expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
    success_url: `${env.SITE_ORIGIN}/booking-confirmed.html?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${env.SITE_ORIGIN}${v.home.page}#book`,
    metadata,
    payment_intent_data: { receipt_email: email, description: `New direct booking · ${v.home.name} · ${desc} · ${name}`, metadata },
    phone_number_collection: { enabled: true },
  });
  return { url: session.url };
}

async function verifyStripeSignature(env, payload, header) {
  const parts = Object.fromEntries((header || '').split(',').map((kv) => kv.split('=')).filter((kv) => kv.length === 2).map(([k, v]) => [k, v]));
  const sigs = (header || '').split(',').filter((kv) => kv.startsWith('v1=')).map((kv) => kv.slice(3));
  const t = parts.t;
  if (!t || !sigs.length) return false;
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.STRIPE_WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${payload}`));
  const hex = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return sigs.some((s) => s.length === hex.length && timingSafeEqual(s, hex));
}
function timingSafeEqual(a, b) {
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function webhook(env, req) {
  const payload = await req.text();
  if (!(await verifyStripeSignature(env, payload, req.headers.get('Stripe-Signature')))) return new Response('Bad signature', { status: 400 });
  const event = JSON.parse(payload);
  if (event.type !== 'checkout.session.completed' && event.type !== 'checkout.session.async_payment_succeeded') return new Response('ignored');
  const s = event.data.object;
  if (s.payment_status !== 'paid' || !s.metadata || !HOMES[s.metadata.home]) return new Response('ignored');
  const m = s.metadata;
  const v = { home: HOMES[m.home], arrive: parseDate(m.arrive), leave: parseDate(m.leave) };
  v.nights = Math.round((v.leave - v.arrive) / DAY);
  // The session id is written into the calendar note, so a retried webhook sees its own block as available.
  const tag = `Stripe ${s.id}`;
  const code = 'WEB-' + s.id.slice(-8).toUpperCase();
  try {
    await priceStay(env, { ...v, guests: Number(m.guests) }, { ignoreNote: tag, ownCode: code });
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    // Dates were taken between quote and payment: refund in full.
    await stripe(env, '/refunds', { payment_intent: s.payment_intent, reason: 'duplicate', metadata: { why: 'dates no longer available' } }, `refund-${s.id}`);
    console.warn(`Refunded ${s.id}: ${e.message}`);
    return new Response('refunded');
  }
  const cal = await calendar(env, v.home, v.arrive, v.leave);
  const nights = [];
  for (let t = v.arrive.getTime(); t < v.leave.getTime(); t += DAY) nights.push(iso(new Date(t)));
  if (nights.every((d) => cal[d] && cal[d].reservation_code === code)) return new Response('already reserved');
  const email = s.customer_details?.email || '';
  const phone = s.customer_details?.phone || '';
  const note = `Direct booking via staalhouse.com: ${m.name} (${email}${phone ? ', ' + phone : ''}), ${m.guests} guests. Total €${(Number(m.total) / 100).toFixed(2)} incl. tourist tax; deposit €${(Number(m.deposit) / 100).toFixed(2)} paid, €${(Number(m.balance) / 100).toFixed(2)} due on arrival. ${tag}`;
  const total = Number(m.total);
  const tax = m.tax ? Number(m.tax) : Math.round(total - total / (1 + taxRate(env, v.arrive)));
  const stay = m.stay ? Number(m.stay) : total - tax;
  // "DUPONT Marie" style (surname first in capitals) is common on cards and forms.
  let parts = String(m.name).trim().split(/\s+/);
  if (parts.length > 1 && parts[0].length > 1 && parts[0] === parts[0].toUpperCase() && parts[1] !== parts[1].toUpperCase()) parts = [...parts.slice(1), parts[0]];
  try {
    await hospitable(env, '/reservations', { method: 'POST', body: JSON.stringify({
      property_id: v.home.uuid,
      check_in: m.arrive,
      check_out: m.leave,
      guests: { adults: Number(m.guests) },
      guest: { first_name: parts.slice(0, -1).join(' ') || parts[0], last_name: parts.length > 1 ? parts[parts.length - 1] : parts[0], email, ...(phone ? { phone } : {}) },
      language: 'en',
      channel: 'Direct (staalhouse.com)',
      reservation_code: code,
      notes: note,
      financials: { currency: 'EUR', accommodation: stay, pass_through_taxes: tax },
    }) });
    return new Response('reserved');
  } catch (e) {
    // Could not create a reservation: at least block the nights so nobody else can book them.
    console.error(`Reservation for ${s.id} failed, blocking instead: ${e.message}`);
  }
  const dates = [];
  for (let t = v.arrive.getTime(); t < v.leave.getTime(); t += DAY) dates.push({ date: iso(new Date(t)), available: false, note });
  await hospitable(env, `/properties/${v.home.uuid}/calendar`, { method: 'PUT', body: JSON.stringify({ dates }) });
  return new Response('booked');
}
