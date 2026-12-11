// Personal Nuki Keypad codes per Hospitable reservation.
//
// Runs on the worker's cron trigger (see wrangler.toml). Each run:
//  1. reads the accepted reservations of the homes in NUKI_PROPERTIES from Hospitable;
//  2. makes a Keypad code in Nuki for each stay that starts within NUKI_CREATE_DAYS_BEFORE days,
//     named "SH <reservation code>", valid from check-in minus NUKI_EARLY_HOURS until check-out
//     plus NUKI_LATE_HOURS (so bag drop before check-in and after check-out works);
//  3. once that code shows up on the lock, sends it to the guest in the reservation thread,
//     NUKI_SEND_HOURS_BEFORE hours before check-in (only once: it checks the thread first);
//  4. moves a code when the dates change, and deletes codes of cancelled or finished stays.
// Codes it did not make (names not starting with "SH ") are never touched.
//
// Secrets: NUKI_API_TOKEN (Nuki Web API token), HOSPITABLE_TOKEN (already used by the booking worker).
// NUKI_SEND_MESSAGES = "0" makes and syncs codes but does not message guests (test mode).

const NUKI = 'https://api.nuki.io';
const HOSPITABLE = 'https://public.api.hospitable.com/v2';
const PREFIX = 'SH ';
const HOUR = 3600000;
const DAY = 24 * HOUR;

export async function runNuki(env) {
  if (!env.NUKI_API_TOKEN) return console.log('nuki: NUKI_API_TOKEN not set, skipping');
  const now = Date.now();
  const cfg = {
    createBefore: Number(env.NUKI_CREATE_DAYS_BEFORE || 7) * DAY,
    sendBefore: Number(env.NUKI_SEND_HOURS_BEFORE || 47) * HOUR,
    early: Number(env.NUKI_EARLY_HOURS || 4) * HOUR,
    late: Number(env.NUKI_LATE_HOURS || 3) * HOUR,
    send: env.NUKI_SEND_MESSAGES === '1',
  };

  const lockId = await smartlockId(env);
  const stays = await reservations(env, now);
  let auths = (await nuki(env, `/smartlock/${lockId}/auth`)).filter((a) => a.type === 13);
  const ours = auths.filter((a) => (a.name || '').startsWith(PREFIX));
  const usedCodes = new Set(auths.map((a) => String(a.code || '')));

  // Clean up: cancelled or finished stays, and duplicates.
  const seen = new Set();
  for (const a of ours) {
    const code = a.name.slice(PREFIX.length);
    const stay = stays.get(code);
    const until = Date.parse(a.allowedUntilDate || '') || 0;
    const finished = until && until < now - DAY;
    if (!stay || finished || seen.has(code)) {
      if (!stay && !finished && until > now) console.log(`nuki: ${code} no longer an accepted stay, deleting its code`);
      await nuki(env, `/smartlock/${lockId}/auth/${a.id}`, { method: 'DELETE' });
      continue;
    }
    seen.add(code);
  }

  for (const [code, r] of stays) {
    const checkIn = Date.parse(r.check_in);
    const checkOut = Date.parse(r.check_out);
    if (checkOut < now || checkIn - now > cfg.createBefore) continue;
    const from = new Date(checkIn - cfg.early).toISOString();
    const until = new Date(checkOut + cfg.late).toISOString();
    const auth = ours.find((a) => a.name === PREFIX + code);

    if (!auth) {
      const pin = newCode(usedCodes);
      usedCodes.add(pin);
      await nuki(env, `/smartlock/${lockId}/auth`, { method: 'PUT', body: { name: PREFIX + code, type: 13, code: Number(pin), ...window(from, until) } });
      console.log(`nuki: made a code for ${code} (${from} to ${until}); it is sent once the lock has it`);
      continue;
    }

    if (!sameTime(auth.allowedFromDate, from) || !sameTime(auth.allowedUntilDate, until)) {
      await nuki(env, `/smartlock/${lockId}/auth/${auth.id}`, { method: 'POST', body: { name: auth.name, code: auth.code, enabled: true, ...window(from, until) } });
      console.log(`nuki: moved the code of ${code} to ${from} to ${until}`);
    }

    if (checkIn - now > cfg.sendBefore) continue;
    if (!auth.code) { console.warn(`nuki: the lock lists no code for ${code}, cannot send it`); continue; }
    const pin = String(auth.code);
    const thread = await hospitable(env, `/reservations/${r.id}/messages`);
    if ((thread.data || []).some((m) => (m.body || '').includes(pin))) continue;
    if (!cfg.send) {
      console.log(`nuki: test mode, would send code to ${code} now`);
      continue;
    }
    await hospitable(env, `/reservations/${r.id}/messages`, { method: 'POST', body: JSON.stringify({ body: message(r, pin, env) }) });
    console.log(`nuki: sent the code to ${code}`);
  }
}

