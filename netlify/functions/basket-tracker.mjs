// Basket Tracker: every auction basket for the Charity Dinner in one list.
//   Website baskets (the ones donors give or claim on the Charity Dinner page) plus other baskets people have promised us.
//   For each: who is donating it, which committee member is responsible, and whether we have it in hand.
// Staff (anyone who can see Tickets & Tables or the Auction; edit access to change):
//   POST { action: 'list' }                                   -> { year, committee: [names], rows: [...] }
//   POST { action: 'track', id, committee_member?, collected?, notes? }   -> a website basket's tracking details
//   POST { action: 'save', id?, title, description, donor_name, donor_contact, est_value, committee_member, collected, notes }  -> another basket
//   POST { action: 'delete', id }                              -> remove another basket (website baskets are managed under Donor Baskets)
//   POST { action: 'form-link' } | { action: 'form-new' }      -> the private link to the team form (basket-form.mjs), or a fresh one; the old one stops
//   POST { action: 'sheet' } | { action: 'sheet-new' }         -> the private address a Google Sheet reads (or a fresh one; the old one stops)
// A Google Sheet:
//   GET ?k=<private key>  -> the list as a spreadsheet (CSV). In Google Sheets: =IMPORTDATA("that address") in cell A1.
//   The key is worked out from the database secret plus a counter, so nothing private is stored. A wrong key shows nothing (404).
// Needs basket-tracker.sql.
import crypto from 'node:crypto';
import { db, json, fail, staffLevel, setting, env, clean, dinnerYear, SITE_URL } from './_lib.mjs';
import { FORM_REV, formUrl } from './basket-form.mjs';

const REV = 'basket_sheet_rev', COMMITTEE = 'Charity Dinner Committee';
const keyFor = (rev) => crypto.createHmac('sha256', env('SUPABASE_SERVICE_ROLE_KEY') || '').update(`basket-sheet:${rev || 0}`).digest('hex').slice(0, 40);
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_SET_UP = 'The Basket Tracker needs one setup step first: run basket-tracker.sql in Supabase, then try again.';
const missing = (e) => /basket_extras|committee_member|track_notes/.test(String(e && e.message));
const full = (c) => c ? [c.first_name, c.last_name].filter(Boolean).join(' ') : '';

// How a website basket stands: nobody yet, a donor is filling it, or it was paid for (we fill it).
const websiteStatus = (b) => !b.claimed_at ? 'Not claimed yet' : b.claim_kind === 'fill' ? 'Claimed: donor is filling it' : b.claimed_payment ? 'Paid for online: we fill it' : 'Given (check or cash): we fill it';

export async function trackerRows() {
  const year = await dinnerYear();
  const [web, extras] = await Promise.all([
    db('baskets?or=(active.eq.true,claimed_at.not.is.null)&order=sort.asc,created_at.asc&select=id,title,description,cost,active,unlisted,claimed_at,claimed_payment,claimed_contact,claimed_name,claim_kind,received_at,committee_member,track_notes,updated_at'),
    db(`basket_extras?year=eq.${year}&order=created_at.asc&select=*`)]);
  const ids = [...new Set(web.map((b) => b.claimed_contact).filter(Boolean))]; const people = new Map();
  for (let i = 0; i < ids.length; i += 80) (await db(`contacts?id=in.(${ids.slice(i, i + 80).join(',')})&select=id,first_name,last_name,email,phone,org`)).forEach((c) => people.set(c.id, c));
  const rows = [
    ...web.map((b) => { const c = people.get(b.claimed_contact);
      return { id: b.id, source: 'website', title: b.title, description: b.description || '', value: Number(b.cost) || null, claimed: !!b.claimed_at, status: websiteStatus(b),
        how: !b.claimed_at ? '' : b.claim_kind === 'fill' ? 'fill' : 'paid', donor_name: b.claimed_at ? (full(c) || (c && c.org) || b.claimed_name || '') : '', show_as: b.claimed_name || '',
        donor_contact: c ? [c.email, c.phone].filter(Boolean).join(' · ') : '', committee_member: b.committee_member || '', collected: !!b.received_at, collected_at: b.received_at || null,
        notes: b.track_notes || '', listed: !!b.active && !b.unlisted, updated_at: b.updated_at }; }),
    ...extras.map((x) => ({ id: x.id, source: 'other', title: x.title, description: x.description || '', value: x.est_value == null ? null : Number(x.est_value), claimed: true, status: 'Committed',
      how: 'other', donor_name: x.donor_name || '', show_as: '', donor_contact: x.donor_contact || '', committee_member: x.committee_member || '', collected: !!x.received_at, collected_at: x.received_at || null,
      notes: x.notes || '', listed: false, updated_at: x.updated_at, via_form: /^Team form:/.test(x.created_by || '') }))];
  return { year, rows };
}

