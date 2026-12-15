// Shared helpers for the server functions. No outside packages: everything uses fetch.
// Secrets come from Netlify environment variables (Site configuration -> Environment variables).
export const env = (k, d = '') => (globalThis.Netlify?.env?.get?.(k) ?? process.env[k] ?? d);

export const SITE_URL = () => env('SITE_URL', 'https://wearecalledtocare.com').replace(/\/$/, '');
export const DINNER_YEAR = 2027;   // only a fallback: the year really comes from the Events list (see dinnerYear below)

// Which Charity Dinner the website is selling: the next upcoming event of type "dinner" in the admin's Events list.
// After a dinner is over it stays on that year until the next dinner is added. Checked at most once a minute.
let _dy = { at: 0, y: 0 };
const centralYear = (iso) => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', year: 'numeric' }).format(new Date(iso)));
export async function dinnerYear() {
  if (_dy.y && Date.now() - _dy.at < 60000) return _dy.y;
  let y = DINNER_YEAR;
  try {
    const now = new Date().toISOString();
    let [ev] = await db(`events?kind=eq.dinner&starts_at=gt.${now}&select=starts_at&order=starts_at.asc&limit=1`);
    if (!ev) [ev] = await db('events?kind=eq.dinner&select=starts_at&order=starts_at.desc&limit=1');
    if (ev && ev.starts_at) y = Math.max(DINNER_YEAR, centralYear(ev.starts_at));
  } catch (e) { console.error('dinnerYear', e.message); return _dy.y || DINNER_YEAR; }
  _dy = { at: Date.now(), y }; return y;
}
export const _resetDinnerYear = () => { _dy = { at: 0, y: 0 }; };

// ---------- prices live on the server so nobody can change them in the browser ----------
// What each level costs and what the sponsor gets. "perks" is the same list shown on the Charity Dinner page;
// "seats" is how many dinner guests come with the level (we ask the sponsor for that many names).
const PRINTED = 'Company or individual featured on all printed materials';
export const SPONSOR_LEVELS = {
  legacy: { name: 'Legacy Sponsor', level: 'Legacy', price: 15000, seats: 10, seating: 'a premier table for 10 guests',
    perks: [PRINTED, 'Premier table seating for 10 guests', 'Recognition as a Legacy sponsor on large signage at the event', 'Full-page color ad in the program book', 'Two complimentary Golden Tickets'] },
  gold: { name: 'Gold Sponsor', level: 'Gold', price: 10000, seats: 10, seating: 'a premier table for 10 guests',
    perks: [PRINTED, 'Premier table seating for 10 guests', 'Recognition as a Gold sponsor on large signage at the event', 'Full-page color ad in the program book', 'One complimentary Golden Ticket'] },
  platinum: { name: 'Platinum Sponsor', level: 'Platinum', price: 5000, seats: 4, seating: 'premier table seating for 4 guests',
    perks: [PRINTED, 'Premier table seating for 4 guests', 'Recognition as a Platinum sponsor on signage at the event', 'Half-page color ad in the program book'] },
  diamond: { name: 'Diamond Sponsor', level: 'Diamond', price: 2500, seats: 2, seating: 'two tickets to the dinner',
    perks: [PRINTED, 'Two tickets to the dinner', 'Recognition as a Diamond sponsor on signage at the event', 'Quarter-page color ad in the program book'] },
  sapphire: { name: 'Sapphire Sponsor', level: 'Sapphire', price: 1500, seats: 0,
    perks: [PRINTED, 'Recognition as a Sapphire sponsor on signage at the event', 'Recognition in the program book', 'Shout-out at the Charity Dinner'] },
  ruby: { name: 'Ruby Sponsor', level: 'Ruby', price: 750, seats: 0, perks: ['Recognition in the program book', 'Shout-out at the Charity Dinner'] },
  friend: { name: 'Friend Sponsor', level: 'Friend', price: 250, seats: 0, perks: ['Your name in the program book'] },
  appetizer: { name: 'Appetizer Table Sponsor', level: 'Appetizer Table', price: 1000, limit: 1, seats: 0, perks: ['Recognized at the appetizer table'] },
  dessert: { name: 'Dessert Table Sponsor', level: 'Dessert Table', price: 1000, limit: 2, seats: 0, perks: ['Recognized at the dessert table'] },
  flowers: { name: 'Flowers Sponsor', level: 'Flowers', price: 1000, limit: 2, seats: 0, perks: ['Recognized on signage at the event'] },
};
// Find a level by its key ("platinum"), its short name ("Platinum") or its full name ("Platinum Sponsor").
export const sponsorLevel = (v) => { const t = String(v || '').trim().toLowerCase(); return SPONSOR_LEVELS[t] || Object.values(SPONSOR_LEVELS).find((l) => l.level.toLowerCase() === t || l.name.toLowerCase() === t) || null; };
export const TICKET_PRICE = 100, TABLE_PRICE = 1000;
// Regular dinner tickets open on their own at noon (Chicago) on Dec 15, 2026. Turning tickets on in the admin opens them sooner.
export const TICKETS_OPEN_AT = Date.parse('2026-12-15T18:00:00Z');
export const ticketsOpen = async (now = Date.now()) => now >= TICKETS_OPEN_AT || !!(await setting('tickets_on', false));
// Donor baskets can be claimed (the donor fills it) through the end of the deadline day, Chicago time.
export function claimsOpen(cl) {
  if (!cl || cl.on === false || !/^\d{4}-\d{2}-\d{2}$/.test(cl.deadline || '')) return false;
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
  return today <= cl.deadline;
}
export const longDate = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export const CHECK_ADDRESS = ['Called to Care', '15450 State Route 47', 'Newark, IL 60541'];

