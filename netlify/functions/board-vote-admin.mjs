// Board Votes, from the admin. Only people listed in site.vote_admins get past the first check.
//   POST { action: 'send', vote_id, ballot_ids? }  -> emails each board member their private link (all who have not voted, or just the ones listed)
import { db, env, json, fail, isEmail, sendEmail, emailWhy, emailShell, p, btn, SITE_URL } from './_lib.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function asUser(req, fn) {
  const r = await fetch(`${env('SUPABASE_URL').replace(/\/$/, '')}/rest/v1/rpc/${fn}`, { method: 'POST',
    headers: { apikey: env('SUPABASE_PUBLISHABLE_KEY') || env('SUPABASE_SERVICE_ROLE_KEY'), authorization: req.headers.get('authorization') || '', 'content-profile': 'site', 'accept-profile': 'site', 'content-type': 'application/json' }, body: '{}' }).catch(() => null);
  return r?.ok ? r.json().catch(() => null) : null;
}

export default async (req) => {
  if (req.method !== 'POST') return fail('Use POST', 405);
  let b; try { b = await req.json(); } catch { return fail('Invalid request'); }
  if (!/^Bearer\s+\S/.test(req.headers.get('authorization') || '') || (await asUser(req, 'is_vote_admin')) !== true) return fail('Board Votes is not available on this sign-in.', 403);
  if (b.action !== 'send') return fail('Unknown request');
  if (!UUID.test(b.vote_id || '')) return fail('Unknown vote');
  try {
    const [v] = await db(`votes?id=eq.${b.vote_id}&select=id,question,status`);
    if (!v) return fail('That vote was not found.', 404);
    if (v.status !== 'open') return fail('Voting is closed on this question. Reopen it to send links.');
    const only = Array.isArray(b.ballot_ids) ? b.ballot_ids.filter((x) => UUID.test(x)) : null;
    const who = (await asUser(req, 'me')) || {}; const head = String(v.question).split(/\r?\n/).map((x) => x.trim()).filter(Boolean)[0] || 'Board vote';
    let ballots = await db(`vote_ballots?vote_id=eq.${v.id}&voted_at=is.null&select=id,member_name,member_email,token,sent_at`);
    if (only) ballots = ballots.filter((x) => only.includes(x.id));
    let sent = 0; const skipped = []; let why = '';
    for (const x of ballots) {
      if (!isEmail(String(x.member_email || '').trim())) { skipped.push(x.member_name); why = why || 'there is no valid email address on file'; continue; }
      const again = !!x.sent_at; const first = String(x.member_name || '').trim().split(/\s+/)[0];
      const id = await sendEmail({ to: String(x.member_email).trim(), template: 'board-vote', replyTo: who.email || undefined, subject: `${again ? 'Reminder: board' : 'Board'} vote needed: ${head}`.slice(0, 150),
        html: emailShell({ heading: again ? 'Your vote is still needed' : 'A board vote needs you', bodyHtml: p(`${first ? esc2(first) + ', the' : 'The'} board has a question to decide:`) + p(`<b>${esc2(head)}</b>`)
          + btn('Cast Your Vote', `${SITE_URL()}/vote?t=${x.token}`) + p('<span style="color:#5E6B78;font-size:14px;">This link is yours alone and works once, so please don\'t forward it. You will not see results on the page; they will be shared with the board when voting is complete.</span>'),
          reason: "You're receiving this because you serve on the We Are Called to Care board." }) }).catch((e) => { why = why || 'the email service could not be reached'; console.error('board vote email', e.message); return null; });
      if (!id) why = why || emailWhy();
      if (id) { sent++; await db(`vote_ballots?id=eq.${x.id}`, { method: 'PATCH', body: { sent_at: new Date().toISOString() } }); } else skipped.push(x.member_name);
    }
    return json({ ok: true, sent, skipped, why });
  } catch (e) { console.error('board-vote-admin', e.message); return fail('Something went wrong. Try again in a moment.', 500); }
};
const esc2 = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
