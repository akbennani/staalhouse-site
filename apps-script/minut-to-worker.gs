// Minut noise emails -> booking worker -> friendly message to the guest in Hospitable.
//
// Runs in the host's own Google account (script.google.com), every minute:
//  1. finds new emails from Minut in Gmail;
//  2. sends each one to the booking worker (POST /minut-alert) with a Google ID token,
//     so the worker knows it comes from this account (no keys or passwords in this script);
//  3. when the worker messaged a guest (or would have, in test mode), emails the host a short summary.
// The worker decides what to do; see worker/src/minut.js.
//
// Setup: paste this file and appsscript.json into a new Apps Script project, run setup() once and
// allow the access Google asks for. setup() skips the Minut emails already in the inbox and starts
// the 1-minute trigger.

const WORKER_URL = 'https://staalhouse-booking.karim-bennani.workers.dev/minut-alert';
const QUERY = 'from:noreply@minut.com newer_than:1d';
const KEEP_IDS = 300;

function setup() {
  remember_(GmailApp.search(QUERY, 0, 50).flatMap((t) => t.getMessages().map((m) => m.getId())));
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('check').timeBased().everyMinutes(1).create();
  ScriptApp.getIdentityToken(); // asks for the ID token permission now, not at the first alert
  console.log('Minut forwarding is set up.');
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