// ---------- responses ----------
const CORS = { 'content-type': 'application/json', 'cache-control': 'no-store' };
export const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: CORS });
export const fail = (msg, status = 400) => json({ ok: false, error: msg }, status);

// ---------- Supabase (service role, "site" schema) ----------
export async function db(path, { method = 'GET', body, prefer, schema = 'site' } = {}) {
  const url = env('SUPABASE_URL'), key = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) throw new Error('Database is not configured');
  const headers = { apikey: key, authorization: `Bearer ${key}`, 'accept-profile': schema, 'content-profile': schema, 'content-type': 'application/json' };
  if (prefer) headers.prefer = prefer;
  const r = await fetch(`${url.replace(/\/$/, '')}/rest/v1/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`Database ${r.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}
export const rpc = (fn, args = {}) => db(`rpc/${fn}`, { method: 'POST', body: args });

// Access level (0 none, 1 view, 2 notes, 3 edit) of the signed-in staff member calling a function from the admin.
export async function staffLevel(req, section) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token || !env('SUPABASE_URL')) return 0;
  const r = await fetch(`${env('SUPABASE_URL').replace(/\/$/, '')}/rest/v1/rpc/level_for`, {
    method: 'POST', headers: { apikey: env('SUPABASE_PUBLISHABLE_KEY') || env('SUPABASE_SERVICE_ROLE_KEY'), authorization: `Bearer ${token}`, 'content-profile': 'site', 'accept-profile': 'site', 'content-type': 'application/json' },
    body: JSON.stringify({ p_section: section }) }).catch(() => null);
  if (!r?.ok) return 0;
  return Number(await r.json()) || 0;
}

// ---------- input cleanup ----------
export const clean = (v, max = 500) => String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
export const isEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
export const digits = (p) => String(p || '').replace(/\D/g, '').slice(-10);
export const fmtPhone = (p) => { const d = digits(p); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : clean(p, 30); };
export const money = (n) => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 });
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Bots fill hidden fields and submit instantly.
export function looksLikeBot(body) {
  if (body?.website) return true;                         // hidden honeypot field
  const t = Number(body?.t || 0);
  if (t < 0) return -t < 2000;                            // newer pages send time on page (no clock needed)
  return t > 0 && Date.now() - t < 2500 && Date.now() - t > -60000;   // older pages: submitted < 2.5s after load
}

