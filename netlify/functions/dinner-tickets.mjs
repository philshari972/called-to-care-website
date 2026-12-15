// Tickets & Tables in the admin (needs a staff member with access to Tickets & Tables; changes need edit access):
//   POST { action: 'summary' }                                     -> seats in the room, sponsors' seats, sold, held back, left; the early-access link for editors
//   POST { action: 'save-seats', total, held_seats, held_tables }  -> change the room size or the seats held back
//        or { action: 'save-seats', total, holds: [{ name, kind, qty, sponsor, note }] }: holds with who each is for (the totals come from the list)
//   POST { action: 'new-link' }                                    -> a new early-access link (the old one stops working at once)
//   POST { action: 'remind', payment_id }                          -> email that buyer their guest-names link
//   POST { action: 'save-names', payment_id, names }               -> staff type in guest names for a buyer
//   POST { action: 'check-received', payment_id }                  -> a mailed check arrived: mark the reservation paid and email the receipt
//   POST { action: 'check-cancel', payment_id }                    -> cancel a check reservation; its seats go back on sale
//   POST { action: 'hold-link', ids } | { action: 'hold-unlink', link } | { action: 'hold-email', link, email, first_name }  -> a private link for held seats
//   POST { action: 'wait-status', id, status }                    -> waiting list: Waiting, Offered, Got Seats or Removed (the list itself comes with the summary)
//   POST { action: 'seating' }                                     -> the seating chart: tables, who sits where, people added by hand
//   POST { action: 'seating-ops', ops: [...] }                     -> small changes to the chart, applied to the latest saved copy so two people can work at once:
//        ['seat', personKey, table|null]  ['table', n, {label, cap}]  ['count', n]  ['manual', {id, name, seats, names}]  ['unmanual', id]
import { db, json, fail, staffLevel, setting, ticketsOpen, TICKETS_OPEN_AT, dinnerYear, clean, finalizePayment, isEmail, esc, sendEmail, emailShell, p, box, btn, money } from './_lib.mjs';
import { seatCount, cleanSeats, seatSettings, earlyUrl, SEATS_KEY, EARLY_REV, paySeats, EARLY_CLOSE_AT, EARLY_MAX_SEATS, holdUrl, holdSummary, newHoldLink } from './_tickets.mjs';
import { askTicketGuests, nameList } from './_sponsor.mjs';

const put = (key, value) => db('settings?on_conflict=key', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { key, value } });
async function summary(lv) { const open = await ticketsOpen();
  const seats = await seatCount(); if (seats.holds) seats.holds = seats.holds.map((h) => ({ ...h, ...(h.link && lv >= 3 ? { url: holdUrl(h.link) } : {}) }));   // manual: the groups added by hand (kept with the seating chart), so the list of who has seats is complete
  // The waiting list (null until dinner-waitlist.sql has been run). Everyone on it, newest status first come first.
  let waitlist = null; try { waitlist = await db(`dinner_waitlist?year=eq.${seats.year}&status=neq.Removed&order=created_at.asc&select=id,created_at,first_name,last_name,email,phone,want,qty,note,status`); } catch (e) { if (!/dinner_waitlist/.test(e.message)) throw e; }
  return { ok: true, seats, waitlist, manual: cleanSeating(await setting(seatingKey(seats.year), null)).manual, open, opensAt: new Date(TICKETS_OPEN_AT).toISOString(), earlyClosesAt: new Date(EARLY_CLOSE_AT).toISOString(), earlyMax: EARLY_MAX_SEATS, ...(lv >= 3 ? { earlyUrl: await earlyUrl() } : {}) }; }

// ---------- seating chart ----------
// Kept as one small record per dinner in settings. A person's key is <party>:<seat number>: sp:<sponsorship id>:0, tk:<payment id>:3, mn:<hand-added id>:1.
export const FLOOR_TABLES = 31;   // the room's printed chart; more can be added
const seatingKey = (y) => `dinner_seating_${y}`;
const PERSON = /^(sp|tk|mn):[0-9a-f-]{6,40}:\d{1,2}$/i;
const int = (v) => (Number.isInteger(Number(v)) ? Number(v) : NaN);
export function cleanSeating(S) { S = S && typeof S === 'object' ? S : {};
  return { count: Math.max(1, Math.min(80, int(S.count) || FLOOR_TABLES)), tables: S.tables && typeof S.tables === 'object' ? S.tables : {}, seats: S.seats && typeof S.seats === 'object' ? S.seats : {}, manual: Array.isArray(S.manual) ? S.manual : [] }; }
