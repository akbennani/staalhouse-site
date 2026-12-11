// Minut noise emails -> booking worker -> friendly message to the guest in Hospitable.
//
// Runs in the host's own Google account (script.google.com), every minute:
//  1. finds new emails from Minut in Gmail;
//  2. sends each one to the booking worker (POST /minut-alert) with a Google ID token,
//     so the worker knows it comes from this account (no keys or passwords in this script);
//  3. when the worker messaged a guest (or would have, in test mode), emails the host a short summary.
// The worker decides what to do; see worker/src/minut.js.
//
// Also every 5 minutes: asks the worker (GET /nuki-arrivals) which guests opened the front door with
// their own Nuki Keypad code, and emails the host once per stay when the guest is in for the first time.
// See worker/src/arrivals.js.
//
// Setup: paste this file and appsscript.json into a new Apps Script project, run setup() once and
// allow the access Google asks for. setup() skips the Minut emails already in the inbox and starts
// the 1-minute trigger. Running setup() again is safe.

const WORKER_URL = 'https://staalhouse-booking.karim-bennani.workers.dev/minut-alert';
const QUERY = 'from:noreply@minut.com newer_than:1d';
const KEEP_IDS = 300;
const ARRIVALS_URL = WORKER_URL.replace('/minut-alert', '/nuki-arrivals');

function setup() {
  remember_(GmailApp.search(QUERY, 0, 50).flatMap((t) => t.getMessages().map((m) => m.getId())));
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('check').timeBased().everyMinutes(1).create();
  ScriptApp.newTrigger('checkArrivals').timeBased().everyMinutes(5).create();
  ScriptApp.getIdentityToken(); // asks for the ID token permission now, not at the first alert
  // Stays that already came in before setup get no email.
  if (!PropertiesService.getUserProperties().getProperty('arrivalsSeen')) {
    const r = fetchArrivals_();
    if (r) rememberArrivals_(r.map((a) => a.reservation));
  }
  console.log('Minut forwarding and guest arrival emails are set up.');
}

function check() {
  const done = new Set(seen_());
  const fresh = [];
  for (const t of GmailApp.search(QUERY, 0, 20)) {
    for (const m of t.getMessages()) if (!done.has(m.getId())) fresh.push(m);
  }
  fresh.sort((a, b) => a.getDate() - b.getDate());
  for (const m of fresh) {
    const res = UrlFetchApp.fetch(WORKER_URL, {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + ScriptApp.getIdentityToken() },
      payload: JSON.stringify({ id: m.getId(), subject: m.getSubject(), body: m.getPlainBody().slice(0, 5000), date: m.getDate().toISOString() }),
      muteHttpExceptions: true,
    });
    const code = res.getResponseCode();
    if (code >= 500) { console.warn('Worker error ' + code + ', retrying next minute'); return; }
    remember_([m.getId()]);
    if (code !== 200) { notify_('Minut-koppeling: worker gaf fout ' + code, res.getContentText()); continue; }
    const r = JSON.parse(res.getContentText());
    if (r.action === 'sent') notify_('Minut: geluidsbericht gestuurd aan ' + r.guest + ' (' + r.reservation + ')', r.text);
    if (r.action === 'would_send') notify_('[testmodus] Minut: zou geluidsbericht sturen aan ' + r.guest + ' (' + r.reservation + ')', 'Minut-mail: ' + r.subject + '\n\nDit bericht zou de gast krijgen:\n\n' + r.text);
  }
}

// Email the host the first time each guest opens the door with their own Keypad code.
function checkArrivals() {
  const arrivals = fetchArrivals_();
  if (!arrivals) return;
  const done = new Set(arrivalsSeen_());
  for (const a of arrivals) {
    if (done.has(a.reservation)) continue;
    const time = Utilities.formatDate(new Date(a.first_entry), 'Europe/Amsterdam', 'HH:mm');
    const day = Utilities.formatDate(new Date(a.first_entry), 'Europe/Amsterdam', 'dd-MM-yyyy');
    const name = a.guest || a.reservation;
    const lines = [
      name + ' heeft om ' + time + ' (' + day + ') de eigen deurcode gebruikt en is voor het eerst binnen.',
      '',
      'Boeking: ' + a.reservation + (a.platform ? ' (' + a.platform + ')' : ''),
    ];
    if (a.guests) lines.push('Gasten: ' + a.guests);
    if (a.check_out) lines.push('Check-out: ' + Utilities.formatDate(new Date(a.check_out), 'Europe/Amsterdam', 'dd-MM-yyyy HH:mm'));
    notify_('Gast binnen: ' + name + ' (' + time + ')', lines.join('\n'));
    rememberArrivals_([a.reservation]);
  }
}

function fetchArrivals_() {
  const res = UrlFetchApp.fetch(ARRIVALS_URL, {
    headers: { Authorization: 'Bearer ' + ScriptApp.getIdentityToken() },
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) { console.warn('Arrivals: worker gave ' + res.getResponseCode()); return null; }
  return JSON.parse(res.getContentText()).arrivals || [];
}

function arrivalsSeen_() {
  return JSON.parse(PropertiesService.getUserProperties().getProperty('arrivalsSeen') || '[]');
}

function rememberArrivals_(codes) {
  const all = arrivalsSeen_().concat(codes).slice(-KEEP_IDS);
  PropertiesService.getUserProperties().setProperty('arrivalsSeen', JSON.stringify(all));
}

function notify_(subject, body) {
  GmailApp.sendEmail(Session.getEffectiveUser().getEmail(), subject, body);
}

function seen_() {
  return JSON.parse(PropertiesService.getUserProperties().getProperty('minutSeen') || '[]');
}

function remember_(ids) {
  const all = seen_().concat(ids).slice(-KEEP_IDS);
  PropertiesService.getUserProperties().setProperty('minutSeen', JSON.stringify(all));
}