// ---------- contacts: one person per email, tags added (never removed) ----------
export async function upsertContact({ email, first, last, phone, street, city, state, zip, org, kind, tags = [], source = '' }) {
  email = clean(email, 200).toLowerCase();
  const fields = Object.fromEntries(Object.entries({
    first_name: clean(first, 80), last_name: clean(last, 80), phone: phone ? fmtPhone(phone) : '', street: clean(street, 200),
    city: clean(city, 80), state: clean(state, 2).toUpperCase(), zip: clean(zip, 10), org: clean(org, 150),
  }).filter(([, v]) => v));
  if (kind) fields.kind = kind;
  let row = email ? (await db(`contacts?select=id,tags&email=ilike.${encodeURIComponent(email)}&limit=1`))[0] : null;
  if (row) {
    const merged = [...new Set([...(row.tags || []), ...tags])];
    await db(`contacts?id=eq.${row.id}`, { method: 'PATCH', body: { ...fields, tags: merged } });
    return row.id;
  }
  const [created] = await db('contacts', { method: 'POST', prefer: 'return=representation', body: { email: email || null, ...fields, tags, source } });
  return created.id;
}

export async function setting(key, fallback) {
  try { const r = await db(`settings?key=eq.${encodeURIComponent(key)}&select=value`); return r[0] ? r[0].value : fallback; }
  catch { return fallback; }
}

// ---------- email (Resend) ----------
// Why the most recent email could not be sent, in plain words ('' when it went out). For screens that need to say why.
let _emailWhy = '';
export const emailWhy = () => _emailWhy;
const whyNot = (status, out) => { const m = String(out?.message || out?.error || '').slice(0, 160);
  if (status === 429) return /quota|daily|monthly/i.test(m) ? 'the email service has reached its sending limit for now' : 'the email service is busy; wait a minute and try again';
  if (status === 401 || status === 403) return 'the email service refused the request (the sending key or domain needs attention in Resend)';
  return m ? `the email service said: ${m}` : `the email service returned an error (${status})`; };
export async function sendEmail({ to, subject, html, template, contactId, replyTo, attachments }) {
  subject = String(subject || '').replace(/\s+/g, ' ').trim();   // a subject can never contain a line break
  _emailWhy = '';
  const key = env('RESEND_API_KEY');
  const from = env('EMAIL_FROM', 'We Are Called to Care <hello@wearecalledtocare.com>');
  if (!key) { console.log('[email skipped: no RESEND_API_KEY]', template, to); _emailWhy = 'email sending is not set up on the website'; return null; }
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from, to: [to], subject, html, reply_to: replyTo || env('EMAIL_REPLY_TO', 'shari@wearecalledtocare.com'), ...(attachments?.length ? { attachments } : {}) }),
  });
  const out = await r.json().catch(() => ({}));
  try { await db('email_log', { method: 'POST', body: { to_email: to, template, subject, contact_id: contactId || null, provider_id: out.id || null, status: r.ok ? 'sent' : 'failed' } }); } catch {}
  if (!r.ok) { console.error('Resend error', r.status, JSON.stringify(out).slice(0, 300)); _emailWhy = whyNot(r.status, out); }
  return out.id || null;
}