export function applySeatingOps(S, ops) {
  S = cleanSeating(S);
  for (const op of [].concat(ops || []).slice(0, 500)) {
    if (!Array.isArray(op)) continue; const [kind, a, b] = op;
    if (kind === 'seat' && PERSON.test(String(a))) { const t = int(b); if (b == null || b === '') delete S.seats[a]; else if (t >= 1 && t <= S.count) S.seats[a] = t; }
    else if (kind === 'table' && int(a) >= 1 && int(a) <= S.count && b && typeof b === 'object') { const cap = int(b.cap);
      S.tables[int(a)] = { label: clean(b.label, 40), cap: cap >= 1 && cap <= 30 ? cap : 10 }; }
    else if (kind === 'count' && int(a) >= 1 && int(a) <= 80) { S.count = int(a);
      for (const k of Object.keys(S.seats)) if (S.seats[k] > S.count) delete S.seats[k];
      for (const k of Object.keys(S.tables)) if (Number(k) > S.count) delete S.tables[k]; }
    else if (kind === 'manual' && a && typeof a === 'object' && /^[0-9a-f-]{6,40}$/i.test(String(a.id || '')) && clean(a.name, 80)) {
      const seats = Math.max(1, Math.min(30, int(a.seats) || 1)); const row = { id: String(a.id), name: clean(a.name, 80), seats, names: [].concat(a.names || []).map((x) => clean(x, 80)).filter(Boolean).slice(0, seats) };
      const i = S.manual.findIndex((m) => m.id === row.id); row.at = (i >= 0 && S.manual[i].at) || new Date().toISOString();   // when it was first added
      if (i >= 0) S.manual[i] = row; else if (S.manual.length < 300) S.manual.push(row);
      for (const k of Object.keys(S.seats)) if (k.startsWith(`mn:${row.id}:`) && Number(k.split(':')[2]) >= seats) delete S.seats[k]; }
    else if (kind === 'unmanual' && typeof a === 'string') { S.manual = S.manual.filter((m) => m.id !== a); for (const k of Object.keys(S.seats)) if (k.startsWith(`mn:${a}:`)) delete S.seats[k]; }
  }
  return S;
}

