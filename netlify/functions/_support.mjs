// Support Night: RSVP links, reminder emails.
import crypto from 'node:crypto';
import { db, sendEmail, emailShell, p, btn, box, esc, SITE_URL } from './_lib.mjs';

export const AGES = ['Newborn-2 years', '3 years-5 years', '1st Grade - 5th Grade'];
export const ageLabel = (a) => ({ 'Newborn-2 years': 'Newborn–2 years', '3 years-5 years': '3–5 years', '1st Grade - 5th Grade': '1st–5th grade' }[a] || a || '');
export const newToken = () => crypto.randomBytes(12).toString('hex');
export const rsvpLink = (sub) => `${SITE_URL()}/?r=${sub.id}.${sub.admin?.manage_token || ''}#rsvp`;
export const when = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago', weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(' at ', ' · ');
export const cleanKids = (list) => (Array.isArray(list) ? list : []).slice(0, 8)
  .map((k) => ({ first: String(k.first || '').trim().slice(0, 40), age_group: AGES.includes(k.age_group) ? k.age_group : '' }))
  .filter((k) => k.first);

export async function ensureToken(sub) {
  if (sub.admin?.manage_token) return sub;
  const admin = { ...(sub.admin || {}), manage_token: newToken() };
  await db(`submissions?id=eq.${sub.id}`, { method: 'PATCH', body: { admin } });
  return { ...sub, admin };
}

const DEFAULT_PLACE = 'Called to Care office, 1111 W South St, Plano, IL';
const part = (iso, o) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago', ...o });
// Two reminders: two days before, and the morning of. Both lead with the start time and the address.
export async function sendReminder(sub, ev, { dayOf = false } = {}) {
  const d = sub.data || {}; const kids = cleanKids(d.children);
  const link = rsvpLink(sub);
  const weekday = part(ev.starts_at, { weekday: 'long' }), date = part(ev.starts_at, { weekday: 'long', month: 'long', day: 'numeric' }), time = part(ev.starts_at, { hour: 'numeric', minute: '2-digit' });
  const tonight = Number(part(ev.starts_at, { hour: 'numeric', hour12: false })) >= 17 ? 'tonight' : 'today';
  const place = String(ev.location || '').trim() || DEFAULT_PLACE;
  const map = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;
  const first = esc(d.first_name || '');
  const html = emailShell({
    preheader: dayOf ? `Support Night is ${tonight} at ${time}. ${place}.` : `Support Night is ${date} at ${time}. ${place}.`,
    heading: dayOf ? `See you ${tonight}${first ? ', ' + first : ''}!` : `See you ${esc(weekday)}${first ? ', ' + first : ''}!`,
    bodyHtml: p(dayOf ? `<b>Support Night is ${tonight} at ${esc(time)}.</b> We have a seat saved for you and can't wait to see you.`
                      : `Just a reminder that you're registered for <b>Support Night</b> this ${esc(weekday)}. We can't wait to see you.`)
      + box([['Date', esc(date)], ['Starts at', `<b>${esc(time)}</b>`], ['Where', `${esc(place)}<br><a href="${map}" style="color:#1E5F82;">Get directions</a>`], ['Children in childcare', kids.length ? esc(kids.map((k) => `${k.first} (${ageLabel(k.age_group)})`).join(', ')) : 'None']])
      + p(dayOf ? 'Something come up? Please let us know as soon as you can so we can plan childcare.'
                : 'Plans change, and that\'s okay. If you need to add or remove a child, or can\'t make it, please let us know so we can plan childcare.')
      + btn('Update or Cancel My RSVP', link)
      + p('<span style="font-size:14px;color:#5E6B78">Questions? Just reply to this email.</span>'),
    reason: "You're receiving this because you registered for Support Night on wearecalledtocare.com." });
  await sendEmail({ to: String(d.email || '').toLowerCase(), subject: dayOf ? `${tonight === 'tonight' ? 'Tonight' : 'Today'} at ${time}: Support Night` : `Reminder: Support Night ${date} at ${time}`, html, template: dayOf ? 'support-reminder-day' : 'support-reminder', contactId: sub.contact_id });
}
