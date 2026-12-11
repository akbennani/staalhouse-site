// Minut noise alerts -> friendly message to the current guest in Hospitable.
//
// Minut's API needs the paid Pro plan, but Minut emails every noise warning on every plan.
// A small Google Apps Script in the host's Gmail (../apps-script/minut-to-worker.gs) picks those
// emails up every minute and POSTs them here:
//
//   POST /minut-alert  { id, subject, body, date }   Authorization: Bearer <Google ID token>
//
// The ID token proves the call comes from the host's own Google account: Google checks it
// (tokeninfo), and its email must hash to MINUT_GOOGLE_EMAIL_SHA256 (so no address is in this repo):
//   lower case, for Gmail without dots, then SHA-256 in hex.
//
// What it does with an alert:
//  - 1st warning: a friendly message to the guest who is staying now ("please keep it down").
//  - 2nd warning: a firmer one (neighbours, house rules).
//  - 3rd warning and "it's quiet" emails: nothing to the guest; the host already gets Minut's own alert.
//  - The same message is never sent twice to a stay within MINUT_COOLDOWN_MINUTES.
//  - Between check-out and check-in (no guest), nothing is sent.
// The answer (JSON) says what happened, so the script can email the host a short summary.
//
// MINUT_SEND_MESSAGES = "0" is test mode: it finds the guest and the text, but sends nothing.

const HOSPITABLE = 'https://public.api.hospitable.com/v2';
const MIN = 60000;
const DAY = 86400000;

export async function minutAlert(env, req) {
  const who = await googleUser(env, req.headers.get('Authorization') || '');
  if (!who) return { status: 401, body: { error: 'Not allowed' } };

  const alert = await req.json();
  const kind = classify(alert.subject || '', alert.body || '');
  const send = env.MINUT_SEND_MESSAGES === '1';
  const out = { kind, test_mode: !send, subject: alert.subject || '' };
  if (kind.stage !== 1 && kind.stage !== 2) {
    console.log(`minut: ${kind.label}, nothing to send`);
    return { status: 200, body: { ...out, action: 'none' } };
  }

  const at = Date.parse(alert.date || '') || Date.now();
  const stay = await currentStay(env, at);
  if (!stay) {
    console.log(`minut: ${kind.label}, but nobody is staying now`);
    return { status: 200, body: { ...out, action: 'no_guest' } };
  }

  const text = message(stay, kind.stage);
  const guest = stay.guest?.first_name || stay.guest?.full_name || '';
  Object.assign(out, { reservation: stay.code, guest, platform: stay.platform, text });

  const cooldown = Number(env.MINUT_COOLDOWN_MINUTES || 60) * MIN;
  const thread = await hospitable(env, `/reservations/${stay.id}/messages`);
  const recent = (thread.data || []).some((m) => m.body === text && Date.now() - Date.parse(m.created_at) < cooldown);
  if (recent) {
    console.log(`minut: ${stay.code} already got this message recently`);
    return { status: 200, body: { ...out, action: 'already_sent' } };
  }

  if (!send) {
    console.log(`minut: test mode, would send warning ${kind.stage} to ${stay.code}`);
    return { status: 200, body: { ...out, action: 'would_send' } };
  }
  await hospitable(env, `/reservations/${stay.id}/messages`, { method: 'POST', body: JSON.stringify({ body: text }) });
  console.log(`minut: sent warning ${kind.stage} to ${stay.code}`);
  return { status: 200, body: { ...out, action: 'sent' } };
}

// Minut subjects look like "<home name>: <what happened>". Only the part after the colon counts,
// so a home named "Noise detector" does not make every email look like a noise alert.
export function classify(subject, body) {
  const what = subject.includes(':') ? subject.slice(subject.indexOf(':') + 1) : subject;
  const s = what.toLowerCase();
  const all = `${s}\n${body.toLowerCase()}`;
  if (/attached|removed|offline|online|battery|tamper|temperature|humidity|smok|mold|motion|alarm|crowd|occupan|password|invoice|order/.test(s)) return { stage: 0, label: 'not a noise alert' };
  if (/it.?s quiet|back to normal|resolved|dropped/.test(s)) return { stage: 0, label: 'noise resolved' };
  if (!/noise|sound|loud|disturb|db\b|decibel/.test(all)) return { stage: 0, label: 'not a noise alert' };
  if (/third|3rd/.test(all)) return { stage: 3, label: 'noise warning 3' };
  if (/second|2nd/.test(all)) return { stage: 2, label: 'noise warning 2' };
  return { stage: 1, label: 'noise warning 1' };
}

// The accepted guest stay of MINUT_PROPERTY that covers this moment (check-in to check-out).
async function currentStay(env, at) {
  const day = (t) => new Date(t).toISOString().slice(0, 10);
  const q = new URLSearchParams({ start_date: day(at - 31 * DAY), end_date: day(at + DAY), include: 'guest', per_page: '100' });
  q.append('properties[]', env.MINUT_PROPERTY);
  const res = await hospitable(env, `/reservations?${q}`);
  return (res.data || []).find((r) => {
    const status = r.reservation_status?.current?.category || r.status;
    return status === 'accepted' && r.stay_type !== 'owner_stay' && Date.parse(r.check_in) <= at && at < Date.parse(r.check_out);
  });
}