export default async (req) => {
  if (req.method !== 'POST') return fail('Use POST', 405);
  let b; try { b = await req.json(); } catch { return fail('Invalid request'); }
  const lv = await staffLevel(req, 'dinner');
  if (lv < 1) return fail('You need access to Tickets & Tables.', 403);
  try {
    if (b.action === 'summary') return json(await summary(lv));
    if (b.action === 'seating' || b.action === 'seating-ops') { const year = await dinnerYear(); let S = cleanSeating(await setting(seatingKey(year), null));
      if (b.action === 'seating-ops') { if (lv < 3) return fail('You need edit access to Tickets & Tables.', 403); S = applySeatingOps(S, b.ops); await put(seatingKey(year), S); }
      return json({ ok: true, year, seating: S }); }
    if (lv < 3) return fail('You need edit access to Tickets & Tables.', 403);
    if (b.action === 'save-seats') {
      const n = (v) => Number(v); if (Array.isArray(b.holds)) { b.held_seats = 0; b.held_tables = 0; if (b.holds.some((h) => !h || !Number.isInteger(n(h.qty)) || n(h.qty) < 1 || n(h.qty) > 500)) return fail('Each hold needs a whole number of tables or seats.'); }
      if (![b.total, b.held_seats, b.held_tables].every((v) => Number.isInteger(n(v)) && n(v) >= 0 && n(v) <= 5000)) return fail('Please enter whole numbers.');
      if (n(b.total) < 1) return fail('The room needs at least one seat.');
      // Links, and who they were emailed to, stay with their holds when the list is edited.
      if (Array.isArray(b.holds)) { const cur = await seatSettings(); const old = new Map((cur.holds || []).map((h) => [h.id, h])); const paid = new Set(cur.released || []);
        b.released = cur.released; b.holds = b.holds.filter((h) => !(h && paid.has(h.id))).map((h) => { const o = old.get(h && h.id); return o && o.link ? { ...h, link: o.link, sent_to: o.sent_to, sent_at: o.sent_at } : { ...h, link: undefined }; }); }
      await put(SEATS_KEY, cleanSeats(b)); return json(await summary(lv));
    }
    // Private links for held seats. hold-link joins the chosen holds on one new link; hold-unlink switches a link off; hold-email sends it.
    if (b.action === 'hold-link' || b.action === 'hold-unlink' || b.action === 'hold-email') {
      const s = await seatSettings(); if (!s.holds) return fail('Open Seats & Holds and press Save once first, so each hold has its own line.');
      const save = (holds) => put(SEATS_KEY, cleanSeats({ total: s.total, holds, released: s.released }));
      if (b.action === 'hold-link') {
        const ids = new Set((Array.isArray(b.ids) ? b.ids : []).map(String)); const pick = s.holds.filter((h) => ids.has(h.id));
        if (!pick.length) return fail('Choose at least one hold.');
        if (pick.some((h) => h.sponsor)) return fail('Holds for a sponsorship do not get a link.');
        const link = newHoldLink(); await save(s.holds.map((h) => ids.has(h.id) ? { ...h, link, sent_to: '', sent_at: '' } : h)); return json(await summary(lv));
      }
      const link = String(b.link || ''); const g = holdSummary(s.holds, link); if (!g) return fail('That link is no longer active.');
      if (b.action === 'hold-unlink') { await save(s.holds.map((h) => h.link === link ? { ...h, link: undefined } : h)); return json(await summary(lv)); }
      const to = clean(b.email, 200).toLowerCase(); if (!isEmail(to)) return fail('Enter the email address to send the link to.');
      const first = clean(b.first_name, 60); const url = holdUrl(link);
      await sendEmail({ to, template: 'dinner-hold-link', subject: 'Your seats for the Charity Dinner & Auction are being held',
        html: emailShell({ preheader: `We are holding ${g.what} for you.`, heading: first ? `${esc(first)}, your seats are waiting.` : 'Your seats are waiting.',
          bodyHtml: p(`We are holding <b>${esc(g.what)}</b> for you at the ${await dinnerYear()} Charity Dinner &amp; Auction, Saturday, March 13, 2027 at Whitetail Ridge Golf Club in Yorkville.`)
            + box([...(g.name ? [['Held for', esc(g.name)]] : []), ['Reserved', esc(g.what)], ['Total', money(g.amount)]])
            + p('Use your private link to complete your reservation. You can pay by card, or choose to mail a check. Afterward you can add the names of your guests.')
            + btn('Complete Your Reservation', url)
            + p('This link is just for you, so please do not share it. Questions? Just reply to this email.'), reason: "You're receiving this because We Are Called to Care is holding Charity Dinner seats for you." }) });
      await save(s.holds.map((h) => h.link === link ? { ...h, sent_to: to, sent_at: new Date().toISOString() } : h));
      return json({ ...(await summary(lv)), sentTo: to });
    }
    if (b.action === 'wait-status') {
      if (!/^[0-9a-f-]{36}$/i.test(b.id || '') || !['Waiting', 'Offered', 'Got Seats', 'Removed'].includes(b.status)) return fail('Unknown request');
      await db(`dinner_waitlist?id=eq.${b.id}`, { method: 'PATCH', body: { status: b.status, updated_at: new Date().toISOString() } }); return json(await summary(lv));
    }
    if (b.action === 'new-link') { await put(EARLY_REV, (Number(await setting(EARLY_REV, 0)) || 0) + 1); return json(await summary(lv)); }
    if (b.action === 'check-received' || b.action === 'check-cancel') {
      if (!/^[0-9a-f-]{36}$/i.test(b.payment_id || '')) return fail('Unknown reservation');
      const [pay] = await db(`payments?id=eq.${b.payment_id}&select=*`);
      if (!pay || !['tickets', 'table'].includes(pay.purpose) || pay.provider !== 'check') return fail('Reservation not found', 404);
      if (pay.status !== 'pending') return fail(pay.status === 'succeeded' ? 'This check was already marked received.' : 'This reservation was already cancelled.');
      if (b.action === 'check-cancel') { await db(`payments?id=eq.${pay.id}`, { method: 'PATCH', body: { status: 'canceled' } }); return json({ ok: true, status: 'canceled' }); }
      await finalizePayment(pay, { method: 'Check' });
      const [done] = await db(`payments?id=eq.${pay.id}&select=*`);
      return json({ ok: true, status: done.status, receipt: done.receipt_no, paid_at: done.paid_at });
    }
    if (b.action === 'remind' || b.action === 'save-names') {
      if (!/^[0-9a-f-]{36}$/i.test(b.payment_id || '')) return fail('Unknown purchase');
      const [pay] = await db(`payments?id=eq.${b.payment_id}&select=*`);
      if (!pay || !['tickets', 'table'].includes(pay.purpose)) return fail('Purchase not found', 404);
      if (b.action === 'remind') return json({ ok: true, ...(await askTicketGuests(pay, { again: true })) });
      const names = nameList(b.names).slice(0, paySeats(pay));
      const meta = { ...(pay.meta || {}), guest_names: names.join('\n'), guests_at: new Date().toISOString() };
      await db(`payments?id=eq.${pay.id}`, { method: 'PATCH', body: { meta } });
      return json({ ok: true, names, seats: paySeats(pay) });
    }
    return fail('Unknown request');
  } catch (e) { console.error('dinner tickets', e.message); return fail('That did not work just now. Please try again.', 500); }
};
