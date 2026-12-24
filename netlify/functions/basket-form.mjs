// The private page team members use to add a basket they got donated, without a dashboard login:
//   wearecalledtocare.com/basket-form?k=<private code>
//   GET  -> a short form
//   POST -> adds the basket to the Basket Tracker (as an "Other" basket), lets staff know, and offers to add another
// The code is worked out from the database secret plus a counter (basket_form_rev), so nothing private is stored and staff can
// switch an old link off from the Basket Tracker. A wrong or missing code shows nothing useful. The page only adds: it never
// shows the list, donors or anything else from the tracker.
import crypto from 'node:crypto';
import { db, esc, clean, setting, env, alertStaff, dinnerAlso, dinnerYear, SITE_URL } from './_lib.mjs';

export const FORM_REV = 'basket_form_rev';
const COMMITTEE = 'Charity Dinner Committee';
export const formKey = (rev) => crypto.createHmac('sha256', env('SUPABASE_SERVICE_ROLE_KEY') || '').update(`basket-form:${rev || 0}`).digest('hex').slice(0, 32);
export const formUrl = async () => `${SITE_URL()}/basket-form?k=${formKey(await setting(FORM_REV, 0))}`;
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const keyOk = async (k) => !!k && !!env('SUPABASE_SERVICE_ROLE_KEY') && same(k, formKey(await setting(FORM_REV, 0)));