const TEXT = {
  en: [
    (n) => `Hi ${n},\n\nOur noise sensor shows it's getting quite loud in the house right now. Could you please keep it down a little? Sound carries easily to the neighbours, especially in the evening and with the windows at the back open.\n\nThanks so much, and enjoy your stay!\nHank`,
    (n) => `Hi ${n},\n\nThe noise level in the house is still high. Please lower the volume now and keep the windows at the back closed: the neighbours are bothered by it. As mentioned in the house rules, it has to be quiet after 10 PM.\n\nThank you for your understanding,\nHank`,
  ],
  nl: [
    (n) => `Hoi ${n},\n\nOnze geluidssensor ziet dat het nu behoorlijk luid is in het huis. Willen jullie het iets zachter doen? Geluid draagt makkelijk naar de buren, zeker 's avonds en met de ramen aan de achterkant open.\n\nDank je wel, en geniet van jullie verblijf!\nHank`,
    (n) => `Hoi ${n},\n\nHet geluid in het huis is nog steeds hoog. Wil je het nu zachter zetten en de ramen aan de achterkant dichthouden? De buren hebben er last van. Zoals in de huisregels staat, moet het na 22:00 stil zijn.\n\nBedankt voor je begrip,\nHank`,
  ],
  fr: [
    (n) => `Bonjour ${n},\n\nNotre capteur de bruit indique que le niveau sonore est assez élevé dans la maison en ce moment. Pourriez-vous baisser un peu le volume ? Le son porte facilement chez les voisins, surtout le soir et avec les fenêtres de l'arrière ouvertes.\n\nMerci beaucoup et bon séjour !\nHank`,
    (n) => `Bonjour ${n},\n\nLe niveau sonore dans la maison est toujours élevé. Merci de baisser le volume maintenant et de garder les fenêtres de l'arrière fermées : les voisins sont dérangés. Comme indiqué dans le règlement intérieur, le calme est de rigueur après 22h.\n\nMerci de votre compréhension,\nHank`,
  ],
  de: [
    (n) => `Hallo ${n},\n\nUnser Geräuschsensor zeigt, dass es im Haus gerade ziemlich laut ist. Könnten Sie es bitte etwas leiser machen? Der Schall dringt leicht zu den Nachbarn, besonders abends und bei offenen Fenstern auf der Rückseite.\n\nVielen Dank und einen schönen Aufenthalt!\nHank`,
    (n) => `Hallo ${n},\n\nDie Lautstärke im Haus ist immer noch hoch. Bitte machen Sie jetzt leiser und halten Sie die Fenster auf der Rückseite geschlossen: Die Nachbarn fühlen sich gestört. Laut Hausordnung ist ab 22 Uhr Ruhe.\n\nDanke für Ihr Verständnis,\nHank`,
  ],
  es: [
    (n) => `Hola ${n}:\n\nNuestro sensor de ruido indica que ahora mismo hay bastante ruido en la casa. ¿Podríais bajar un poco el volumen? El sonido llega fácilmente a los vecinos, sobre todo por la noche y con las ventanas de atrás abiertas.\n\n¡Muchas gracias y disfrutad de la estancia!\nHank`,
    (n) => `Hola ${n}:\n\nEl nivel de ruido en la casa sigue siendo alto. Por favor, bajad el volumen ahora y mantened cerradas las ventanas de atrás: los vecinos se están quejando. Como indican las normas de la casa, a partir de las 22:00 hay que guardar silencio.\n\nGracias por vuestra comprensión,\nHank`,
  ],
  it: [
    (n) => `Ciao ${n},\n\nil nostro sensore di rumore indica che in casa c'è parecchio rumore in questo momento. Potreste abbassare un po' il volume? Il suono arriva facilmente ai vicini, soprattutto la sera e con le finestre sul retro aperte.\n\nGrazie mille e buon soggiorno!\nHank`,
    (n) => `Ciao ${n},\n\nil livello di rumore in casa è ancora alto. Per favore abbassate il volume adesso e tenete chiuse le finestre sul retro: i vicini sono disturbati. Come indicato nelle regole della casa, dopo le 22:00 è richiesto silenzio.\n\nGrazie per la comprensione,\nHank`,
  ],
};

export function message(r, stage) {
  const lang = TEXT[r.conversation_language_code] ? r.conversation_language_code : 'en';
  const name = r.guest?.first_name || r.guest?.full_name || '';
  return TEXT[lang][stage - 1](name).replace(/^(Hi|Hoi|Bonjour|Hallo|Hola|Ciao) ([,:])/, '$1$2');
}

// Returns the Google account email if the bearer token is a valid Google ID token of the host.
export async function googleUser(env, auth) {
  const token = auth.replace(/^Bearer\s+/i, '');
  if (!token || !env.MINUT_GOOGLE_EMAIL_SHA256) return null;
  const r = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(token)}`);
  if (!r.ok) return null;
  const t = await r.json();
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(t.iss) || String(t.email_verified) !== 'true') return null;
  if (Number(t.exp) * 1000 < Date.now()) return null;
  if (env.MINUT_GOOGLE_AUD && t.aud !== env.MINUT_GOOGLE_AUD) return null;
  const hash = await sha256(normalEmail(t.email || ''));
  return hash === env.MINUT_GOOGLE_EMAIL_SHA256.toLowerCase() ? t.email : null;
}

// Lower case; for Gmail also without dots in the name (Gmail ignores them).
function normalEmail(e) {
  const [name, domain] = e.trim().toLowerCase().split('@');
  return `${domain === 'gmail.com' ? name.replace(/\./g, '') : name}@${domain}`;
}

async function sha256(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function hospitable(env, path, init = {}) {
  const r = await fetch(HOSPITABLE + path, {
    ...init,
    headers: { Authorization: `Bearer ${env.HOSPITABLE_TOKEN}`, Accept: 'application/json', 'Content-Type': 'application/json' },
  });
  if (!r.ok) throw new Error(`Hospitable ${r.status}: ${await r.text()}`);
  return r.json();
}
