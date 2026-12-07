// Every five minutes: send any email whose scheduled time has come.
// A draft with a scheduled_at in the past is started (its audience is worked out at that moment, so people added to a
// segment after it was scheduled are included), then sent in groups. A big list carries on at the next run.
// If the mail service stops the send (daily limit, a bad key), the schedule is cleared and the email waits in the admin
// with a Resume button, so this never retries forever.
import { db, rpc, clean, env } from './_lib.mjs';
import { runBatch } from './email-send.mjs';

export const config = { schedule: '*/5 * * * *' };

export async function run(now = new Date(), budgetMs = 20000) {
  const out = []; if (!env('RESEND_API_KEY')) return out;
  let due;
  try { due = await db(`email_campaigns?scheduled_at=lte.${now.toISOString()}&status=in.(draft,sending)&order=scheduled_at.asc&limit=5&select=*`); }
  catch (e) { if (/scheduled_at/.test(e.message)) return out; throw e; }   // email-schedule.sql has not been run yet
  const until = Date.now() + budgetMs; const off = (id) => db(`email_campaigns?id=eq.${id}`, { method: 'PATCH', body: { scheduled_at: null } });
  for (const c of due) {
    try {
      if (c.status === 'draft') {
        if (!clean(c.subject, 200) || !String(c.html || '').includes('{{unsubscribe_url}}')) { await off(c.id); out.push({ id: c.id, skipped: 'not ready to send' }); continue; }
        const total = await rpc('email_start', { p_campaign: c.id });
        if (!total) { await off(c.id); out.push({ id: c.id, skipped: 'nobody in the audience' }); continue; }
        c.status = 'sending';
      }
      let r = { done: false };
      while (!r.done && Date.now() < until) { r = await runBatch(c, Math.max(1000, Math.min(7000, until - Date.now()))); if (r.stop) break; }
      if (r.stop) await off(c.id);
      out.push({ id: c.id, sent: r.sent || 0, failed: r.failed || 0, left: r.left || 0, ...(r.stop ? { stopped: r.stop } : {}) });
    } catch (e) { console.error('scheduled email', c.id, e.message); out.push({ id: c.id, error: e.message }); }
    if (Date.now() >= until) break;
  }
  return out;
}
export default async () => { try { const r = await run(); if (r.length) console.log('scheduled emails:', JSON.stringify(r)); } catch (e) { console.error('scheduled emails', e.message); } return new Response('ok'); };
