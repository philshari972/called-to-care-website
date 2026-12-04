// Every morning: remind everyone registered for a Support Night, twice.
//   two days before  (admin.reminder_sent_at)
//   the morning of   (admin.reminder_day_sent_at)
// Someone who registers after a reminder has gone out simply gets the next one; their confirmation email already has the details.
import { db } from './_lib.mjs';
import { ensureToken, sendReminder } from './_support.mjs';

export const config = { schedule: '0 14 * * *' };   // 14:00 UTC = 8 or 9 AM in Illinois
const chiDate = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });

export async function run(now = new Date()) {
  const today = chiDate(now), inTwo = chiDate(now.getTime() + 2 * 864e5);
  const evs = await db(`events?kind=eq.support_night&select=*&starts_at=gte.${now.toISOString()}`);   // not started yet
  const sent = [];
  for (const ev of evs) {
    const day = chiDate(ev.starts_at); const dayOf = day === today;
    if (!dayOf && day !== inTwo) continue;
    const mark = dayOf ? 'reminder_day_sent_at' : 'reminder_sent_at';
    const subs = await db(`submissions?form=eq.support&event_id=eq.${ev.id}&select=*`);
    for (let s of subs) {
      if (s.status === 'Cancelled' || s.admin?.[mark] || !s.data?.email) continue;
      try {
        s = await ensureToken(s);
        await sendReminder(s, ev, { dayOf });
        await db(`submissions?id=eq.${s.id}`, { method: 'PATCH', body: { admin: { ...s.admin, [mark]: new Date().toISOString() } } });
        sent.push(s.id);
      } catch (e) { console.error('support reminder', s.id, e.message); }
    }
  }
  return sent;
}
export default async () => { const sent = await run(); console.log('support reminders sent:', sent.length); return new Response(JSON.stringify({ sent: sent.length })); };
