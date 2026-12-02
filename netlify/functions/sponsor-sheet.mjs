// A live sponsor list a Google Sheet can read by itself.
//   GET  /sponsor-sheet?k=<private key>[&year=2027]  -> the sponsorships as a spreadsheet (CSV), newest dinner first.
//        In Google Sheets: =IMPORTDATA("that address") in cell A1. Sheets re-reads it about once an hour and when the sheet is opened.
//        A wrong or missing key shows nothing (404).
//   POST { action: 'link' }  -> the private address (needs a staff member who can edit Sponsors & Guests)
//   POST { action: 'new' }   -> throw the old address away and make a new one (the old one stops working at once)
// The key is never stored anywhere: it is worked out from the database secret plus a counter, so nothing private sits in the repo or in settings.
import crypto from 'node:crypto';
import { db, json, fail, staffLevel, setting, env, dinnerYear, SITE_URL } from './_lib.mjs';

const REV = 'sponsor_sheet_rev';
const keyFor = (rev) => crypto.createHmac('sha256', env('SUPABASE_SERVICE_ROLE_KEY') || '').update(`sponsor-sheet:${rev || 0}`).digest('hex').slice(0, 40);
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const nothing = () => new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });

// One spreadsheet cell. Text that a spreadsheet would treat as a formula is made plain.
const cell = (v) => { let s = v == null ? '' : String(v).replace(/\r?\n/g, '; ').trim(); if (typeof v !== 'number' && /^[=+\-@\t]/.test(s)) s = "'" + s; return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const money = (n) => Math.round(Number(n || 0) * 100) / 100;
const day = (t) => { try { return new Date(t).toLocaleDateString('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: 'numeric', day: 'numeric' }); } catch { return ''; } };

async function all(path) { const out = []; for (let off = 0; off < 20000; off += 1000) { const part = await db(`${path}&limit=1000&offset=${off}`); out.push(...part); if (part.length < 1000) break; } return out; }

export async function sheetRows(year) {
  const sps = await all(`sponsorships?select=*${year ? `&year=eq.${year}` : ''}`);
  const ids = [...new Set(sps.map((s) => s.contact_id).filter(Boolean))]; const people = new Map();
  for (let i = 0; i < ids.length; i += 80) (await db(`contacts?id=in.(${ids.slice(i, i + 80).join(',')})&select=id,email,first_name,last_name,org,phone,street,city,state,zip`)).forEach((c) => people.set(c.id, c));
  const counts = (s) => ['Committed', 'Invoiced', 'Partially Paid', 'Paid in Full'].includes(s.status);
  const name = (s, c) => s.sponsor_name || c.org || [c.first_name, c.last_name].filter(Boolean).join(' ');
  sps.sort((a, b) => b.year - a.year || Number(b.amount || 0) - Number(a.amount || 0) || String(a.sponsor_name).localeCompare(String(b.sponsor_name)));
  const head = ['Dinner Year', 'Sponsor', 'Level', 'Pledged', 'Received', 'Still Owed', 'Status', 'Paid By', 'Contact', 'Email', 'Phone', 'Street', 'City', 'State', 'ZIP', 'Guest Names', 'Notes', 'How It Came In', 'Date Added'];
  const rows = sps.map((s) => { const c = people.get(s.contact_id) || {}; const who = [c.first_name, c.last_name].filter(Boolean).join(' ');
    return [s.year, name(s, c), s.level, money(s.amount), money(s.received), counts(s) ? Math.max(0, money(Number(s.amount || 0) - Number(s.received || 0))) : 0, s.status, s.method, who, c.email, c.phone, c.street, c.city, c.state, c.zip, s.guest_names, s.notes, s.source, day(s.created_at)]; });
  return [head, ...rows];
}

export default async (req) => {
  const url = new URL(req.url);
  if (req.method === 'GET') {
    const k = url.searchParams.get('k') || '';
    try {
      if (!env('SUPABASE_SERVICE_ROLE_KEY') || !same(k, keyFor(await setting(REV, 0)))) return nothing();
      const y = url.searchParams.get('year'); const year = /^\d{4}$/.test(y || '') ? +y : y === 'next' ? await dinnerYear() : 0;
      const rows = await sheetRows(year);
      return new Response(rows.map((r) => r.map(cell).join(',')).join('\n') + '\n', { headers: { 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
    } catch (e) { console.error('sponsor sheet', e.message); return new Response('The sponsor list could not be read just now.', { status: 500, headers: { 'content-type': 'text/plain; charset=utf-8' } }); }
  }
  if (req.method !== 'POST') return fail('Use POST', 405);
  let b; try { b = await req.json(); } catch { return fail('Invalid request'); }
  if ((await staffLevel(req, 'sponsors')) < 3) return fail('You need edit access to Sponsors & Guests.', 403);
  try {
    let rev = Number(await setting(REV, 0)) || 0;
    if (b.action === 'new') { rev += 1; await db('settings?on_conflict=key', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { key: REV, value: rev } }); }
    else if (b.action !== 'link') return fail('Unknown request');
    const base = `${SITE_URL()}/.netlify/functions/sponsor-sheet?k=${keyFor(rev)}`;
    return json({ ok: true, url: base, year: await dinnerYear() });
  } catch (e) { console.error('sponsor sheet link', e.message); return fail('The link could not be made just now.', 500); }
};