// One spreadsheet cell. Text that a spreadsheet would treat as a formula is made plain.
const cell = (v) => { let s = v == null ? '' : String(v).replace(/\r?\n/g, '; ').trim(); if (typeof v !== 'number' && /^[=+\-@\t]/.test(s)) s = "'" + s; return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const day = (t) => { try { return t ? new Date(t).toLocaleDateString('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: 'numeric', day: 'numeric' }) : ''; } catch { return ''; } };
export function sheetCsv({ rows }) {
  const head = ['Basket', 'List', 'Status', 'Donated By', 'Donor Contact', 'Committee Member', 'Collected', 'Collected On', 'Value', "What's In It", 'Notes'];
  const body = rows.map((r) => [r.title, r.source === 'website' ? 'Website list' : 'Other basket', r.status, r.donor_name, r.donor_contact, r.committee_member, r.claimed ? (r.collected ? 'Yes' : 'Not yet') : '',
    day(r.collected_at), r.value == null ? '' : r.value, r.description, r.notes]);
  const n = rows.length, got = rows.filter((r) => r.collected).length, open = rows.filter((r) => !r.claimed).length;
  return [head, ...body, [], [`${n} baskets`, '', `${n - open} claimed or committed, ${open} not claimed yet`, '', '', '', `${got} collected`, '', '', '', `Updated ${new Date().toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'medium', timeStyle: 'short' })}`]]
    .map((r) => r.map(cell).join(',')).join('\n') + '\n';
}

const nothing = () => new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });

export default async (req) => {
  if (req.method === 'GET') {
    const k = new URL(req.url).searchParams.get('k') || '';
    try {
      if (!env('SUPABASE_SERVICE_ROLE_KEY') || !same(k, keyFor(await setting(REV, 0)))) return nothing();
      return new Response(sheetCsv(await trackerRows()), { headers: { 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
    } catch (e) { console.error('basket sheet', e.message); return new Response(missing(e) ? NOT_SET_UP : 'The basket list could not be read just now.', { status: 500, headers: { 'content-type': 'text/plain; charset=utf-8' } }); }
  }
  if (req.method !== 'POST') return fail('Use POST', 405);
  let b; try { b = await req.json(); } catch { return fail('Invalid request'); }
  const lv = Math.max(await staffLevel(req, 'dinner'), await staffLevel(req, 'auction'));
  if (lv < 1) return fail('Please sign in.', 403);
  const edit = () => lv >= 3;
  try {
    if (b.action === 'list') {
      const committee = (await db(`contacts?tags=cs.${encodeURIComponent(`{"${COMMITTEE}"}`)}&order=first_name.asc&select=first_name,last_name`)).map(full).filter(Boolean);
      return json({ ok: true, canEdit: edit(), committee, ...(await trackerRows()) });
    }
    if (!edit()) return fail('You need edit access to change the Basket Tracker.', 403);
    const now = new Date().toISOString();
    if (b.action === 'sheet' || b.action === 'sheet-new') {
      let rev = Number(await setting(REV, 0)) || 0;
      if (b.action === 'sheet-new') { rev += 1; await db('settings?on_conflict=key', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { key: REV, value: rev } }); }
      return json({ ok: true, url: `${SITE_URL()}/.netlify/functions/basket-tracker?k=${keyFor(rev)}` });
    }
    if (b.action === 'form-link' || b.action === 'form-new') {
      if (b.action === 'form-new') await db('settings?on_conflict=key', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { key: FORM_REV, value: (Number(await setting(FORM_REV, 0)) || 0) + 1 } });
      return json({ ok: true, url: await formUrl() });
    }
    if (b.action === 'track') {
      if (!UUID.test(b.id || '')) return fail('Unknown basket');
      const [cur] = await db(`baskets?id=eq.${b.id}&select=id,claimed_at,received_at`); if (!cur) return fail('That basket is no longer on the list.', 404);
      const body = { updated_at: now };
      if ('committee_member' in b) body.committee_member = clean(b.committee_member, 120);
      if ('notes' in b) body.track_notes = clean(b.notes, 1000);
      if ('collected' in b) { if (b.collected && !cur.claimed_at) return fail('Nobody has claimed this basket yet, so there is nothing to collect. Mark who gave it under Donor Baskets first.');
        body.received_at = b.collected ? (cur.received_at || now) : null; }
      await db(`baskets?id=eq.${b.id}`, { method: 'PATCH', body });
      return json({ ok: true, ...(await trackerRows()) });
    }
    if (b.action === 'save') {
      const title = clean(b.title, 120); if (!title) return fail('Give the basket a name.');
      const v = b.est_value === '' || b.est_value == null ? null : Number(b.est_value); if (v != null && !(v >= 0 && v <= 100000)) return fail('Enter the value as a number, or leave it blank.');
      const body = { title, description: clean(b.description, 2000), donor_name: clean(b.donor_name, 160), donor_contact: clean(b.donor_contact, 200), est_value: v == null ? null : Math.round(v * 100) / 100,
        committee_member: clean(b.committee_member, 120), notes: clean(b.notes, 1000), updated_at: now };
      if (b.id) { if (!UUID.test(b.id)) return fail('Unknown basket');
        const [cur] = await db(`basket_extras?id=eq.${b.id}&select=id,received_at`); if (!cur) return fail('That basket was removed.', 404);
        await db(`basket_extras?id=eq.${b.id}`, { method: 'PATCH', body: { ...body, ...('collected' in b ? { received_at: b.collected ? (cur.received_at || now) : null } : {}) } });
      } else await db('basket_extras', { method: 'POST', body: { ...body, year: await dinnerYear(), received_at: b.collected ? now : null } });
      return json({ ok: true, ...(await trackerRows()) });
    }
    if (b.action === 'delete') {
      if (!UUID.test(b.id || '')) return fail('Unknown basket');
      await db(`basket_extras?id=eq.${b.id}`, { method: 'DELETE' });
      return json({ ok: true, ...(await trackerRows()) });
    }
    return fail('Unknown request');
  } catch (e) { console.error('basket tracker', e.message); return fail(missing(e) ? NOT_SET_UP : 'That did not work just now. Please try again.', 500); }
};
