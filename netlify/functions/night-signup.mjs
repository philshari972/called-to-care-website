// The public volunteer sign-up for Support Night: wearecalledtocare.com/serve
//   GET  -> a short form: pick a night, your name, email, phone, and where you would like to help
//   POST -> adds the person to that night's volunteer list as "Signed up", thanks them by email, and tells the volunteer leader
import { db, esc, clean, isEmail, fmtPhone, digits, setting, upsertContact, sendEmail, emailShell, p, box, btn, SITE_URL, env } from './_lib.mjs';
import { when } from './_support.mjs';
import { upcomingNights, LEAD_DEFAULT, TAG, nightLabel } from './_night.mjs';

const page = (title, body, status = 200) => new Response(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · We Are Called to Care</title>
<meta name="description" content="Volunteer with childcare at a Called to Care Support Night for foster and adoptive moms.">
<link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Figtree:wght@400;600;700&display=swap" rel="stylesheet">
<style>*{box-sizing:border-box}body{margin:0;background:#E6EFF4;font-family:Figtree,'Helvetica Neue',Arial,sans-serif;color:#13283A;line-height:1.6}
main{background:#fff;border-radius:22px;width:min(600px,calc(100% - 32px));margin:28px auto;overflow:hidden}
header{background:#1D4766;padding:26px 24px 22px}header img{width:210px;height:auto;display:block;margin:0 auto}
section{padding:32px 32px 36px}@media (max-width:520px){section{padding:26px 20px 30px}}
h1{font-family:'Instrument Serif',Georgia,serif;font-weight:400;font-size:2.5rem;line-height:1.05;color:#1D4766;margin:0 0 12px}
p{margin:0 0 16px}.note{font-size:.9rem;color:#4A6176}
form{display:grid;gap:16px}fieldset{border:0;padding:0;margin:0;display:grid;gap:10px}legend,label.f{font-weight:700;font-size:.95rem;padding:0;margin-bottom:6px;display:block}
.r2{display:grid;grid-template-columns:1fr 1fr;gap:14px}@media (max-width:520px){.r2{grid-template-columns:1fr}}
input[type=text],input[type=email],input[type=tel],select{font:inherit;border:1.5px solid #B5CFDC;border-radius:10px;padding:12px 14px;width:100%;background:#fff;color:inherit}
input:focus-visible,select:focus-visible,button:focus-visible,a:focus-visible{outline:3px solid #1E5F82;outline-offset:2px}
.pick{display:flex;gap:12px;align-items:flex-start;border:1.5px solid #D5E2EA;border-radius:12px;padding:13px 15px;cursor:pointer}.pick:has(input:checked){border-color:#1D4766;background:#E6EFF4}
.pick input{margin-top:4px;width:18px;height:18px;accent-color:#1D4766;flex:none}.pick b{display:block;color:#1D4766}.pick span{font-size:.92rem;color:#4A6176}
.tick{display:flex;gap:10px;align-items:flex-start;font-size:.95rem}.tick input{margin-top:4px;width:18px;height:18px;accent-color:#1D4766;flex:none}
button{font:inherit;font-weight:700;border:0;border-radius:999px;padding:15px 30px;background:#E2197A;color:#fff;cursor:pointer;justify-self:start}
.err{background:#FCE6F0;border-radius:12px;padding:12px 16px;color:#8E0F4C;font-weight:600;margin:0 0 18px}.hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}a{color:#1E5F82}</style></head>
<body><main><header><a href="${SITE_URL()}/"><img src="${SITE_URL()}/assets/logo-white.png" alt="We Are Called to Care" width="778" height="189"></a></header><section>${body}</section></main></body></html>`,
  { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
const lead = async () => String(await setting('night_lead_email', LEAD_DEFAULT) || LEAD_DEFAULT).split(/[,;\s]+/).filter(isEmail);

function form(nights, areas, v = {}, error = '') {
  return `<h1>Serve at Support Night</h1>
<p>While foster and adoptive moms spend an evening together, our volunteers care for their kids down the hall. Pick a night, and our volunteer leader will be in touch with your spot.</p>
${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}
<form method="post" action="/serve" novalidate>
  <fieldset><legend>Which night?</legend>${nights.map((n, i) => `<label class="pick"><input type="radio" name="event_id" value="${n.id}" ${(v.event_id ? v.event_id === n.id : i === 0) ? 'checked' : ''} required><div><b>${esc(when(n.starts_at))}</b><span>${esc([n.title, n.location].filter(Boolean).join(' · '))}</span></div></label>`).join('')}</fieldset>
  <div class="r2"><div><label class="f" for="v-first">First name</label><input type="text" id="v-first" name="first_name" value="${esc(v.first_name || '')}" autocomplete="given-name" required maxlength="80"></div>
  <div><label class="f" for="v-last">Last name</label><input type="text" id="v-last" name="last_name" value="${esc(v.last_name || '')}" autocomplete="family-name" required maxlength="80"></div></div>
  <div class="r2"><div><label class="f" for="v-email">Email</label><input type="email" id="v-email" name="email" value="${esc(v.email || '')}" autocomplete="email" required maxlength="200"></div>
  <div><label class="f" for="v-phone">Mobile phone</label><input type="tel" id="v-phone" name="phone" value="${esc(v.phone || '')}" autocomplete="tel" required maxlength="30"></div></div>
  <div><label class="f" for="v-area">Where would you like to help?</label><select id="v-area" name="area"><option value="">Wherever I'm needed</option>${areas.map((a) => `<option ${v.area === a ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select></div>
  <label class="tick"><input type="checkbox" name="text_ok" value="1" ${v.text_ok ? 'checked' : ''}><span>Text me reminders and updates about the nights I'm serving. Message frequency varies. Message and data rates may apply. Reply STOP to opt out, HELP for help. Agreeing is not required to volunteer. <a href="/privacy/#texting">Privacy policy and texting terms</a></span></label>
  <div class="hp" aria-hidden="true"><label>Leave this empty<input type="text" name="company" tabindex="-1" autocomplete="off"></label></div>
  <input type="hidden" name="ts" value="${Date.now()}">
  <button type="submit">Sign Me Up</button>
</form>`;
}

export default async (req) => {
  let nights = [], areas = [];
  try { nights = await upcomingNights(3); areas = (await db('night_areas?select=name,sort&order=sort.asc')).map((a) => a.name); }
  catch (e) { console.error('night-signup', e.message); }
  if (!nights.length) return page('Serve at Support Night', `<h1>Serve at Support Night</h1><p>There isn't a Support Night open for volunteers right now. Write to <a href="mailto:${esc(env('EMAIL_REPLY_TO', 'shari@wearecalledtocare.com'))}">${esc(env('EMAIL_REPLY_TO', 'shari@wearecalledtocare.com'))}</a> and we'll let you know when the next one is set.</p>`);
  if (req.method !== 'POST') return page('Serve at Support Night', form(nights, areas));

  const f = new URLSearchParams(await req.text().catch(() => ''));
  const v = { event_id: f.get('event_id') || '', first_name: clean(f.get('first_name'), 80), last_name: clean(f.get('last_name'), 80), email: clean(f.get('email'), 200).toLowerCase(),
    phone: clean(f.get('phone'), 30), area: areas.includes(f.get('area')) ? f.get('area') : '', text_ok: f.get('text_ok') === '1' };
  const ev = nights.find((n) => n.id === v.event_id);
  const done = (first) => page('You are signed up', `<h1>Thank you${first ? ', ' + esc(first) : ''}!</h1><p>You're on the volunteer list for <b>${esc(ev ? when(ev.starts_at) : 'Support Night')}</b>. Our volunteer leader will confirm your spot and send the details before the night.</p><p class="note">Something change? Just reply to the confirmation email we sent you.</p><p><a href="${SITE_URL()}/">Back to wearecalledtocare.com</a></p>`);
  // Quiet exits for robots: a filled hidden box, or a form sent faster than a person can type.
  if (f.get('company') || Date.now() - Number(f.get('ts') || 0) < 2500) return done(v.first_name);
  const bad = !ev ? 'Choose which night you can serve.' : !v.first_name || !v.last_name ? 'Add your first and last name.' : !isEmail(v.email) ? 'That email address does not look right.' : digits(v.phone).length !== 10 ? 'Add a 10-digit mobile number so our leader can reach you.' : '';
  if (bad) return page('Serve at Support Night', form(nights, areas, v, bad), 400);
  try {
    const phone = fmtPhone(v.phone);
    const cid = await upsertContact({ email: v.email, first: v.first_name, last: v.last_name, phone, tags: [TAG], source: 'Support Night volunteer sign-up' });
    const [had] = await db(`night_volunteers?event_id=eq.${ev.id}&email=ilike.${encodeURIComponent(v.email)}&select=id,status,area&limit=1`);
    if (had) await db(`night_volunteers?id=eq.${had.id}`, { method: 'PATCH', body: { first_name: v.first_name, last_name: v.last_name, phone, text_ok: v.text_ok, contact_id: cid, updated_at: new Date().toISOString(), ...(had.status === "Can't make it" ? { status: 'Signed up' } : {}) } });
    else await db('night_volunteers', { method: 'POST', body: { event_id: ev.id, contact_id: cid, first_name: v.first_name, last_name: v.last_name, email: v.email, phone, area: '', status: 'Signed up', text_ok: v.text_ok,
      notes: v.area ? `Would like to help with: ${v.area}` : '', source: 'Website sign-up' } });
    await sendEmail({ to: v.email, contactId: cid, template: 'night-signup', subject: `You're signed up to serve: ${when(ev.starts_at)}`,
      html: emailShell({ heading: `Thank you, ${esc(v.first_name)}!`, bodyHtml: p(`You're on the volunteer list for Support Night. Our volunteer leader will confirm your spot and send the details before the night.`)
        + box([['When', esc(when(ev.starts_at))], ...(ev.location ? [['Where', esc(ev.location)]] : []), ...(v.area ? [['You asked to help with', esc(v.area)]] : [])]) + p('If your plans change, just reply to this email.'),
        reason: "You're receiving this because you signed up to volunteer at Support Night." }), replyTo: (await lead())[0] }).catch(() => null);
    if (!had) for (const to of await lead()) await sendEmail({ to, template: 'night-signup-alert', subject: `New Support Night volunteer: ${v.first_name} ${v.last_name}`,
      html: emailShell({ heading: 'New volunteer sign-up', bodyHtml: box([['Name', esc(`${v.first_name} ${v.last_name}`)], ['Night', esc(nightLabel(ev))], ['Email', esc(v.email)], ['Phone', esc(phone)], ['Would like', esc(v.area || "Wherever they're needed")], ['Texts OK', v.text_ok ? 'Yes' : 'No']])
        + btn('Open the Volunteer List', `${SITE_URL()}/admin/#nightcrew`), reason: 'You receive Support Night volunteer sign-ups.' }), replyTo: v.email }).catch(() => null);
  } catch (e) { console.error('night-signup save', e.message); return page('Serve at Support Night', form(nights, areas, v, 'That did not go through. Please try again in a moment.'), 500); }
  return done(v.first_name);
};