const page = (title, body, status = 200) => new Response(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${title} · We Are Called to Care</title>
<link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Figtree:wght@400;600;700&display=swap" rel="stylesheet">
<style>body{margin:0;background:#E6EFF4;font-family:Figtree,'Helvetica Neue',Arial,sans-serif;color:#2B3440;min-height:100vh;display:grid;place-items:center}
main{background:#fff;border-radius:22px;width:min(600px,calc(100% - 32px));margin:24px 16px;overflow:hidden}
header{background:#1D4766;padding:26px 24px 22px}header img{width:210px;height:auto;display:block;margin:0 auto}
section{padding:32px 32px 36px}@media (max-width:520px){section{padding:26px 20px 30px}}
.eyebrow{font-size:.76rem;letter-spacing:.16em;text-transform:uppercase;color:#E2197A;font-weight:700;margin:0 0 8px}
h1{font-family:'Instrument Serif',Georgia,serif;font-weight:400;font-size:2.3rem;line-height:1.08;color:#1D4766;margin:0 0 12px}h1 i{color:#E2197A}
p{font-size:1rem;line-height:1.6;margin:0 0 16px}.note{font-size:.9rem;color:#5E6B78}
form{display:grid;gap:16px;margin:0}label{display:grid;gap:6px;font-weight:600;font-size:.95rem;color:#1D4766}label small{font-weight:400;color:#5E6B78;font-size:.85rem}
.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:16px}
input,textarea,select{font:inherit;font-weight:400;color:#2B3440;border:1.5px solid #D5E2EA;border-radius:10px;padding:12px 14px;width:100%;box-sizing:border-box;background:#fff}textarea{min-height:76px;resize:vertical}
input:focus-visible,textarea:focus-visible{outline:3px solid #B5CFDC;border-color:#1E5F82}
fieldset{border:0;margin:0;padding:0;display:grid;gap:8px}legend{font-weight:600;font-size:.95rem;color:#1D4766;padding:0;margin-bottom:6px}
.pick{display:flex;gap:10px;align-items:center;font-weight:400;color:#2B3440;border:1.5px solid #D5E2EA;border-radius:10px;padding:11px 14px;cursor:pointer}.pick input{width:18px;height:18px;margin:0;flex:none}
button,.btn{font:inherit;font-weight:700;border:0;border-radius:999px;padding:15px 30px;background:#E2197A;color:#fff;cursor:pointer;text-decoration:none;display:inline-block}button:focus-visible,a:focus-visible{outline:3px solid #1E5F82;outline-offset:3px}
.ok{background:#E6F3EC;border-radius:12px;padding:14px 16px;margin:0 0 18px;font-weight:600;color:#1F6B45}.err{background:#FDECEC;border-radius:12px;padding:12px 16px;margin:0 0 18px;font-weight:600;color:#A32020}
.hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}a{color:#1E5F82}.req{color:#E2197A}</style></head>
<body><main><header><img src="${SITE_URL()}/assets/logo-white.png" alt="We Are Called to Care" width="778" height="189"></header><section>${body}</section></main></body></html>`,
  { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' } });

const notFound = () => page('Link not found', `<h1>This link didn't work.</h1><p>The link may be incomplete, or it may have been replaced with a new one. Ask the person who sent it to you for the current link.</p>`, 404);

function form(k, year, people, v = {}, error = '') {
  const val = (n) => esc(v[n] || '');
  return page('Add a Donated Basket', `<p class="eyebrow">${year} Charity Dinner &amp; Auction</p><h1>Add a <i>donated basket</i></h1>
<p>Got a basket or item donated for the auction? Tell us about it here and it goes straight onto the committee's basket list. Fill this out once for each basket.</p>
${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}
<form method="post" action="/basket-form?k=${esc(k)}">
  <label for="bf-you"><span>Your name <span class="req">*</span></span><input id="bf-you" name="your_name" list="bf-people" required maxlength="120" autocomplete="name" value="${val('your_name')}"><datalist id="bf-people">${people.map((n) => `<option value="${esc(n)}">`).join('')}</datalist></label>
  <label for="bf-title"><span>Basket or item <span class="req">*</span></span><small>A short name, like "Golf Foursome" or "Coffee Lovers Basket".</small><input id="bf-title" name="title" required maxlength="120" value="${val('title')}"></label>
  <label for="bf-desc">What is in it<textarea id="bf-desc" name="description" maxlength="2000">${val('description')}</textarea></label>
  <div class="two">
    <label for="bf-donor"><span>Who donated it <span class="req">*</span></span><small>A person or a business.</small><input id="bf-donor" name="donor_name" required maxlength="160" value="${val('donor_name')}"></label>
    <label for="bf-contact">Their phone or email<small>So we can thank them.</small><input id="bf-contact" name="donor_contact" maxlength="200" value="${val('donor_contact')}"></label>
  </div>
  <label for="bf-value" style="max-width:240px">Estimated value<small>In dollars. Leave blank if you are not sure.</small><input id="bf-value" name="est_value" inputmode="decimal" maxlength="12" value="${val('est_value')}"></label>
  <fieldset><legend>Do you have the basket yet?</legend>
    <label class="pick"><input type="radio" name="collected" value="no"${v.collected === 'yes' ? '' : ' checked'}> Not yet. It still needs to be picked up or finished.</label>
    <label class="pick"><input type="radio" name="collected" value="yes"${v.collected === 'yes' ? ' checked' : ''}> Yes, I have it.</label></fieldset>
  <label for="bf-notes">Anything else we should know<textarea id="bf-notes" name="notes" maxlength="1000">${val('notes')}</textarea></label>
  <div class="hp" aria-hidden="true"><label for="bf-web">Leave this empty<input id="bf-web" name="website" tabindex="-1" autocomplete="off"></label></div>
  <div><button type="submit">Add This Basket</button></div>
</form>`);
}

export default async (req) => {
  const url = new URL(req.url); const k = (url.searchParams.get('k') || '').slice(0, 64);
  try {
    if (!(await keyOk(k))) return notFound();
    const year = await dinnerYear();
    const people = (await db(`contacts?tags=cs.${encodeURIComponent(`{"${COMMITTEE}"}`)}&order=first_name.asc&select=first_name,last_name`).catch(() => [])).map((c) => [c.first_name, c.last_name].filter(Boolean).join(' ')).filter(Boolean);
    if (req.method === 'GET') return form(k, year, people);
    if (req.method !== 'POST') return page('Not available', '<h1>Not available.</h1>', 405);
    const fd = await req.formData(); const v = Object.fromEntries(['your_name', 'title', 'description', 'donor_name', 'donor_contact', 'est_value', 'collected', 'notes', 'website'].map((n) => [n, String(fd.get(n) || '').trim()]));
    const added = (title) => page('Basket added', `<p class="eyebrow">${year} Charity Dinner &amp; Auction</p><h1>Thank you!</h1><p class="ok">"${esc(title)}" is on the basket list.</p>
<p>The committee can see it now. If anything changes, let the person who sent you this link know and they will update it.</p><p><a class="btn" href="/basket-form?k=${esc(k)}">Add Another Basket</a></p>`);
    if (v.website) return added(clean(v.title, 120) || 'Your basket');   // a bot filled the hidden box
    const you = clean(v.your_name, 120), title = clean(v.title, 120), donor = clean(v.donor_name, 160);
    if (!you || !title || !donor) return form(k, year, people, v, 'Please fill in your name, the basket, and who donated it.');
    const raw = v.est_value.replace(/[$,\s]/g, ''); const value = raw === '' ? null : Number(raw);
    if (value != null && !(value >= 0 && value <= 100000)) return form(k, year, people, v, 'Please enter the estimated value as a number, like 150, or leave it blank.');
    const now = new Date().toISOString(); const got = v.collected === 'yes';
    await db('basket_extras', { method: 'POST', body: { year, title, description: clean(v.description, 2000), donor_name: donor, donor_contact: clean(v.donor_contact, 200), est_value: value == null ? null : Math.round(value * 100) / 100,
      committee_member: you, received_at: got ? now : null, notes: clean(v.notes, 1000), created_by: `Team form: ${you}`, updated_at: now } });
    await alertStaff(`New auction basket: ${title}`, [`<b>${esc(you)}</b> added a donated basket through the team form.`, `Basket: <b>${esc(title)}</b>${value != null ? ` (about $${value.toLocaleString('en-US')})` : ''}`,
      `Donated by: ${esc(donor)}${v.donor_contact ? ' · ' + esc(clean(v.donor_contact, 200)) : ''}`, got ? `${esc(you)} has the basket.` : 'Not collected yet.', ...(v.notes ? [`Note: ${esc(clean(v.notes, 1000))}`] : [])],
      `${SITE_URL()}/admin/?dashboard=1#baskets`, { also: await dinnerAlso() }).catch((e) => console.error('basket form alert', e.message));
    return added(title);
  } catch (e) { console.error('basket form', e.message);
    return page('Something went wrong', `<h1>That didn't save.</h1><p>Please go back and try again in a minute. If it keeps happening, tell the person who sent you this link.</p>`, 500); }
};