// Branded email shell (same look as the email templates; tables + inline styles for every inbox).
const NAVY = '#1D4766', PINK = '#E2197A', SKY = '#B5CFDC', INK = '#2B3440', MUTED = '#5E6B78', LINE = '#E4E9EE';
const SERIF = "'Instrument Serif', Georgia, 'Times New Roman', serif", SANS = "Figtree, 'Helvetica Neue', Arial, sans-serif";
export function emailShell({ preheader = '', heading, bodyHtml, reason = "You're receiving this because you contacted We Are Called to Care." }) {
  const logo = `${SITE_URL()}/assets/logo-white.png`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting">
<link href="https://fonts.googleapis.com/css2?family=Instrument+Serif&family=Figtree:wght@400;600;700&display=swap" rel="stylesheet">
<style>@media (max-width:620px){.wrap{width:100%!important}.px{padding-left:24px!important;padding-right:24px!important}}</style></head>
<body style="margin:0;padding:0;background:#FBF8F4;">
<div style="display:none;max-height:0;overflow:hidden;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FBF8F4;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" class="wrap" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:600px;background:#fff;border-radius:14px;overflow:hidden;">
<tr><td align="center" style="background:${NAVY};padding:26px 24px 22px;"><img src="${logo}" width="210" alt="We Are Called to Care" style="display:block;width:210px;height:auto;border:0;color:#ffffff;font-family:Georgia,serif;font-size:22px;"></td></tr>
<tr><td class="px" style="padding:36px 44px 30px;">
<h1 style="margin:0 0 16px;font-family:${SERIF};font-weight:400;font-size:40px;line-height:44px;color:${NAVY};">${heading}</h1>
<div style="font-family:${SANS};font-size:16px;line-height:26px;color:${INK};">${bodyHtml}</div>
</td></tr>
<tr><td class="px" align="center" style="background:${NAVY};padding:26px 40px 30px;font-family:${SANS};font-size:12px;line-height:19px;color:#9fb6c7;">
<div style="font-family:${SERIF};font-style:italic;font-size:20px;color:#fff;margin-bottom:10px;">&ldquo;Let us love in deed and in truth.&rdquo; <span style="font-style:normal;font-size:12px;color:#F6C3DA;">1 John 3:18</span></div>
Called to Care &middot; 15450&#8203; State Route&#8203; 47 &middot; New&#8203;ark, IL 605&#8203;41<br>${esc(reason).replace(/wearecalledtocare\.com/g, 'wearecalled&#8203;tocare&#8203;.com')}<br>
<a href="${SITE_URL()}" style="color:${SKY};">wearecalledtocare.com</a></td></tr>
</table></td></tr></table></body></html>`;
}
export const p = (t) => `<p style="margin:0 0 14px;">${t}</p>`;
export const btn = (t, href) => `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 16px;"><tr><td style="background:${PINK};border-radius:999px;"><a href="${href}" style="display:inline-block;padding:14px 28px;font-family:${SANS};font-size:15px;font-weight:700;color:#fff;text-decoration:none;">${t} &rarr;</a></td></tr></table>`;
export const box = (rows) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${LINE};border-radius:12px;margin:6px 0 18px;">${rows.map(([k, v]) => `<tr><td style="padding:9px 18px;font-family:${SANS};font-size:14px;color:${MUTED};">${esc(k)}</td><td align="right" style="padding:9px 18px;font-family:${SANS};font-size:14px;color:${NAVY};font-weight:600;">${v}</td></tr>`).join('')}</table>`;

// Staff alert (plain and short).
// Extra people who get Charity Dinner alerts (ticket sales, the waiting list, sponsorships, basket claims). Changed in admin Settings.
export const dinnerAlso = () => setting('dinner_alert_email', ['wendy@wearecalledtocare.com']).catch(() => []);
export async function alertStaff(subject, lines, link, { skip = [], also = [] } = {}) {
  // One address, a comma-separated list, or a JSON list of addresses.
  const raw = await setting('staff_alert_email', 'shari@wearecalledtocare.com');
  const skipSet = new Set(skip.map((x) => String(x).trim().toLowerCase()));
  const list = [].concat(raw).flatMap((x) => String(x).split(',')).map((x) => x.trim()).filter(isEmail).filter((x) => !skipSet.has(x.toLowerCase()));
  for (const x of [].concat(also || []).flatMap((y) => String(y).split(',')).map((y) => y.trim()).filter(isEmail)) if (!list.some((y) => y.toLowerCase() === x.toLowerCase())) list.push(x);
  const html = emailShell({ heading: esc(subject), bodyHtml: lines.map((l) => p(l)).join('') + (link ? btn('Open in admin', link) : ''), reason: 'Staff notification from the Called to Care website.' });
  for (const to of list) await sendEmail({ to, subject: `[Website] ${subject}`, html, template: 'staff-alert' });
}

// ---------- after a payment succeeds (Stripe webhook or PayPal capture) ----------
// Idempotent: does nothing if this payment was already finalized.
// The receipt email. finalizePayment sends it once when a payment succeeds; staff can send another copy later (again: true),
// which is worded as a copy, keeps the original payment date and receipt number, and changes nothing on the payment.
export async function sendReceipt(payment, { receipt, method, guestLink = null, DY, meta, again = false } = {}) {
  meta = meta || payment.meta || {}; receipt = receipt || payment.receipt_no || '';
  DY = DY || Number((String(payment.description || '').match(/^(20\d\d) Charity Dinner/) || [])[1]) || (await dinnerYear());
  if (again && !guestLink && meta.guest_token && (payment.purpose === 'tickets' || payment.purpose === 'table')) {
    try { const S = await import('./_sponsor.mjs'); guestLink = { url: S.ticketGuestsUrl(meta.guest_token), have: S.nameList(meta.guest_names).length, seats: Number(meta.qty || (payment.purpose === 'table' ? 10 : 1)) }; } catch (e) { console.error('receipt guests', e.message); }
  }
  const c = payment.contact_id ? (await db(`contacts?id=eq.${payment.contact_id}&select=email,first_name,last_name,city,state,org`))[0] : null;
  if (c?.email) {
    const org = await setting('org', { legal_name: 'We Are Called to Care, NFP', ein: '86-2900453' });
    const what = payment.description || 'Your gift';
    const goods = (payment.purpose === 'tickets' || payment.purpose === 'table')
      ? 'Dinner tickets include a meal; please ask us for the deductible amount for your records.'
      : 'No goods or services were provided in exchange for this gift.';
    const html = emailShell({
      preheader: again ? 'Another copy of your receipt.' : 'Your receipt is inside.',
      heading: `Thank you, ${esc(c.first_name || 'friend')}.`,
      bodyHtml: (again ? p('Here is another copy of your receipt, as requested.') : '') + p(meta.basket_id ? 'Thank you for giving an auction basket! Your gift fills the basket for the Charity Dinner auction, and every dollar raised goes to foster and adoptive families.'
               : payment.purpose === 'donation' ? 'Your gift goes straight to work for foster and adoptive families. We are so grateful you are in this with us.'
               : payment.purpose === 'sponsorship' ? `Thank you for sponsoring the ${DY} Charity Dinner &amp; Auction. Shari will be in touch about your signage and program listing.`
               : `You're all set for the ${DY} Charity Dinner &amp; Auction. We can't wait to see you.`)
        + (guestLink ? (guestLink.have >= guestLink.seats
            ? p(`We have ${guestLink.seats === 1 ? 'your name' : `all ${guestLink.seats} names`} for your ${guestLink.seats === 1 ? 'seat' : 'seats'}. Need to change one? <a href="${guestLink.url}" style="color:#1E5F82;">Update your guest list</a> anytime.`)
            : p(`<b>One more thing:</b> please tell us who is sitting in your ${guestLink.seats} seats${guestLink.have ? ` (we have ${guestLink.have} so far)` : ''}. Add the names you know now and come back to the same link anytime to finish. There's no rush.`) + btn(guestLink.have ? 'Finish Your Guest List' : 'Add Your Guest Names', guestLink.url)) : '')
        + box([['For', esc(what)], ['Amount', money(payment.amount)], ['Date', new Date(again && (payment.paid_at || payment.created_at) || Date.now()).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' })], ['Paid with', esc(method || payment.method || payment.provider)], ['Receipt #', esc(receipt)]])
        + `<p style="margin:0;font-size:12px;line-height:18px;color:${MUTED};">${esc(org.legal_name)} is a 501(c)(3) nonprofit, EIN ${esc(org.ein)}. ${goods} Please keep this receipt for your tax records.</p>`,
      reason: 'You are receiving this receipt because you made a payment to We Are Called to Care.',
    });
    await sendEmail({ to: c.email, subject: again ? 'Your receipt from We Are Called to Care (copy)' : 'Your receipt from We Are Called to Care', html, template: `receipt-${payment.purpose}`, contactId: payment.contact_id });
    if (!again) await db(`payments?id=eq.${payment.id}`, { method: 'PATCH', body: { receipt_sent_at: new Date().toISOString() } });
  }
  return c;
}
export async function finalizePayment(payment, { method } = {}) {
  if (!payment || payment.status === 'succeeded' && payment.receipt_sent_at) return;
  const meta = { ...(payment.meta || {}) }; let guestLink = null;
  const receipt = payment.receipt_no || (await rpc('next_receipt'));
  await db(`payments?id=eq.${payment.id}`, { method: 'PATCH', body: { status: 'succeeded', paid_at: new Date().toISOString(), receipt_no: receipt, ...(method ? { method } : {}) } });

  const DY = Number((String(payment.description || '').match(/^(20\d\d) Charity Dinner/) || [])[1]) || (await dinnerYear());
  if (payment.purpose === 'sponsorship' && payment.contact_id) {
    const lv = SPONSOR_LEVELS[meta.item] || {};
    const made = await db('sponsorships', { method: 'POST', prefer: 'return=representation', body: {
      contact_id: payment.contact_id, year: DY, sponsor_name: meta.display_name || meta.name || '', level: lv.level || meta.item || '',
      amount: payment.amount, status: 'Paid in Full', received: payment.amount, method: method || payment.method || payment.provider,
      source: 'Website', program_name: meta.display_name || '', notes: meta.guests ? `Guest names: ${meta.guests}` : '' } });
    // Levels with dinner seats: keep the names typed at checkout, or email the sponsor a link to send them.
    // (Best effort: a hiccup here must never get in the way of recording the payment.)
    try {
      const sp = Array.isArray(made) ? made[0] : null;
      if (sp && sp.id && lv.seats) {
        const S = await import('./_sponsor.mjs'); const typed = S.nameList(String(meta.guests || '').replace(/\s*[,;]\s*/g, '\n'));
        if (typed.length) await db(`sponsorships?id=eq.${sp.id}`, { method: 'PATCH', body: { guest_names: typed.slice(0, lv.seats).join('\n'), guests_at: new Date().toISOString() } });
        if (typed.length < lv.seats) await S.askGuests({ ...sp, guest_names: typed.join('\n') });
      }
    } catch (e) { console.error('sponsor guests', e.message); }
  }
  if ((payment.purpose === 'tickets' || payment.purpose === 'table') && payment.contact_id) {
    const seats = Number(meta.qty || (payment.purpose === 'table' ? 10 : 1));
    // Someone who buys twice has all their seats counted, not just the latest purchase.
    let all = seats, anyTable = payment.purpose === 'table';
    try { const T = await import('./_tickets.mjs'); const had = await T.ticketPayments(DY, `&contact_id=eq.${payment.contact_id}&status=eq.succeeded`);
      all = had.filter((x) => x.id !== payment.id).reduce((n, x) => n + T.paySeats(x), seats); anyTable = anyTable || had.some((x) => x.purpose === 'table'); } catch (e) { console.error('seat total', e.message); }
    await db('attendance?on_conflict=contact_id,year', { method: 'POST', prefer: 'resolution=merge-duplicates', body: {
      contact_id: payment.contact_id, year: DY, present: false, ticket_type: anyTable ? 'Table of 10' : 'Tickets', guests: all, source: 'Website' } });
    // Their private page for guest names: keep any names typed at checkout; one ticket is assumed to be the buyer.
    try {
      const S = await import('./_sponsor.mjs');
      // A check reservation already has its link and any names the buyer added while the check was in the mail: keep them.
      let names = (meta.guest_token ? S.nameList(meta.guest_names) : S.nameList(String(meta.guests || '').replace(/\s*[,;]\s*/g, '\n'))).slice(0, seats);
      if (!names.length && seats === 1 && meta.name) names = [String(meta.name).trim()];
      Object.assign(meta, { guest_token: meta.guest_token || globalThis.crypto.randomUUID(), guest_names: names.join('\n'), guests_asked_at: new Date().toISOString() });
      await db(`payments?id=eq.${payment.id}`, { method: 'PATCH', body: { meta } });
      guestLink = { url: S.ticketGuestsUrl(meta.guest_token), have: names.length, seats };
    } catch (e) { console.error('ticket guests', e.message); }
  }
  if (meta.basket_id) {   // a donor basket: mark it given on the Charity Dinner page
    await db(`baskets?id=eq.${meta.basket_id}`, { method: 'PATCH', body: { claimed_at: new Date().toISOString(), claimed_payment: payment.id,
      claimed_contact: payment.contact_id, claimed_name: meta.display_name || '', claim_kind: 'paid', held_until: null, updated_at: new Date().toISOString() } }).catch((e) => console.error('basket', e.message));
  }
  // Bought through a private link for seats that were being held: they are a purchase now, so the hold comes off the held list.
  if (meta.hold && !meta.check) { try { await (await import('./_tickets.mjs')).releaseHold(meta.hold); } catch (e) { console.error('release hold', e.message); } }
  const c = await sendReceipt(payment, { receipt, method, guestLink, DY, meta });
  // Donations and sponsorships: the people who get thank-you letters (Shari) don't also get the plain alert; everyone else still does.
  let skip = [];
  if (payment.purpose === 'donation' || payment.purpose === 'sponsorship') {
    const L = await import('./_letter.mjs');
    await L.donorLetterOnGift({ ...payment, status: 'succeeded', receipt_no: receipt, paid_at: new Date().toISOString() });
    skip = (await L.letterSettings().catch(() => ({ recipients: [] }))).recipients;
  }
  const who = [c?.first_name, c?.last_name].map((x) => String(x || '').trim()).filter(Boolean).join(' ');
  const where = [c?.city, c?.state].map((x) => String(x || '').trim()).filter(Boolean).join(', ');
  // A monthly gift that has come in before is not a new donation: say so, and when it began.
  let title = `New ${payment.purpose}`; const small = (t) => `<span style="font-size:13px;color:#6b7a8c">${t}</span>`;
  const lines = [esc(payment.description)];
  if (payment.purpose === 'donation' && payment.recurring) {
    let first = null;
    if (payment.contact_id) try { [first] = await db(`payments?contact_id=eq.${payment.contact_id}&purpose=eq.donation&recurring=eq.true&status=eq.succeeded&id=neq.${payment.id}&order=paid_at.asc&limit=1&select=paid_at,created_at`); } catch (e) { console.error('recurring lookup', e.message); }
    if (first) { title = 'Recurring donation'; lines.unshift(small(`Started ${new Date(first.paid_at || first.created_at).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'long', year: 'numeric' })}`)); }
    else { title = 'New monthly donation'; lines.unshift(small('First gift of a new monthly donation')); }
  }
  if (who) lines.push(`Name: ${esc(who)}`);
  if (String(c?.org || '').trim()) lines.push(`Organization: ${esc(String(c.org).trim())}`);
  if (c?.email) lines.push(`Email: <a href="mailto:${esc(c.email)}">${esc(c.email)}</a>`);
  if (where) lines.push(`Location: ${esc(where)}`);
  const also = ['tickets', 'table', 'sponsorship'].includes(payment.purpose) ? await dinnerAlso() : [];
  await alertStaff(`${title}: ${money(payment.amount)}`, lines, `${SITE_URL()}/admin/#payments`, { skip, also }).catch(() => {});
}

// A Support Night stays on the website until 5:30 PM Central on the night itself (or its start time, if it starts earlier). After that the next one shows.
export function supportNightOpen(startsAt, now = new Date()) {
  const s = new Date(startsAt); if (isNaN(s) || now >= s) return false;
  const f = (d, o) => d.toLocaleString('en-CA', { timeZone: 'America/Chicago', ...o });
  const day = (d) => f(d, { year: 'numeric', month: '2-digit', day: '2-digit' }), hm = (d) => f(d, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return day(now) < day(s) || hm(now) < '17:30';
}

