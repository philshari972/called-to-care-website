// A board member's private voting page: wearecalledtocare.com/vote?t=<private code>
//   GET  -> the question with Yes / No
//   POST -> records the vote, once. They never see results or how anyone else voted.
import { db, esc, SITE_URL, env, isEmail, sendEmail, emailShell, p, box, btn } from './_lib.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const page = (title, body, status = 200) => new Response(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>${title} · We Are Called to Care</title>
<link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Figtree:wght@400;600;700&display=swap" rel="stylesheet">
<style>*{box-sizing:border-box}body{margin:0;background:#E6EFF4;font-family:Figtree,'Helvetica Neue',Arial,sans-serif;color:#13283A;line-height:1.6;min-height:100vh;display:grid;place-items:center}
main{background:#fff;border-radius:22px;width:min(720px,calc(100% - 32px));margin:24px 16px;overflow:hidden}
header{background:#1D4766;padding:26px 24px 22px}header img{width:210px;height:auto;display:block;margin:0 auto}
section{padding:32px 34px 36px}@media (max-width:520px){section{padding:26px 20px 30px}}
.who{font-size:.95rem;color:#4A6176;margin:0 0 10px}
h1{font-family:'Instrument Serif',Georgia,serif;font-weight:400;font-size:2.1rem;line-height:1.14;color:#1D4766;margin:0 0 14px}h1.long{font-size:1.6rem;line-height:1.22}
.more{margin:0 0 18px}.more p{margin:0 0 8px}
p{margin:0 0 16px}.details{white-space:pre-wrap;background:#F3F7FA;border-radius:14px;padding:16px 18px;margin:0 0 22px}
fieldset{border:0;padding:0;margin:0 0 20px;display:grid;grid-template-columns:1fr 1fr;gap:12px}legend{font-weight:700;padding:0;margin-bottom:10px}
.opt{display:flex;align-items:center;justify-content:center;gap:10px;border:2px solid #B5CFDC;border-radius:14px;padding:18px 12px;font-size:1.3rem;font-weight:700;color:#1D4766;cursor:pointer}
.opt input{width:20px;height:20px;accent-color:#1D4766}.opt:has(input:checked){border-color:#1D4766;background:#E6EFF4}.opt:has(input:focus-visible){outline:3px solid #1E5F82;outline-offset:2px}
button{font:inherit;font-weight:700;border:0;border-radius:999px;padding:15px 32px;background:#E2197A;color:#fff;cursor:pointer}button:focus-visible,a:focus-visible{outline:3px solid #1E5F82;outline-offset:3px}
.files{list-style:none;margin:0 0 22px;padding:0;display:grid;gap:10px}.files a.doc{display:flex;gap:10px;align-items:baseline;border:1.5px solid #B5CFDC;border-radius:12px;padding:12px 16px;text-decoration:none;font-weight:600}.files a.doc span{font-weight:400;font-size:.85rem;color:#4A6176}.files img{display:block;max-width:100%;height:auto;border-radius:12px;border:1px solid #D5E2EA}.files figcaption{font-size:.85rem;color:#4A6176;margin-top:6px}.files figure a{display:block}.files figure{margin:0}
.note{font-size:.9rem;color:#4A6176;margin:16px 0 0}.err{background:#FCE6F0;border-radius:12px;padding:12px 16px;color:#8E0F4C;font-weight:600}a{color:#1E5F82}</style></head>
<body><main><header><img src="${SITE_URL()}/assets/logo-white.png" alt="We Are Called to Care" width="778" height="189"></header><section>${body}</section></main></body></html>`,
  { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer' } });
const help = () => { const e = env('BOARD_VOTE_CONTACT', 'phil@wearecalledtocare.com'); return `<a href="mailto:${esc(e)}">${esc(e)}</a>`; };
const notFound = () => page('Link not found', `<h1>This link didn't work.</h1><p>It may be incomplete. Open the link straight from the email you received, or write to ${help()}.</p>`, 404);
const size = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
const kind = (f) => (/pdf/i.test(f.mime) ? 'PDF' : (String(f.name).split('.').pop() || 'file').toUpperCase().slice(0, 5));
// Attachments are private. A board member reaches one only through their own link: we check the link, then hand the
// browser a pass to that one file that expires in two minutes.
async function fileRedirect(path) {
  const base = `${env('SUPABASE_URL').replace(/\/$/, '')}/storage/v1`; const key = env('SUPABASE_SERVICE_ROLE_KEY');
  const r = await fetch(`${base}/object/sign/board-files/${path.split('/').map(encodeURIComponent).join('/')}`, { method: 'POST', headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ expiresIn: 120 }) });
  const o = r.ok ? await r.json().catch(() => null) : null; const u = o && (o.signedURL || o.signedUrl);
  if (!u) return null;
  return new Response(null, { status: 302, headers: { location: `${base}${u.startsWith('/') ? '' : '/'}${u}`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
}
// A question typed or pasted on several lines: the first line is the headline, the rest reads as normal text under it.
export const parts = (q) => { const lines = String(q || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean); return { head: lines[0] || '', rest: lines.slice(1) }; };
// Tell the people who run board votes the moment a vote comes in, with the time, so there is a record of when.
async function notify(b, v, choice) {
  const to = (await db('vote_admins?select=email')).map((a) => a.email).filter(isEmail); if (!to.length) return;
  const bs = await db(`vote_ballots?vote_id=eq.${b.vote_id}&select=voted_at,choice`); const voted = bs.filter((x) => x.voted_at).length; const done = voted === bs.length;
  const src = v.secret ? await db(`vote_secret?vote_id=eq.${b.vote_id}&select=choice`) : bs.filter((x) => x.voted_at); const yes = src.filter((x) => x.choice === 'yes').length, no = src.filter((x) => x.choice === 'no').length;
  const when = new Date().toLocaleString('en-US', { timeZone: 'America/Chicago', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' Central';
  const head = parts(v.question).head; const said = v.secret ? 'voted (secret ballot)' : `voted ${choice === 'yes' ? 'Yes' : 'No'}`;
  for (const email of to) await sendEmail({ to: email, template: 'board-vote-cast', subject: `${done ? 'Voting complete: ' : ''}${b.member_name} ${said} (${voted} of ${bs.length})`.slice(0, 150),
    html: emailShell({ heading: done ? 'Every vote is in' : 'A board vote came in', bodyHtml: p(`<b>${esc(head)}</b>`)
      + box([['Board member', esc(b.member_name)], ['Vote', v.secret ? 'Recorded (secret ballot)' : (choice === 'yes' ? 'Yes' : 'No')], ['When', esc(when)], ['So far', v.secret && !done ? `${voted} of ${bs.length} voted. Totals stay sealed until everyone has voted or you close voting.` : `${voted} of ${bs.length} voted: Yes ${yes}, No ${no}`]])
      + btn('Open Board Votes', `${SITE_URL()}/admin/#boardvote`), reason: 'You receive this because you run board votes for We Are Called to Care. Only vote admins get these.' }) }).catch(() => null);
}
const thanks = (b) => page('Vote recorded', `<p class="who">${esc(b.member_name)}</p><h1>Your vote is recorded.</h1><p>Thank you. Each board member votes once, so there is nothing more to do. The outcome will be shared with the board once voting is complete.</p>`);

export default async (req) => {
  const t = new URL(req.url).searchParams.get('t') || '';
  if (!UUID.test(t)) return notFound();
  let b, v;
  try { [b] = await db(`vote_ballots?token=eq.${t}&select=id,vote_id,member_name,voted_at`); if (b) [v] = await db(`votes?id=eq.${b.vote_id}&select=question,details,status,secret`); }
  catch (e) { console.error('board-vote', e.message); return page('Try again', `<h1>Something went wrong.</h1><p>Please try your link again in a moment.</p>`, 500); }
  if (!b || !v) return notFound();
  let files = []; try { files = await db(`vote_files?vote_id=eq.${b.vote_id}&select=id,name,path,mime,size&order=created_at.asc`); } catch { files = []; }   // (empty until board-vote-files.sql is run)
  const fid = new URL(req.url).searchParams.get('f');
  if (fid) { const f = files.find((x) => x.id === fid); const go = f ? await fileRedirect(f.path).catch(() => null) : null; return go || page('File not found', `<h1>That file could not be opened.</h1><p>Go back to your voting link and try again, or write to ${help()}.</p>`, 404); }
  if (b.voted_at) return thanks(b);
  const closed = () => page('Voting has closed', `<p class="who">${esc(b.member_name)}</p><h1>Voting has closed.</h1><p>This question is no longer open for votes. Questions? Write to ${help()}.</p>`);
  if (v.status !== 'open') return closed();
  let error = '';
  if (req.method === 'POST') {
    const choice = new URLSearchParams(await req.text().catch(() => '')).get('choice');
    if (choice !== 'yes' && choice !== 'no') error = 'Choose Yes or No, then submit your vote.';
    else {
      let out; try { out = await db('rpc/cast_vote', { method: 'POST', body: { p_token: t, p_choice: choice } }); }
      catch (e) { console.error('cast_vote', e.message); return page('Try again', `<h1>Your vote was not recorded.</h1><p>Something went wrong on our end. Please open your link and try again.</p>`, 500); }
      if (out === 'ok') await notify(b, v, choice).catch((e) => console.error('board vote notice', e.message));   // never gets in the way of the vote itself
      if (out === 'ok' || out === 'already') return thanks(b);
      if (out === 'closed') return closed();
      return notFound();
    }
  }
  const Q = parts(v.question);
  return page('Board vote', `<p class="who">Board vote for ${esc(b.member_name)}</p><h1${Q.head.length > 110 ? ' class="long"' : ''}>${esc(Q.head)}</h1>${Q.rest.length ? `<div class="more">${Q.rest.map((x) => `<p>${esc(x)}</p>`).join('')}</div>` : ''}
${v.details ? `<div class="details">${esc(v.details)}</div>` : ''}${files.length ? `<ul class="files" aria-label="Attached for the board">${files.map((f) => /^image\/(png|jpe?g|webp|gif)$/i.test(f.mime)
  ? `<li><figure><a href="/vote?t=${t}&amp;f=${f.id}" target="_blank" rel="noopener"><img src="/vote?t=${t}&amp;f=${f.id}" alt="${esc(f.name)}"></a><figcaption>${esc(f.name)}. Tap the image to see it full size.</figcaption></figure></li>`
  : `<li><a class="doc" href="/vote?t=${t}&amp;f=${f.id}" target="_blank" rel="noopener">${esc(f.name)} <span>${esc(kind(f))}, ${size(f.size)}</span></a></li>`).join('')}</ul>` : ''}${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}
<form method="post" action="/vote?t=${t}"><fieldset><legend>Your vote</legend>
<label class="opt"><input type="radio" name="choice" value="yes" required> Yes</label><label class="opt"><input type="radio" name="choice" value="no"> No</label></fieldset>
<button type="submit">Submit My Vote</button></form>
<p class="note">You can vote once, and it cannot be changed afterward. This link is yours alone, so please don't forward it.${v.secret ? ' This is a secret ballot: your choice is not recorded with your name.' : ''}</p>`, error ? 400 : 200);
};
