// Support Night volunteers: shared pieces for the admin function (night-crew) and the public sign-up page (night-signup).
import { db, env, esc, clean, digits, isEmail, sendEmail, emailShell, p } from './_lib.mjs';
import { when } from './_support.mjs';

export const LEAD_DEFAULT = 'mattieellapatrick@gmail.com';
export const TAG = 'Support Night Volunteer';
export const nightLabel = (ev) => `${ev.title || 'Support Night'} · ${when(ev.starts_at)}`;
export const fullName = (v) => [v.first_name, v.last_name].filter(Boolean).join(' ').trim();

// ---- texting (Twilio). Off until the three settings below exist in Netlify. ----
export const textingOn = () => !!(env('TWILIO_ACCOUNT_SID') && env('TWILIO_AUTH_TOKEN') && (env('TWILIO_MESSAGING_SERVICE_SID') || env('TWILIO_FROM')));
export const e164 = (phone) => { const d = digits(phone); return d.length === 10 ? `+1${d}` : ''; };
export async function sendText(to, body) {
  const sid = env('TWILIO_ACCOUNT_SID'); const form = new URLSearchParams({ To: to, Body: body });
  if (env('TWILIO_MESSAGING_SERVICE_SID')) form.set('MessagingServiceSid', env('TWILIO_MESSAGING_SERVICE_SID')); else form.set('From', env('TWILIO_FROM'));
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, { method: 'POST',
    headers: { authorization: 'Basic ' + Buffer.from(`${sid}:${env('TWILIO_AUTH_TOKEN')}`).toString('base64'), 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() });
  if (!r.ok) { const o = await r.json().catch(() => ({})); console.error('Twilio error', r.status, String(o.message || '').slice(0, 200)); }
  return r.ok;
}

// What staff type becomes the message: {first_name} is filled in, blank lines make paragraphs.
export const fill = (text, v) => String(text || '').replace(/\{\{?\s*first_name\s*\}?\}/gi, v.first_name || 'friend');
export function teamEmail({ subject, body, v, ev, from }) {
  const paras = fill(body, v).split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean).map((x) => p(esc(x).replace(/\n/g, '<br>'))).join('');
  return emailShell({ heading: esc(subject), bodyHtml: paras + p(`<span style="color:#5E6B78;font-size:14px;">${esc(nightLabel(ev))}${ev.location ? '<br>' + esc(ev.location) : ''}${v.area ? `<br>Your spot: <b>${esc(v.area)}</b>` : ''}</span>`),
    reason: `You're receiving this because you volunteer at Support Night with We Are Called to Care.${from ? ' Reply to reach ' + esc(from) + '.' : ''}` });
}
export const cleanVol = (d) => ({ first_name: clean(d.first_name, 80), last_name: clean(d.last_name, 80), email: isEmail(clean(d.email, 200)) ? clean(d.email, 200).toLowerCase() : '', phone: clean(d.phone, 30) });
export const upcomingNights = async (n = 3) => (await db(`events?kind=eq.support_night&select=id,title,starts_at,location&starts_at=gte.${new Date().toISOString()}&order=starts_at.asc`))
  .sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at)).slice(0, n);
export { sendEmail };
