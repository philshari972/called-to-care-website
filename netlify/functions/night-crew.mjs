// Support Night Volunteers, from the admin (needs a staff member who can open "Volunteers"):
//   POST { action: 'summary', event_id }   -> how many families and kids are registered, by age group, and whether texting is on
//   POST { action: 'send', event_id, channel: 'email' | 'text', subject, body, ids: [volunteer ids] }
//        -> sends to those volunteers (edit access needed) and keeps a record of what was sent
//   POST { action: 'link', id }            -> files a volunteer under Contacts with the "Support Night Volunteer" segment
import { db, env, json, fail, staffLevel, setting, clean, upsertContact } from './_lib.mjs';
import { tally } from './support-report.mjs';
import { textingOn, e164, sendText, sendEmail, teamEmail, fill, fullName, TAG } from './_night.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function me(req) {   // who is signed in (for the "sent by" line and so replies go to them)
  const r = await fetch(`${env('SUPABASE_URL').replace(/\/$/, '')}/rest/v1/rpc/me`, { method: 'POST',
    headers: { apikey: env('SUPABASE_PUBLISHABLE_KEY') || env('SUPABASE_SERVICE_ROLE_KEY'), authorization: req.headers.get('authorization') || '', 'content-profile': 'site', 'accept-profile': 'site', 'content-type': 'application/json' }, body: '{}' }).catch(() => null);
  return (r?.ok && (await r.json().catch(() => null))) || {};
}

export default async (req) => {
  if (req.method !== 'POST') return fail('Use POST', 405);
  let b; try { b = await req.json(); } catch { return fail('Invalid request'); }
  const level = await staffLevel(req, 'volunteers');
  if (level < 1) return fail('You need access to Volunteers.', 403);
  try {
    if (b.action === 'link') {
      if (level < 3) return fail('You need edit access to Volunteers.', 403);
      if (!UUID.test(b.id || '')) return fail('Unknown volunteer');
      const [v] = await db(`night_volunteers?id=eq.${b.id}&select=*`); if (!v) return fail('Volunteer not found', 404);
      if (v.contact_id) { const [c] = await db(`contacts?id=eq.${v.contact_id}&select=tags`); if (c && !(c.tags || []).includes(TAG)) await db(`contacts?id=eq.${v.contact_id}`, { method: 'PATCH', body: { tags: [...(c.tags || []), TAG] } }); return json({ ok: true, contact_id: v.contact_id }); }
      if (!v.email) return json({ ok: true, contact_id: null });   // without an email there is nothing safe to match on
      const cid = await upsertContact({ email: v.email, first: v.first_name, last: v.last_name, phone: v.phone, tags: [TAG], source: 'Support Night volunteer' });
      await db(`night_volunteers?id=eq.${v.id}`, { method: 'PATCH', body: { contact_id: cid } });
      return json({ ok: true, contact_id: cid });
    }
    if (!UUID.test(b.event_id || '')) return fail('Choose a Support Night first.');
    const [ev] = await db(`events?id=eq.${b.event_id}&select=id,title,starts_at,location,kind`);
    if (!ev) return fail('That Support Night was not found.', 404);

    if (b.action === 'summary') {
      const subs = await db(`submissions?form=eq.support&event_id=eq.${ev.id}&select=status,data,created_at`);
      const t = tally(subs, await setting('childcare_ratios', [1, 2, 2]));
      return json({ ok: true, families: t.moms, kids: t.kids, groups: t.groups, volunteers_needed: t.volunteers, texting: textingOn() });
    }

    if (b.action === 'send') {
      if (level < 3) return fail('You need edit access to Volunteers.', 403);
      const channel = b.channel === 'text' ? 'text' : 'email'; const body = clean(b.body, channel === 'text' ? 600 : 6000); const subject = clean(b.subject, 150);
      if (!body) return fail('Write a message first.');
      if (channel === 'email' && !subject) return fail('Add a subject line.');
      if (channel === 'text' && !textingOn()) return fail('Texting is not switched on yet.');
      const ids = (Array.isArray(b.ids) ? b.ids : []).filter((x) => UUID.test(x)).slice(0, 200);
      if (!ids.length) return fail('Choose at least one volunteer.');
      const vols = await db(`night_volunteers?event_id=eq.${ev.id}&id=in.(${ids.join(',')})&select=*`);
      const who = await me(req); const by = who.name || who.email || 'Staff'; let sent = 0, failed = 0; const skipped = [];
      for (const v of vols) {
        if (channel === 'email') {
          if (!v.email) { skipped.push(fullName(v)); continue; }
          const id = await sendEmail({ to: v.email, subject, html: teamEmail({ subject, body, v, ev, from: who.name }), template: 'night-team', contactId: v.contact_id, replyTo: who.email || undefined }).catch(() => null);
          id ? sent++ : failed++;
        } else {
          const to = e164(v.phone); if (!to || !v.text_ok) { skipped.push(fullName(v)); continue; }
          (await sendText(to, `${fill(body, v)}\n\nCalled to Care. Reply STOP to opt out.`).catch(() => false)) ? sent++ : failed++;
        }
      }
      await db('night_messages', { method: 'POST', body: { event_id: ev.id, channel, subject, body, sent, failed, sent_by: by } }).catch((e) => console.error('night_messages', e.message));
      return json({ ok: true, sent, failed, skipped });
    }
    return fail('Unknown request');
  } catch (e) { console.error('night-crew', e.message); return fail(/night_volunteers|night_messages|relation/i.test(e.message) ? 'Run night-volunteers.sql in Supabase first.' : 'Something went wrong. Try again in a moment.', 500); }
};
