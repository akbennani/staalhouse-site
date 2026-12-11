// "Guest is in": who opened the front door with their own Nuki Keypad code.
//
//   GET /nuki-arrivals   Authorization: Bearer <Google ID token of the host>
//
// The Apps Script in the host's Gmail (../apps-script/minut-to-worker.gs) calls this every 5 minutes.
// It answers the stays whose "SH <reservation code>" Keypad code opened the door (Nuki activity log),
// with the first time it did and the guest's name. The script remembers which stays it already
// emailed, so the host gets one email per stay: the guest's first entry.

import { googleUser } from './minut.js';
import { nuki, smartlockId, reservations } from './nuki.js';

const PREFIX = 'SH ';
const KEYPAD = 255;
const OPENED = new Set([1, 3, 5]); // unlock, unlatch, lock 'n' go with unlatch

export async function nukiArrivals(env, req) {
  const who = await googleUser(env, req.headers.get('Authorization') || '');
  if (!who) return { status: 401, body: { error: 'Not allowed' } };
  if (!env.NUKI_API_TOKEN) return { status: 200, body: { arrivals: [] } };

  const lockId = await smartlockId(env);
  const log = await nuki(env, `/smartlock/${lockId}/log?limit=200`);
  const first = new Map();
  for (const e of log || []) {
    const name = e.name || '';
    if (!name.startsWith(PREFIX) || e.trigger !== KEYPAD || e.state !== 0 || !OPENED.has(e.action)) continue;
    const code = name.slice(PREFIX.length);
    if (!first.has(code) || e.date < first.get(code)) first.set(code, e.date);
  }
  if (!first.size) return { status: 200, body: { arrivals: [] } };

  const stays = await reservations(env, Date.now());
  const arrivals = [...first].map(([code, at]) => {
    const r = stays.get(code);
    return {
      reservation: code,
      first_entry: at,
      guest: r?.guest?.full_name || r?.guest?.first_name || '',
      guests: r?.guests?.total ?? null,
      platform: r?.platform || '',
      check_in: r?.check_in || '',
      check_out: r?.check_out || '',
    };
  });
  return { status: 200, body: { arrivals } };
}