export async function smartlockId(env) {
  if (env.NUKI_SMARTLOCK_ID) return env.NUKI_SMARTLOCK_ID;
  const locks = await nuki(env, '/smartlock');
  if (locks.length !== 1) throw new Error(`nuki: found ${locks.length} locks, set NUKI_SMARTLOCK_ID to one of ${locks.map((l) => `${l.smartlockId} (${l.name})`).join(', ')}`);
  return locks[0].smartlockId;
}

// Accepted stays by reservation code, check-in from 60 days ago up to 8 days ahead.
export async function reservations(env, now) {
  const props = (env.NUKI_PROPERTIES || '').split(',').map((s) => s.trim()).filter(Boolean);
  const day = (t) => new Date(t).toISOString().slice(0, 10);
  const stays = new Map();
  for (let page = 1; page < 20; page++) {
    const q = new URLSearchParams({ start_date: day(now - 60 * DAY), end_date: day(now + 8 * DAY), include: 'guest', per_page: '100', page: String(page) });
    for (const p of props) q.append('properties[]', p);
    const res = await hospitable(env, `/reservations?${q}`);
    for (const r of res.data || []) {
      const status = r.reservation_status?.current?.category || r.status;
      if (status === 'accepted' && r.stay_type !== 'owner_stay') stays.set(r.code, r);
    }
    if (!res.meta || res.meta.current_page >= res.meta.last_page) break;
  }
  return stays;
}

// 6 digits 1-9, not starting with 12, not in use on this keypad.
function newCode(used) {
  for (;;) {
    const digits = crypto.getRandomValues(new Uint8Array(6));
    const pin = Array.from(digits, (b) => 1 + (b % 9)).join('');
    if (!pin.startsWith('12') && !used.has(pin) && new Set(pin).size > 2) return pin;
  }
}

function window(from, until) {
  return { allowedFromDate: from, allowedUntilDate: until, allowedWeekDays: 127, allowedFromTime: 0, allowedUntilTime: 0 };
}

function sameTime(a, b) {
  return Math.abs(Date.parse(a || '') - Date.parse(b)) < 60000;
}

