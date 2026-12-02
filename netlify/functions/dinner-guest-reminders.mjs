// Every morning: anyone who bought dinner seats and still has empty ones gets a reminder with their private link,
// at most once every two weeks, until the dinner. (Their receipt already carried the link, so the first reminder comes two weeks after they buy.)
import { db, dinnerYear } from './_lib.mjs';
import { ticketPayments, paySeats } from './_tickets.mjs';
import { askTicketGuests, nameList } from './_sponsor.mjs';

export const config = { schedule: '0 15 * * *' };   // 15:00 UTC = 9 or 10 AM in Illinois
const EVERY = 14 * 864e5;

export async function run(now = new Date()) {
  const DY = await dinnerYear(); const sent = [];
  const [ev] = await db('events?kind=eq.dinner&select=starts_at&order=starts_at.desc&limit=1').catch(() => []);
  if (ev && ev.starts_at && new Date(ev.starts_at) < now) return sent;   // the dinner is over
  for (const pay of await ticketPayments(DY, '&status=eq.succeeded')) {
    const meta = pay.meta || {};
    if (nameList(meta.guest_names).length >= paySeats(pay)) continue;
    const last = new Date(meta.guests_asked_at || pay.paid_at || pay.created_at).getTime();
    if (now.getTime() - last < EVERY) continue;
    try { const r = await askTicketGuests(pay, { again: true }); if (r.sent) sent.push(r.to); } catch (e) { console.error('guest reminder', pay.id, e.message); }
  }
  return sent;
}
export default async () => { try { const s = await run(); console.log(`dinner guest reminders: ${s.length}`); } catch (e) { console.error('dinner guest reminders', e.message); } return new Response('ok'); };