const TEXT = {
  en: (n, pin, d) => `Hi ${n},\n\nYour personal door code for The Staal House is: ${pin}\n\nThe Nuki keypad is on the door frame, to the right of the front door. Just type the 6 digits: the door unlocks by itself, no confirm key or #. Please don't press the ◀ key (bottom left), it locks the door.\n\nThe code works from ${d.from} until ${d.until}.\n\nSee you soon,\nHank`,
  nl: (n, pin, d) => `Hoi ${n},\n\nJe persoonlijke deurcode voor The Staal House is: ${pin}\n\nHet Nuki-codepaneel zit op het kozijn, rechts van de voordeur. Toets gewoon de 6 cijfers in: de deur gaat vanzelf open, zonder bevestigtoets of #. Druk niet op de ◀-toets (linksonder), daarmee vergrendel je de deur.\n\nDe code werkt van ${d.from} tot ${d.until}.\n\nTot snel,\nHank`,
  fr: (n, pin, d) => `Bonjour ${n},\n\nVotre code personnel pour la porte de The Staal House est : ${pin}\n\nLe clavier Nuki est fixé sur le cadre, à droite de la porte d'entrée. Tapez simplement les 6 chiffres : la porte se déverrouille toute seule, pas de touche de validation ni de #. N'appuyez pas sur la touche ◀ (en bas à gauche), elle sert à verrouiller.\n\nLe code fonctionne du ${d.from} au ${d.until}.\n\nÀ bientôt,\nHank`,
  de: (n, pin, d) => `Hallo ${n},\n\nIhr persönlicher Türcode für The Staal House lautet: ${pin}\n\nDas Nuki-Keypad ist am Türrahmen rechts neben der Haustür. Tippen Sie einfach die 6 Ziffern ein: Die Tür entriegelt sich von selbst, ohne Bestätigungstaste oder #. Bitte nicht die ◀-Taste (unten links) drücken, sie verriegelt die Tür.\n\nDer Code gilt vom ${d.from} bis ${d.until}.\n\nBis bald,\nHank`,
  es: (n, pin, d) => `Hola ${n}:\n\nTu código personal de la puerta de The Staal House es: ${pin}\n\nEl teclado Nuki está en el marco, a la derecha de la puerta de entrada. Solo tienes que marcar los 6 dígitos: la puerta se abre sola, sin tecla de confirmación ni #. No pulses la tecla ◀ (abajo a la izquierda), sirve para cerrar con llave.\n\nEl código funciona desde el ${d.from} hasta el ${d.until}.\n\n¡Hasta pronto!\nHank`,
  it: (n, pin, d) => `Ciao ${n},\n\nil tuo codice personale per la porta di The Staal House è: ${pin}\n\nIl tastierino Nuki è sullo stipite, a destra della porta d'ingresso. Digita semplicemente le 6 cifre: la porta si sblocca da sola, senza tasto di conferma né #. Non premere il tasto ◀ (in basso a sinistra), serve a chiudere a chiave.\n\nIl codice funziona dal ${d.from} al ${d.until}.\n\nA presto,\nHank`,
};
const LOCALE = { en: 'en-GB', nl: 'nl-NL', fr: 'fr-FR', de: 'de-DE', es: 'es-ES', it: 'it-IT' };

function message(r, pin, env) {
  const lang = TEXT[r.conversation_language_code] ? r.conversation_language_code : 'en';
  const fmt = (t) => new Date(t).toLocaleString(LOCALE[lang], { timeZone: 'Europe/Amsterdam', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  const early = Number(env.NUKI_EARLY_HOURS || 4) * HOUR;
  const late = Number(env.NUKI_LATE_HOURS || 3) * HOUR;
  const name = r.guest?.first_name || r.guest?.full_name || '';
  return TEXT[lang](name, pin, { from: fmt(Date.parse(r.check_in) - early), until: fmt(Date.parse(r.check_out) + late) });
}

export async function nuki(env, path, { method = 'GET', body } = {}) {
  const r = await fetch(NUKI + path, {
    method,
    headers: { Authorization: `Bearer ${env.NUKI_API_TOKEN}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`Nuki ${method} ${path.replace(/\d{6,}/g, '…')} ${r.status}: ${await r.text()}`);
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}

async function hospitable(env, path, init = {}) {
  const r = await fetch(HOSPITABLE + path, {
    ...init,
    headers: { Authorization: `Bearer ${env.HOSPITABLE_TOKEN}`, Accept: 'application/json', 'Content-Type': 'application/json' },
  });
  if (!r.ok) throw new Error(`Hospitable ${r.status}: ${await r.text()}`);
  return r.json();
}
