// End-to-end checks for the server functions with Supabase, Stripe, PayPal and Resend replaced by fakes.
// Run: node netlify/tests/functions.test.mjs
import crypto from 'node:crypto';
import assert from 'node:assert/strict';

// These checks describe the weeks before tickets open (early access running, public sale not yet), so the clock is
// set to December 8, 2026 and runs forward from there. Without this they would start failing once those dates pass.
{ const Real = Date, off = Real.parse('2026-12-08T18:00:00Z') - Real.now();
  globalThis.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + off); } static now() { return Real.now() + off; } }; }

Object.assign(process.env, {
  SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'svc', STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_PUBLISHABLE_KEY: 'pk_test_x',
  STRIPE_WEBHOOK_SECRET: 'whsec_test', PAYPAL_CLIENT_ID: 'pp', PAYPAL_SECRET: 'pps', RESEND_API_KEY: 're_x', SITE_URL: 'https://example.org',
});

// ---- tiny in-memory PostgREST ----
const T = { vote_admins: [{ email: 'phil@wearecalledtocare.com' }], vote_files: [], votes: [], vote_ballots: [], vote_secret: [], night_volunteers: [], night_areas: [{ name: 'Babies', sort: 1 }, { name: 'Toddlers', sort: 2 }], night_messages: [], baskets: [], donor_letters: [], contacts: [], submissions: [], payments: [], sponsorships: [], attendance: [], subscriptions: [], email_log: [], email_campaigns: [], email_sends: [], dinner_waitlist: [], basket_extras: [], events: [], settings: [{ key: 'tickets_on', value: false }, { key: 'staff_alert_email', value: ['staff@example.org', 'boss@example.org'] }, { key: 'org', value: { legal_name: 'We Are Called to Care, NFP', ein: '86-2900453' } }] };
let seq = 1001; const uid = () => crypto.randomUUID();
function match(row, params) {
  for (const [k, v] of params) {
    if (['select', 'limit', 'order', 'on_conflict'].includes(k)) continue;
    const [op, ...rest] = v.split('.'); const val = rest.join('.'); const cell = k.includes('->>') ? (row[k.split('->>')[0]] || {})[k.split('->>')[1]] : row[k];
    if (op === 'eq' && String(cell) !== val) return false;
    if (op === 'neq' && String(cell) === val) return false;
    if (op === 'ilike' && String(cell ?? '').toLowerCase() !== val.toLowerCase()) return false;
    if (op === 'gte' && !(String(cell) >= val)) return false;
    if (op === 'gt' && !(String(cell) > val)) return false;
    if (k === 'or') { if (!v.replace(/^\(|\)$/g, '').split(',').some((c) => { const [ck, ...cr] = c.split('.'); return match(row, [[ck, cr.join('.')]]); })) return false; continue; }
    if (op === 'is' && !(val === 'null' ? cell == null : String(cell) === val)) return false;
    if (op === 'not' && val === 'is.null' && cell == null) return false;
    if (op === 'cs' && !val.replace(/^\{|\}$/g, '').split(',').map((x) => x.replace(/^"|"$/g, '')).every((x) => (cell || []).includes(x))) return false;
    if (op === 'lt' && !(cell != null && String(cell) < val)) return false;
    if (op === 'lte' && !(cell != null && String(cell) <= val)) return false;
    if (op === 'in' && !val.replace(/^\(|\)$/g, '').split(',').includes(String(cell))) return false;
  }
  return true;
}
function rest(url, init) {
  const u = new URL(url); const path = u.pathname.replace('/rest/v1/', ''); const params = [...u.searchParams];
  const body = init.body ? JSON.parse(init.body) : null; const m = init.method || 'GET';
  if (path === 'rpc/next_receipt') return `C2C-2027-0${seq++}`;
  if (path === 'rpc/level_for') return init.headers.authorization === 'Bearer staff-jwt' ? 3 : init.headers.authorization === 'Bearer viewer-jwt' ? 1 : 0;
  if (path === 'rpc/is_vote_admin') return init.headers.authorization === 'Bearer phil-jwt';
  if (path === 'rpc/cast_vote') { const b = T.vote_ballots.find((x) => x.token === body.p_token); if (!b || !['yes', 'no'].includes(body.p_choice)) return 'missing'; const v = T.votes.find((x) => x.id === b.vote_id); if (b.voted_at) return 'already'; if (v.status !== 'open') return 'closed'; b.voted_at = new Date().toISOString(); if (v.secret) T.vote_secret.push({ vote_id: v.id, choice: body.p_choice }); else b.choice = body.p_choice; return 'ok'; }
  if (path === 'rpc/me') return { name: 'Mattie Patrick', email: 'mattie@x.com' };
  if (path === 'rpc/email_start') { const c = T.email_campaigns.find((x) => x.id === body.p_campaign); if (c.status !== 'draft') return c.total;
    const aud = T.contacts.filter((p) => p.email && p.email_ok !== false && !p.do_not_email && (c.audience.mode === 'all' || (p.tags || []).some((t) => c.audience.tags.includes(t))));
    aud.forEach((p) => T.email_sends.push({ campaign_id: c.id, contact_id: p.id, email: p.email, status: 'queued' })); c.total = aud.length; if (aud.length) c.status = 'sending'; return aud.length; }
  if (path === 'rpc/email_claim') { const q = T.email_sends.filter((x) => x.campaign_id === body.p_campaign && x.status === 'queued').slice(0, body.p_n); q.forEach((x) => { x.status = 'sending'; });
    return q.map((x) => { const p = T.contacts.find((y) => y.id === x.contact_id); return { contact_id: x.contact_id, email: x.email, first_name: p.first_name, unsub_token: p.unsub_token }; }); }
  if (path === 'rpc/email_tally') { const mine = T.email_sends.filter((x) => x.campaign_id === body.p_campaign); const c = T.email_campaigns.find((x) => x.id === body.p_campaign);
    const t = { sent: mine.filter((x) => x.status === 'sent').length, failed: mine.filter((x) => x.status === 'failed').length, left: mine.filter((x) => ['queued', 'sending'].includes(x.status)).length };
    Object.assign(c, { sent: t.sent, failed: t.failed }); if (c.status === 'sending' && !t.left) c.status = 'sent'; return t; }
  const tbl = T[path]; if (!tbl) throw new Error('no table ' + path);
  if (m === 'GET') { let rows = tbl.filter((r) => match(r, params)); const ord = u.searchParams.get('order'); if (ord && path === 'events') { const [col, dir] = ord.split('.'); rows = [...rows].sort((x, y) => String(x[col]).localeCompare(String(y[col])) * (dir === 'desc' ? -1 : 1)); } const lim = u.searchParams.get('limit'); if (lim) rows = rows.slice(0, +lim); return rows; }
  if (m === 'POST') {
    const rows = [].concat(body).map((r) => ({ id: uid(), status: r.status, created_at: new Date().toISOString(), ...(path === 'sponsorships' ? { guest_token: '99999999-9999-4999-8999-99999999999' + (seq % 10), guest_names: '' } : {}), ...r }));
    const oc = u.searchParams.get('on_conflict');
    for (const r of rows) {
      if (oc) { const keys = oc.split(','); const ex = tbl.find((x) => keys.every((k) => x[k] === r[k])); if (ex) { Object.assign(ex, r, { id: ex.id }); continue; } }
      if (path === 'contacts' && r.email && tbl.some((x) => x.email === r.email)) throw new Error('duplicate email');
      tbl.push(r);
    }
    return init.headers.prefer?.includes('representation') ? rows : null;
  }
  if (m === 'DELETE') { const hit = tbl.filter((r) => match(r, params)); hit.forEach((r) => tbl.splice(tbl.indexOf(r), 1)); return null; }
  if (m === 'PATCH') { const hit = tbl.filter((r) => match(r, params)); hit.forEach((r) => Object.assign(r, body)); return init.headers.prefer?.includes('representation') ? hit : null; }
}
const signed = []; const texts = []; const sent = []; const stripeCalls = []; const stored = []; const batches = []; let resendMode = '';
globalThis.fetch = async (url, init = {}) => {
  url = String(url); const ok = (o, s = 200) => new Response(o == null ? '' : JSON.stringify(o), { status: s });
  if (url.startsWith('https://db.test/rest/v1/')) { try { return ok(rest(url, init)); } catch (e) { return ok({ message: e.message }, 409); } }
  if (url.startsWith('https://db.test/storage/v1/object/camp-photos/')) { stored.push(url); return ok({ Key: url }); }
  if (url === 'https://api.resend.com/emails/batch') { const list = JSON.parse(init.body); batches.push(list);
    if (resendMode === 'quota') return ok({ name: 'daily_quota_exceeded', message: 'You have reached your daily email sending quota' }, 429);
    if (list.some((e) => e.to[0] === 'reject@x.com')) return ok({ name: 'validation_error', message: 'Invalid `to` field' }, 422);
    list.forEach((e) => sent.push(e)); return ok({ data: list.map((_, i) => ({ id: `b${batches.length}_${i}` })) }); }
  if (url === 'https://api.resend.com/emails') { if (globalThis.__resendFail) return ok(globalThis.__resendFail.body, globalThis.__resendFail.status); const b = JSON.parse(init.body); sent.push(b); return ok({ id: 'em_' + sent.length }); }
  if (url.includes('/storage/v1/object/sign/board-files/')) { signed.push(url.split('/board-files/')[1]); return url.includes('missing') ? ok({ error: 'not found' }, 400) : ok({ signedURL: '/object/sign/board-files/' + url.split('/board-files/')[1] + '?token=PASS' }); }
  if (url.startsWith('https://api.twilio.com/')) { const q = new URLSearchParams(init.body); texts.push({ to: q.get('To'), body: q.get('Body'), from: q.get('From'), auth: init.headers.authorization }); return ok({ sid: 'SM1' }, q.get('To') === '+16305550000' ? 400 : 201); }
  if (url.startsWith('https://api.stripe.com/v1/')) {
    const p = url.replace('https://api.stripe.com/v1/', ''); stripeCalls.push([init.method, p, init.body]);
    const q = new URLSearchParams(init.body || '');
    if (p === 'payment_intents' && init.method === 'POST') return ok({ id: 'pi_' + stripeCalls.length, client_secret: 'cs_x', amount: +q.get('amount') });
    if (p.startsWith('customers?')) return ok({ data: [] });
    if (p === 'customers') return ok({ id: 'cus_1' });
    if (p.startsWith('products/search')) return ok({ data: [] });
    if (p === 'products') return ok({ id: 'prod_1' });
    if (p === 'subscriptions') return ok({ id: 'sub_1', latest_invoice: { payment_intent: { id: 'pi_sub1', client_secret: 'cs_sub' } } });
    if (p.startsWith('payment_intents/')) return ok({ id: p.split('/')[1], latest_charge: 'ch_1' });
    if (p === 'invoices/in_2') return ok({ id: 'in_2', billing_reason: 'subscription_cycle', payment_intent: 'pi_month2', subscription: 'sub_1', amount_paid: 5000 });
    if (p.startsWith('charges/')) return ok({ payment_method_details: { type: 'card', card: { brand: 'visa', last4: '4242', wallet: { type: 'apple_pay' } } } });
  }
  if (url.includes('paypal.com/v1/oauth2/token')) return ok({ access_token: 't' });
  if (url.includes('paypal.com/v2/checkout/orders') && url.endsWith('/capture')) return ok({ status: 'COMPLETED', purchase_units: [{ payments: { captures: [{ amount: { value: globalThis.__ppAmt || '1500.00' } }] } }] });
  if (url.includes('paypal.com/v2/checkout/orders')) return ok({ id: 'ORDER1' });
  throw new Error('unexpected fetch ' + url);
};

const post = (fn, body) => fn(new Request('https://x/', { method: 'POST', body: JSON.stringify(body) }));
const submit = (await import('../functions/submit.mjs')).default;
const checkout = (await import('../functions/checkout.mjs')).default;
const webhook = (await import('../functions/stripe-webhook.mjs')).default;
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log('  ✓', m); };

console.log('forms');
let r = await (await post(submit, { form: 'placement', data: { first_name: 'Ann', last_name: 'Lee', email: 'Ann@Example.com', phone: '6305551234', placement_date: '2026-11-04', city: 'Plano', street: '12 Oak St', zip: '60545', county: 'Kendall', placement_type: 'Kinship', agency: 'DCFS', handoff: 'Please deliver', needs: ['Pajamas', 'Car seat'], info: 'Allergic to <latex>', children: [{ first: 'Mia', age: '4', gender: 'Girl', race: 'White', clothes: '4T', shoes: '9', diaper: '' }] } })).json();
ok(sent.some((e) => e.to[0] === "jen@wearecalledtocare.com" && /New placement form/.test(e.subject)) && sent.some((e) => e.to[0] === "staff@example.org" && /New placement form/.test(e.subject)), "care package alert also goes to Jen");
{ const a = sent.find((e) => e.to[0] === 'jen@wearecalledtocare.com' && /New placement form/.test(e.subject)).html;
  ok(['Wednesday, November 4, 2026 (Kinship)', '12 Oak St, Plano 60545 (Kendall County)', 'Care package: Please deliver', 'Child 1: Mia · age 4, Girl, White · Clothing 4T · Shoes 9', 'Needs: Pajamas, Car seat', 'Agency: DCFS', 'Notes: Allergic to &lt;latex&gt;', 'Ann@Example.com'].every((x) => a.includes(x)) && !a.includes('Diapers'), 'the new placement alert carries every detail from the form'); }
ok(r.ok, 'placement saved');
ok(T.contacts[0].email === 'ann@example.com' && T.contacts[0].tags.includes('Foster/Kinship Family') && T.contacts[0].phone === '(630) 555-1234', 'contact created, tagged, phone formatted');
ok(sent.some((e) => e.to[0] === 'ann@example.com' && /care package/i.test(e.subject)) && sent.some((e) => e.to[0] === 'staff@example.org') && sent.some((e) => e.to[0] === 'boss@example.org'), 'family confirmation + staff alert emailed to every staff address');
r = await (await post(submit, { form: 'volunteer', data: { first_name: 'Ann', last_name: 'Lee', email: 'ann@example.com', interests: ['Care Closet'] } })).json();
ok(T.contacts.length === 1 && T.contacts[0].tags.includes('Volunteer: Care Closet') && T.contacts[0].tags.includes('Foster/Kinship Family'), 'same person reused; tags added, none lost');
r = await post(submit, { form: 'volunteer', data: { first_name: 'X', last_name: 'Y', email: 'bad' } }); ok(r.status === 400, 'bad email rejected');
r = await post(submit, { form: 'message', data: { name: 'Bot', email: 'b@x.com', message: 'hi' }, website: 'spam' }); ok((await r.json()).ok && !T.submissions.some((s) => s.data.name === 'Bot'), 'honeypot bot silently ignored');
r = await post(submit, { form: 'evil', data: {} }); ok(r.status === 400, 'unknown form rejected');

console.log('checkout');
r = await (await post(checkout, { kind: 'sponsorship', item: 'sapphire', provider: 'stripe', contact: { first: 'Bo', last: 'Ng', email: 'bo@x.com', street: '1 Main St', city: 'Plano', state: 'IL', zip: '60545' }, display_name: 'Ng Family', amount: 1 })).json();
const pi = stripeCalls.find((c) => c[1] === 'payment_intents');
ok(r.ok && r.clientSecret && new URLSearchParams(pi[2]).get('amount') === '150000', 'sponsorship price set by server ($1,500), not by browser');
r = await post(checkout, { kind: 'tickets', qty: 2, provider: 'stripe', contact: { first: 'Bo', last: 'Ng', email: 'bo@x.com', street: '1 Main St', city: 'Plano', state: 'IL', zip: '60545' } }); ok(r.status === 400, 'tickets blocked while sales are off');
r = await post(checkout, { kind: 'donation', amount: 2, provider: 'stripe', contact: { first: 'Bo', last: 'Ng', email: 'bo@x.com', street: '1 Main St', city: 'Plano', state: 'IL', zip: '60545' } }); ok(r.status === 400, 'gift under $5 rejected');

r = await post(checkout, { kind: 'donation', amount: 25, provider: 'stripe', contact: { first: 'No', last: 'Addr', email: 'na@x.com' } }); ok(r.status === 400, 'checkout requires a mailing address');
const sp = await (await post(checkout, { kind: 'donation', amount: 25, provider: 'stripe', contact: { first: 'Al', last: 'Ma', email: 'al@x.com', street: '9 Oak Ln', city: 'Yorkville', state: 'il', zip: '60560' } })).json();
ok(sp.ok && T.contacts.find((c) => c.email === 'al@x.com').street === '9 Oak Ln' && T.contacts.find((c) => c.email === 'al@x.com').state === 'IL', 'donor mailing address saved for thank-you notes');

console.log('stripe webhook');
const pay = T.payments.find((p) => p.purpose === 'sponsorship');
const evt = JSON.stringify({ type: 'payment_intent.succeeded', data: { object: { id: pay.provider_id, metadata: { c2c_payment_id: pay.id } } } });
const sig = (b, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${crypto.createHmac('sha256', 'whsec_test').update(`${t}.${b}`).digest('hex')}`;
r = await webhook(new Request('https://x/', { method: 'POST', body: evt, headers: { 'stripe-signature': 't=1,v1=00' } })); ok(r.status === 400, 'forged webhook refused');
r = await webhook(new Request('https://x/', { method: 'POST', body: evt, headers: { 'stripe-signature': sig(evt) } }));
ok(r.status === 200 && pay.status === 'succeeded' && pay.receipt_no?.startsWith('C2C-') && pay.method.includes('Apple Pay'), 'payment marked paid with receipt # and method');
ok(T.sponsorships.length === 1 && T.sponsorships[0].level === 'Sapphire' && T.sponsorships[0].year === 2027 && T.sponsorships[0].source === 'Website', 'sponsorship added to sponsor list');
ok(sent.some((e) => e.to[0] === 'bo@x.com' && /receipt/i.test(e.subject) && e.html.includes('86-2900453')), 'receipt emailed with EIN');
{ T.settings.find((x) => x.key === 'staff_alert_email').value.push('shari@wearecalledtocare.com');
  const dp = T.payments.find((p) => p.purpose === 'donation' && !p.recurring); const de = JSON.stringify({ type: 'payment_intent.succeeded', data: { object: { id: dp.provider_id, metadata: { c2c_payment_id: dp.id } } } });
  await webhook(new Request('https://x/', { method: 'POST', body: de, headers: { 'stripe-signature': sig(de) } }));
  const L = sent.find((e) => e.to[0] === 'shari@wearecalledtocare.com' && /^New donation: Al Ma, \$25/.test(e.subject));
  ok(L && L.attachments?.[0]?.filename.endsWith('.pdf') && Buffer.from(L.attachments[0].content, 'base64').subarray(0, 5).toString() === '%PDF-', 'thank-you letter PDF emailed to Shari');
  ok(!sent.some((e) => e.to[0] === 'shari@wearecalledtocare.com' && /^\[Website\] New donation/.test(e.subject)) && sent.some((e) => e.to[0] === 'staff@example.org' && /^\[Website\] New donation/.test(e.subject)), 'letter recipients skip the plain donation alert; other staff still get it');
  ok(L.html.includes('9 Oak Ln') && T.donor_letters.filter((l) => l.kind === 'one-time').length === 1, 'letter email shows the mailing address; letter logged');
  // The Sapphire sponsorship paid above sends Shari a letter of its own.
  ok(sent.some((e) => e.to[0] === 'wendy@wearecalledtocare.com' && /New sponsorship/.test(e.subject)), 'a new sponsorship alert also goes to the dinner contact');
  const S = sent.find((e) => e.to[0] === 'shari@wearecalledtocare.com' && /^New sponsorship: Bo Ng, \$1,500/.test(e.subject)); const sl = T.donor_letters.find((l) => l.kind === 'sponsorship');
  ok(S && S.attachments?.[0]?.filename === 'Thank-you letter - Bo Ng.pdf' && Buffer.from(S.attachments[0].content, 'base64').subarray(0, 5).toString() === '%PDF-' && sl && sl.payment_id === pay.id, 'a paid sponsorship emails Shari a thank-you letter PDF');
  ok(S.html.includes('2027 Sapphire Sponsor') && S.html.includes('Ng Family') && S.html.includes('1 Main St') && S.html.includes('New sponsorship from Bo Ng'), 'the sponsorship email shows the level, the name for the program and the mailing address');
  const { buildLetterPdf } = await import('../functions/_letter.mjs'); const zlib = await import('node:zlib');
  const words = (buf) => { const raw = buf.toString('latin1'); let out = raw; for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)endstream/g)) { try { out += zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1'); } catch {} } return out.replace(/\)\s*-?\d*\.?\d*\s*\(/g, '').replace(/\s+/g, ' '); };
  const text = words(buildLetterPdf({ contact: { first_name: 'Bo', last_name: 'Ng' }, amount: 1000, kind: 'sponsorship', sponsor: { level: 'Appetizer Table Sponsor', year: '2027', dinner_date: 'Saturday, March 13, 2027' } }));
  ok(/joining us as an Appetizer Table Sponsor/.test(text) && /sponsorship of \$1,000/.test(text) && /celebrating with you on Saturday, March 13, 2027/.test(text) && !/generous gift of/.test(text), 'the sponsorship letter thanks them for the sponsorship by level, not as a donation');
  const letter = (await import('../functions/letter.mjs')).default; const lp = (body) => letter(new Request('https://x/', { method: 'POST', headers: { authorization: 'Bearer staff-jwt' }, body: JSON.stringify(body) }));
  const n0 = sent.length; r = await (await lp({ action: 'email', payment_id: pay.id })).json(); ok(r.ok && /^Letter again: Bo Ng/.test(sent[n0].subject) && T.donor_letters.filter((l) => l.payment_id === pay.id).length === 1, 'staff can email a sponsorship letter again');
  T.donor_letters.splice(T.donor_letters.indexOf(sl), 1); const n1 = sent.length; r = await (await lp({ action: 'email', payment_id: pay.id })).json();
  ok(r.ok && /^New sponsorship: Bo Ng/.test(sent[n1].subject) && T.donor_letters.some((l) => l.payment_id === pay.id && l.kind === 'sponsorship'), 'a sponsorship paid before this was built can have its letter sent now');
  r = await lp({ action: 'pdf', payment_id: pay.id }); ok(r.status === 200 && r.headers.get('content-type') === 'application/pdf', 'and printed from the admin'); }
{ // What a sponsorship includes, guest names, and a sponsorship staff enter by hand (a check)
  const words = (buf) => { const raw = buf.toString('latin1'); let out = raw; for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)endstream/g)) { try { out += zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1'); } catch {} } return out.replace(/\)\s*-?\d*\.?\d*\s*\(/g, '').replace(/\s+/g, ' '); };
  const { buildLetterPdf, sponsorDetails } = await import('../functions/_letter.mjs');
  const d = await sponsorDetails({ description: '2027 Charity Dinner: Platinum Sponsor', meta: {} });
  ok(d.seats === 4 && d.perks.includes('Premier table seating for 4 guests') && d.perks.includes('Half-page color ad in the program book'), 'a Platinum sponsorship knows its 4 seats and what it includes');
  const text = words(buildLetterPdf({ contact: { first_name: 'Bo', last_name: 'Ng' }, amount: 5000, kind: 'sponsorship', sponsor: d }));
  ok(/As a Platinum Sponsor, your sponsorship includes/.test(text) && /Premier table seating for 4 guests/.test(text) && /Half-page color ad/.test(text), 'the sponsorship letter lists what the level includes');
  ok((await sponsorDetails({ description: '2027 Charity Dinner: Legacy Sponsor', meta: {} })).seats === 10 && (await sponsorDetails({ description: '2027 Charity Dinner: Diamond Sponsor', meta: {} })).seats === 2 && !(await sponsorDetails({ description: '2027 Charity Dinner: Ruby Sponsor', meta: {} })).seats, 'Legacy seats 10, Diamond 2, Ruby none');
  // The Sapphire sponsorship paid above has no seats, so nobody was asked for names.
  ok(!sent.some((e) => /guests/i.test(e.subject)), 'a level without seats is not asked for guest names');
  // Staff add a $15,000 Legacy sponsor paid by check, then start everything from the admin.
  T.contacts.push({ id: 'c-leg', email: 'pat@bigco.com', first_name: 'Pat', last_name: 'Lee', org: 'Big Co', street: '9 Oak St', city: 'Yorkville', state: 'IL', zip: '60560', tags: [] });
  const leg = { id: '11111111-1111-4111-8111-111111111111', contact_id: 'c-leg', year: 2027, sponsor_name: 'Big Co', level: 'Legacy', amount: 15000, status: 'Committed', method: 'Check', source: 'Added by staff', guest_token: '22222222-2222-4222-8222-222222222222', guest_names: '' };
  T.sponsorships.push(leg);
  const sponsor = (await import('../functions/sponsor.mjs')).default; const sp = (body, auth = 'Bearer staff-jwt') => sponsor(new Request('https://x/', { method: 'POST', headers: { authorization: auth }, body: JSON.stringify(body) }));
  ok((await sp({ action: 'kickoff', sponsorship_id: leg.id }, 'Bearer nobody')).status === 403, 'only staff can start the sponsor follow-up');
  const n0 = sent.length; r = await (await sp({ action: 'kickoff', sponsorship_id: leg.id })).json();
  const L = sent.slice(n0).find((e) => /^New sponsorship: Pat Lee, \$15,000/.test(e.subject)); const G = sent.slice(n0).find((e) => e.to[0] === 'pat@bigco.com');
  ok(r.ok && r.letter.sent && L && L.attachments?.[0] && L.html.includes('2027 Legacy Sponsor') && L.html.includes('9 Oak St'), 'a sponsorship entered by hand emails Shari the letter');
  ok(/As a Legacy Sponsor, your sponsorship includes/.test(words(Buffer.from(L.attachments[0].content, 'base64'))) && /Two complimentary Golden Tickets/.test(words(Buffer.from(L.attachments[0].content, 'base64'))), 'and that letter lists the Legacy benefits');
  ok(r.guests.sent && r.guests.seats === 10 && G && /who is coming/.test(G.subject) && G.html.includes('names of your 10 guests') && G.html.includes('/sponsor-guests?t=22222222-2222-4222-8222-222222222222') && leg.guests_asked_at, 'and emails the sponsor a private link asking for 10 guest names');
  // The sponsor's own page
  const gp = (await import('../functions/sponsor-guests.mjs')).default; const gurl = 'https://x/sponsor-guests?t=' + leg.guest_token;
  ok((await gp(new Request('https://x/sponsor-guests?t=nope'))).status === 404 && (await gp(new Request('https://x/sponsor-guests?t=33333333-3333-4333-8333-333333333333'))).status === 404, 'a wrong guest link shows nothing');
  let h = await (await gp(new Request(gurl))).text(); ok((h.match(/name="guest"/g) || []).length === 10 && h.includes('Big Co') && h.includes('a premier table for 10 guests'), 'the guest page shows one box per seat');
  const n1 = sent.length; h = await (await gp(new Request(gurl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams([['guest', 'Pat Lee'], ['guest', ' Sam  <b>Lee</b> '], ['guest', '']]).toString() }))).text();
  ok(leg.guest_names === 'Pat Lee\nSam <b>Lee</b>' && leg.guests_at && h.includes('8 more seats') && h.includes('value="Pat Lee"') && h.includes('&lt;b&gt;Lee') && !h.includes('<b>Lee</b>'), 'names are saved, shown again safely, and the rest can be added later');
  ok(sent.slice(n1).some((e) => /Guest names from Big Co: 2 of 10/.test(e.subject)), 'staff hear when a sponsor sends names');
  const n2 = sent.length; r = await (await sp({ action: 'ask-guests', sponsorship_id: leg.id })).json(); ok(r.guests.sent && /^Reminder/.test(sent[n2].subject) && sent[n2].html.includes('we have 2 so far'), 'staff can send a reminder that says how many names are in');
  // No seats, no email on file, SQL not run yet
  const ruby = { id: '44444444-4444-4444-8444-444444444444', contact_id: 'c-leg', year: 2027, sponsor_name: 'Big Co', level: 'Ruby', amount: 750, guest_token: '55555555-5555-4555-8555-555555555555' }; T.sponsorships.push(ruby);
  r = await (await sp({ action: 'kickoff', sponsorship_id: ruby.id, letter: false })).json(); ok(r.ok && !r.letter && r.guests.sent === false && /does not come with dinner seats/.test(r.guests.reason), 'a level with no seats explains why nobody was asked');
  delete leg.guest_token; r = await (await sp({ action: 'ask-guests', sponsorship_id: leg.id })).json(); ok(r.guests.sent === false && /sponsor-guests\.sql/.test(r.guests.reason), 'before the SQL is run, staff are told to run it');
  T.sponsorships.splice(T.sponsorships.indexOf(leg), 1); T.sponsorships.splice(T.sponsorships.indexOf(ruby), 1);
}
{ const { supportNightOpen: open } = await import('../functions/_lib.mjs'); const ev = '2027-01-08T00:30:00Z';   // Thursday Jan 7, 6:30 PM Central
  ok(open(ev, new Date('2027-01-05T18:00:00Z')) && open(ev, new Date('2027-01-07T23:29:00Z')), 'a Support Night stays on the site until 5:29 PM on the night');
  ok(!open(ev, new Date('2027-01-07T23:30:00Z')) && !open(ev, new Date('2027-01-08T03:00:00Z')), 'at 5:30 PM on the night the site moves on to the next one');
  ok(open('2027-07-02T00:30:00Z', new Date('2027-07-01T22:29:00Z')) && !open('2027-07-02T00:30:00Z', new Date('2027-07-01T22:30:00Z')), 'the 5:30 PM switch holds in summer time too');
  ok(open('2027-01-09T16:00:00Z', new Date('2027-01-09T15:59:00Z')) && !open('2027-01-09T16:00:00Z', new Date('2027-01-09T16:00:00Z')), 'a morning Support Night stays up until it starts');
  const soon = new Date(Date.now() + 40 * 864e5).toISOString(), later = new Date(Date.now() + 70 * 864e5).toISOString(); const e0 = T.events.length;
  T.events.push({ id: 'evL', kind: 'support_night', starts_at: later, registration_open: true }, { id: 'evS', kind: 'support_night', starts_at: soon, registration_open: true }, { id: 'evOff', kind: 'support_night', starts_at: soon, registration_open: false });
  const cf = await (await (await import('../functions/config.mjs')).default(new Request('https://x/.netlify/functions/config'))).json(); const ids = cf.supportNights.map((e) => e.id);
  ok(ids.indexOf('evS') >= 0 && ids.indexOf('evS') < ids.indexOf('evL') && !ids.includes('evOff') && cf.supportNights.every((e) => new Date(e.starts_at) > new Date()), 'the website lists upcoming Support Nights soonest first, and never one that has started or is switched off');
  T.events.splice(e0); }
console.log('dinner tickets: seats, early access, guest names');
{ const dt = (await import('../functions/dinner-tickets.mjs')).default; const config = (await import('../functions/config.mjs')).default; const guests = (await import('../functions/sponsor-guests.mjs')).default;
  const { run: remind } = await import('../functions/dinner-guest-reminders.mjs');
  const st = async (body, auth = 'Bearer staff-jwt') => { const x = await dt(new Request('https://x/', { method: 'POST', headers: { authorization: auth }, body: JSON.stringify(body) })); return { status: x.status, ...(await x.json()) }; };
  const who = (n) => ({ first: n, last: 'Buyer', email: `${n.toLowerCase()}@tix.com`, street: '1 Main St', city: 'Plano', state: 'IL', zip: '60545' });
  const buy = async (n, kind, qty, early, extra = {}) => { const x = await post(checkout, { kind, item: kind === 'table' ? 'table' : 'ticket', qty, provider: 'stripe', early, contact: who(n), ...extra }); return { status: x.status, ...(await x.json()) }; };
  const paid = async (o) => { const pay = T.payments.find((x) => x.id === o.paymentId); const e = JSON.stringify({ type: 'payment_intent.succeeded', data: { object: { id: pay.provider_id, metadata: { c2c_payment_id: pay.id } } } });
    await webhook(new Request('https://x/', { method: 'POST', body: e, headers: { 'stripe-signature': sig(e) } })); return pay; };
  const p0 = T.payments.length, c0 = T.contacts.length, a0 = T.attendance.length;
  ok((await st({ action: 'summary' }, '')).status === 403, 'the seat count needs a staff sign-in');
  let v = await st({ action: 'summary' }, 'Bearer viewer-jwt'); ok(v.ok && v.seats.total === 320 && !v.earlyUrl && v.open === false, 'the room starts at 320 seats; view-only staff see the count but not the early-access link');
  ok((await st({ action: 'save-seats', total: 30, held_tables: 1, held_seats: 2 }, 'Bearer viewer-jwt')).status === 403 && (await st({ action: 'save-seats', total: 30.5, held_tables: 1, held_seats: 2 })).status === 400, 'only editors change the seats, and only to whole numbers');
  const base = v.seats.sponsors + v.seats.sold;
  v = await st({ action: 'save-seats', total: 30 + base, held_tables: 1, held_seats: 2 }); ok(v.seats.held === 12 && v.seats.left === 18 && v.seats.tablesLeft === 1 && /\?early=[0-9a-f]{20}#charity-dinner$/.test(v.earlyUrl), 'held tables and seats come out of what is left to sell');
  const leg = { id: uid(), contact_id: uid(), year: 2027, sponsor_name: 'Big Co', level: 'Legacy', status: 'Committed', amount: 15000 }; const asked = { id: uid(), contact_id: uid(), year: 2027, sponsor_name: 'Maybe Co', level: 'Gold', status: 'Asked', amount: 10000 }; T.sponsorships.push(leg, asked);
  v = await st({ action: 'summary' }); ok(v.seats.sponsors === base - v.seats.sold + 10 && v.seats.left === 8, "a committed sponsor's 10 seats come out of the room; a sponsor who was only asked does not count");
  const key = new URL(v.earlyUrl).searchParams.get('early');
  let cfg = await (await config(new Request('https://x/.netlify/functions/config'))).json(); ok(cfg.ticketsOn === false && cfg.early === false && cfg.seatsLeft === null, 'the public page keeps tickets closed without the link');
  cfg = await (await config(new Request('https://x/.netlify/functions/config?early=wrong'))).json(); ok(cfg.early === false, 'a wrong early-access code opens nothing');
  cfg = await (await config(new Request('https://x/.netlify/functions/config?early=' + key))).json(); ok(cfg.early === true && cfg.seatsLeft === 8 && cfg.earlyMax === 10, 'the early-access link opens tickets and shows the seats left');
  let o = await buy('Ann', 'tickets', 2); ok(o.status === 400 && /December 15/.test(o.error), 'without the link, tickets stay closed until Dec 15');
  o = await buy('Ann', 'tickets', 2, 'wrong'); ok(o.status === 400, 'a wrong code cannot buy');
  o = await buy('Ann', 'tickets', 11, key); ok(o.status === 400 && /up to 10 seats, which is one table/.test(o.error), 'early access stops at 10 seats, one table');
  o = await buy('Ann', 'table', 1, key); ok(o.status === 400 && /not enough seats left for a full table\. 8 seats are left/.test(o.error), 'a table cannot be sold when fewer than 10 seats are left');
  o = await buy('Ann', 'tickets', 9, key); ok(o.status === 400 && /Only 8 seats are left/.test(o.error), 'nobody can buy more seats than are left');
  o = await buy('Ann', 'tickets', 3, key, { guests: 'Ann Buyer' }); ok(o.ok && o.clientSecret, 'three seats can be bought through the link');
  v = await st({ action: 'summary' }); ok(v.seats.pending === 3 && v.seats.left === 5, 'seats are kept for a buyer while they are on the payment screen');
  const n0 = sent.length; const annPay = await paid(o); v = await st({ action: 'summary' });
  ok(annPay.status === 'succeeded' && v.seats.sold === 3 && v.seats.pending === 0 && v.seats.left === 5, 'once paid, the seats count as sold');
  const rc = sent.slice(n0).find((e) => e.to[0] === 'ann@tix.com' && /receipt/i.test(e.subject));
  ok(/^[0-9a-f-]{36}$/.test(annPay.meta.guest_token) && annPay.meta.guest_names === 'Ann Buyer' && annPay.meta.early === true && rc && rc.html.includes(`/dinner-guests?t=${annPay.meta.guest_token}`) && /we have 1 so far/.test(rc.html) && /Finish Your Guest List/.test(rc.html), 'the receipt carries a private link for guest names and keeps the name typed at checkout');
  ok(T.attendance.find((x) => x.contact_id === annPay.contact_id).guests === 3, 'the buyer shows up in the guest list with 3 seats');
  await st({ action: 'save-seats', total: 200 + base, held_tables: 1, held_seats: 2 });
  o = await buy('Ann', 'tickets', 8, key); ok(o.status === 400 && /already have 3 seats.*add 7 more/.test(o.error), 'a second early purchase cannot take the buyer past 10 seats');
  o = await buy('Ann', 'table', 1, key); ok(o.status === 400 && /already have 3 seats/.test(o.error), 'seats plus a table is more than early access allows');
  o = await buy('Ann', 'tickets', 2, key); ok(o.ok, 'the same buyer can add seats up to the limit'); const ann2 = await paid(o);
  ok(T.attendance.find((x) => x.contact_id === annPay.contact_id).guests === 5, 'a second purchase adds to their seats instead of replacing them');
  o = await buy('Cal', 'table', 1, key); ok(o.ok, 'a table can be reserved through the link'); const calPay = await paid(o);
  o = await buy('Cal', 'table', 1, key); ok(o.status === 400 && /already have a table/.test(o.error), 'one table for each early-access buyer');
  o = await buy('Cal', 'tickets', 1, key); ok(o.status === 400 && /already have a table/.test(o.error), 'and no extra seats on top of the table');
  const m0 = sent.length; o = await buy('Dee', 'tickets', 1, key); const deePay = await paid(o); const rd = sent.slice(m0).find((e) => e.to[0] === 'dee@tix.com');
  ok(deePay.meta.guest_names === 'Dee Buyer' && /We have your name/.test(rd.html) && !/Add Your Guest Names/.test(rd.html), 'one ticket is assumed to be for the buyer, with a link to change the name');
  // the guest-names page
  const gurl = 'https://x/dinner-guests?t=' + calPay.meta.guest_token; let pg = await guests(new Request(gurl)); let html = await pg.text();
  ok(pg.status === 200 && (html.match(/name="guest"/g) || []).length === 10 && html.includes('a table for 10 guests') && html.includes('action="/dinner-guests?t='), 'a table buyer gets a page with 10 name boxes');
  ok((await guests(new Request('https://x/dinner-guests?t=' + uid()))).status === 404, 'a wrong guest link shows nothing');
  const s0 = sent.length; pg = await guests(new Request(gurl, { method: 'POST', body: new URLSearchParams([['guest', 'Cal Buyer'], ['guest', ''], ['guest', 'Jo Diaz']]).toString() })); html = await pg.text();
  ok(calPay.meta.guest_names === 'Cal Buyer\nJo Diaz' && /8 more seats to fill/.test(html) && html.includes('value="Jo Diaz"') && sent.slice(s0).some((e) => /Guest names from Cal Buyer: 2 of 10/.test(e.subject)), 'they can save some names now, finish later, and staff are told');
  // staff: names and reminders
  ok((await st({ action: 'save-names', payment_id: ann2.id, names: 'x' }, 'Bearer viewer-jwt')).status === 403, 'view-only staff cannot change guest names');
  v = await st({ action: 'save-names', payment_id: ann2.id, names: 'Bea Lee\n\n Tom  Lee \nExtra Person' }); ok(v.ok && v.names.join('|') === 'Bea Lee|Tom Lee' && ann2.meta.guest_names === 'Bea Lee\nTom Lee', 'staff can type in names, never more than the seats bought');
  const r0 = sent.length; v = await st({ action: 'remind', payment_id: annPay.id }); const rm = sent.slice(r0)[0];
  ok(v.sent && rm.to[0] === 'ann@tix.com' && /Reminder/.test(rm.subject) && rm.html.includes('1 of 3') && rm.html.includes(annPay.meta.guest_token) && annPay.meta.guest_reminders === 1, 'staff can email a reminder with the private link at any time');
  let auto = await remind(new Date()); ok(auto.length === 0, 'no automatic reminder inside two weeks');
  auto = await remind(new Date(Date.now() + 15 * 864e5)); ok(auto.sort().join() === 'ann@tix.com,cal@tix.com', 'after two weeks, only buyers with empty seats are reminded');
  ok((await remind(new Date(Date.now() + 13 * 864e5))).length === 0 && (await remind(new Date(Date.now() + 15 * 864e5))).length === 2, 'and then not again until another two weeks pass');
  T.events.push({ id: uid(), kind: 'dinner', starts_at: '2027-03-13T23:00:00Z' }); ok((await remind(new Date('2027-03-20T15:00:00Z'))).length === 0, 'reminders stop once the dinner is over'); T.events.pop();
  // early access, paying by check
  { const chk = async (n, kind, qty, early) => { const x = await post(checkout, { action: 'pledge', kind, item: kind === 'table' ? 'table' : 'ticket', qty, early, contact: who(n) }); return { status: x.status, ...(await x.json()) }; };
    const before = (await st({ action: 'summary' })).seats; const e0 = sent.length;
    o = await chk('Gus', 'tickets', 4); ok(o.status === 400 && /December 15/.test(o.error), 'a check reservation needs the early-access link');
    o = await chk('Gus', 'tickets', 4, key); const hold = T.payments.find((x) => x.provider === 'check' && x.meta.name === 'Gus Buyer'); const mail = sent.slice(e0).find((e) => e.to[0] === 'gus@tix.com');
    ok(o.ok && o.reserved && o.seats === 4 && hold && hold.status === 'pending' && Number(hold.amount) === 400 && hold.meta.check === true && /^[0-9a-f-]{36}$/.test(hold.meta.guest_token), 'an early buyer can reserve seats and mail a check');
    ok(mail && /mailing your check/.test(mail.subject) && mail.html.includes('We Are Called to Care, NFP') && mail.html.includes('15450 State Route 47') && mail.html.includes('$400') && mail.html.includes(`/dinner-guests?t=${hold.meta.guest_token}`) && sent.slice(e0).some((e) => /reserved by check: Gus Buyer \(4 seats\)/.test(e.subject)), 'they are emailed where to mail it and their guest link, and staff are told');
    v = await st({ action: 'summary' }); ok(v.seats.checks === 4 && v.seats.sold === before.sold && v.seats.left === before.left - 4, 'the reserved seats are held, and not counted as sold');
    o = await chk('Gus', 'tickets', 7, key); ok(o.status === 400 && /already have 4 seats.*add 6 more/.test(o.error), 'a check reservation counts toward the one-table limit');
    pg = await guests(new Request('https://x/dinner-guests?t=' + hold.meta.guest_token, { method: 'POST', body: new URLSearchParams([['guest', 'Gus Buyer'], ['guest', 'Ivy Buyer']]).toString() })); ok(pg.status === 200 && hold.meta.guest_names === 'Gus Buyer\nIvy Buyer', 'they can add guest names while the check is in the mail');
    ok((await st({ action: 'check-received', payment_id: hold.id }, 'Bearer viewer-jwt')).status === 403, 'view-only staff cannot mark a check received');
    const r1 = sent.length; v = await st({ action: 'check-received', payment_id: hold.id }); const rcpt = sent.slice(r1).find((e) => e.to[0] === 'gus@tix.com');
    ok(v.ok && hold.status === 'succeeded' && hold.method === 'Check' && hold.receipt_no && hold.meta.guest_names === 'Gus Buyer\nIvy Buyer' && rcpt && /receipt/i.test(rcpt.subject), 'when the check arrives staff mark it received: it becomes paid, the receipt goes out, and the names are kept');
    v = await st({ action: 'summary' }); ok(v.seats.checks === 0 && v.seats.sold === before.sold + 4 && (await st({ action: 'check-received', payment_id: hold.id })).status === 400, 'the seats move from reserved to sold, and a check cannot be received twice');
    o = await chk('Hal', 'table', 1, key); const h2 = T.payments.find((x) => x.provider === 'check' && x.meta.name === 'Hal Buyer'); const mid = (await st({ action: 'summary' })).seats.left;
    v = await st({ action: 'check-cancel', payment_id: h2.id }); ok(o.ok && v.ok && h2.status === 'canceled' && (await st({ action: 'summary' })).seats.left === mid + 10 && (await guests(new Request('https://x/dinner-guests?t=' + h2.meta.guest_token))).status === 404, 'cancelling a reservation puts its seats back on sale and switches off its guest link'); }
  // the seating chart
  v = await st({ action: 'seating' }, 'Bearer viewer-jwt'); ok(v.ok && v.year === 2027 && v.seating.count === 31 && !Object.keys(v.seating.seats).length, 'the seating chart starts with the 31 tables on the printed chart and nobody seated');
  ok((await st({ action: 'seating-ops', ops: [['seat', `tk:${calPay.id}:0`, 6]] }, 'Bearer viewer-jwt')).status === 403, 'view-only staff cannot move people');
  v = await st({ action: 'seating-ops', ops: [['seat', `tk:${calPay.id}:0`, 6], ['seat', `tk:${calPay.id}:1`, 6], ['seat', `sp:${leg.id}:0`, 7], ['seat', 'tk:bad key', 6], ['seat', `tk:${calPay.id}:2`, 99], ['table', 6, { label: ' Chapman ', cap: 12 }], ['table', 7, { label: 'Village Table', cap: 'lots' }]] });
  ok(v.seating.seats[`tk:${calPay.id}:0`] === 6 && v.seating.seats[`sp:${leg.id}:0`] === 7 && Object.keys(v.seating.seats).length === 3 && v.seating.tables[6].label === 'Chapman' && v.seating.tables[6].cap === 12 && v.seating.tables[7].cap === 10, 'people are seated at tables, tables can be named and sized, and nonsense is ignored');
  v = await st({ action: 'seating-ops', ops: [['seat', `tk:${calPay.id}:0`, 12], ['seat', `tk:${calPay.id}:1`, null]] }); ok(v.seating.seats[`tk:${calPay.id}:0`] === 12 && !(`tk:${calPay.id}:1` in v.seating.seats) && v.seating.seats[`sp:${leg.id}:0`] === 7, 'one person can be moved or unseated without touching anyone else');
  const mid = uid(); v = await st({ action: 'seating-ops', ops: [['manual', { id: mid, name: 'Staff Table', seats: 3, names: ['Pat Doe', '', 'Sam Roe'] }], ['seat', `mn:${mid}:2`, 32], ['count', 32], ['seat', `mn:${mid}:2`, 32], ['seat', `mn:${mid}:0`, 1]] });
  ok(v.seating.manual[0].names.join('|') === 'Pat Doe|Sam Roe' && v.seating.count === 32 && v.seating.seats[`mn:${mid}:2`] === 32, 'people can be added by hand, and a table can be added to the room');
  v = await st({ action: 'seating-ops', ops: [['manual', { id: mid, name: 'Staff Table', seats: 2, names: ['Pat Doe'] }], ['count', 31]] }); ok(!(`mn:${mid}:2` in v.seating.seats) && v.seating.seats[`mn:${mid}:0`] === 1 && v.seating.count === 31, 'removing a table or a seat unseats only the people who were there');
  { const before = (await st({ action: 'summary' })).seats; const hid = uid(); await st({ action: 'seating-ops', ops: [['manual', { id: hid, name: 'Host Table', seats: 10, names: [] }]] }); const after = await st({ action: 'summary' });
    ok(after.seats.manual === before.manual + 10 && after.seats.left === before.left - 10 && after.seats.sold === before.sold && after.manual.some((m) => m.id === hid && m.name === 'Host Table'), 'a table added by hand uses 10 seats without counting as a sale');
    await st({ action: 'seating-ops', ops: [['unmanual', hid]] }); ok((await st({ action: 'summary' })).seats.left === before.left, 'removing it gives the seats back'); }
  v = await st({ action: 'seating-ops', ops: [['unmanual', mid]] }); ok(!v.seating.manual.length && !(`mn:${mid}:0` in v.seating.seats) && (await st({ action: 'seating' })).seating.seats[`sp:${leg.id}:0`] === 7, 'removing hand-added people clears their seats, and the chart is saved');
  T.settings.splice(T.settings.findIndex((x) => x.key === 'dinner_seating_2027'), 1);
  { const { EARLY_CLOSE_AT } = await import('../functions/_tickets.mjs'); const realNow = Date.now;
    ok(new Date(EARLY_CLOSE_AT).toLocaleString('en-US', { timeZone: 'America/Chicago' }) === '12/14/2026, 10:00:00 PM' && (await st({ action: 'summary' })).earlyClosesAt === new Date(EARLY_CLOSE_AT).toISOString(), 'early access is set to end December 14 at 10:00 PM Central');
    Date.now = () => EARLY_CLOSE_AT - 60e3; o = await buy('Eve', 'tickets', 1, key); const before = o.ok;
    Date.now = () => EARLY_CLOSE_AT + 1000; o = await buy('Eve', 'tickets', 1, key); cfg = await (await config(new Request('https://x/.netlify/functions/config?early=' + key))).json(); Date.now = realNow;
    ok(before && o.status === 400 && /December 15/.test(o.error) && cfg.early === false && cfg.ticketsOn === false, 'the link works until 10:00 PM on December 14, then nobody can buy until the public sale'); }
  // a new link, selling out, and the public sale
  const old = key; v = await st({ action: 'new-link' }); o = await buy('Eve', 'tickets', 1, old); ok(o.status === 400 && new URL(v.earlyUrl).searchParams.get('early') !== old, 'making a new link switches the old one off');
  v = await st({ action: 'summary' }); await st({ action: 'save-seats', total: v.seats.total - v.seats.left, held_tables: 1, held_seats: 2 });
  o = await buy('Eve', 'tickets', 1, new URL(v.earlyUrl).searchParams.get('early')); ok(o.status === 400 && /sold out/.test(o.error), 'when every seat is spoken for, the dinner is sold out');
  { const before = (await st({ action: 'summary' })).seats;
    let h = await st({ action: 'save-seats', total: before.total, holds: [{ name: 'Acme Co', kind: 'table', qty: 2, sponsor: true }, { name: ' Pat  Sample ', kind: 'seats', qty: 3 }, { name: '', kind: 'table', qty: 1 }] });
    ok(h.seats.held_tables === 3 && h.seats.held_seats === 3 && h.seats.held === 33 && h.seats.holds.length === 3 && h.seats.holds[0].sponsor === true && h.seats.holds[1].name === 'Pat Sample' && h.seats.holds[0].id, 'holds can carry who they are for, and the totals come from the list');
    const bad = await st({ action: 'save-seats', total: before.total, holds: [{ name: 'X', kind: 'table', qty: 0 }] }); ok(bad.status === 400 && (await st({ action: 'summary' })).seats.holds.length === 3, 'a hold needs at least one table or seat');
    const cfg = await (await (await import('../functions/config.mjs')).default(new Request('https://x/?early=' + new URL(v.earlyUrl).searchParams.get('early')))).text(); ok(!/Acme Co|Pat Sample/.test(cfg), 'the names on holds never reach the public website');
    h = await st({ action: 'save-seats', total: before.total, held_tables: before.held_tables, held_seats: before.held_seats }); ok(h.seats.held === before.held && !h.seats.holds, 'holds can still be saved as two plain numbers'); }
  { // a private link for seats that are being held: pay for exactly what is held, then the hold becomes a sale
    const lib = await import('../functions/_lib.mjs'); const cfg = (await import('../functions/config.mjs')).default; const getCfg = async (code) => (await (await cfg(new Request('https://x/?hold=' + code))).json()).hold;
    const b0 = (await st({ action: 'summary' })).seats;
    let h = await st({ action: 'save-seats', total: b0.total + 40, holds: [{ name: 'Hank Held', kind: 'table', qty: 1 }, { name: 'Hank Held', kind: 'seats', qty: 2 }, { name: 'Sponsor Co', kind: 'table', qty: 1, sponsor: true }, { name: 'Cora Check', kind: 'seats', qty: 3 }] });
    const [t1, s1, sp, c1] = h.seats.holds; const base = h.seats;
    ok((await st({ action: 'hold-link', ids: [t1.id] }, 'Bearer viewer-jwt')).status === 403 && (await st({ action: 'hold-link', ids: [sp.id] })).status === 400 && (await st({ action: 'hold-link', ids: [] })).status === 400, 'a hold link needs edit access and a hold that is not for a sponsorship');
    h = await st({ action: 'hold-link', ids: [t1.id, s1.id] }); const hl = h.seats.holds; const url = hl[0].url; const code = new URL(url).searchParams.get('hold');
    ok(hl[0].link && hl[0].link === hl[1].link && hl[1].url === url && !hl[2].link && !hl[3].link && /^[0-9a-f]{12}-[0-9a-f]{16}$/.test(code) && url.endsWith('#charity-dinner'), 'several holds can be joined on one private link');
    let g = await getCfg(code); ok(g.what === '1 table of 10 and 2 seats' && g.amount === 1200 && g.seats === 12 && g.name === 'Hank Held', 'the link shows what is held and what it costs');
    ok((await getCfg(code.slice(0, -1) + (code.endsWith('0') ? '1' : '0'))).gone && (await getCfg('abc')).gone, 'a guessed or altered link shows nothing');
    const n0 = sent.length; let e = await st({ action: 'hold-email', link: hl[0].link, email: 'Hank@Held.com', first_name: 'Hank' }); const em = sent.slice(n0)[0];
    ok(e.sentTo === 'hank@held.com' && em.to[0] === 'hank@held.com' && em.html.includes(url.replace(/&/g, '&amp;')) && em.html.includes('1 table of 10 and 2 seats') && em.html.includes('$1,200') && e.seats.holds[0].sent_to === 'hank@held.com' && (await st({ action: 'hold-email', link: hl[0].link, email: 'nope' })).status === 400, 'staff can email the link, and the hold remembers where it went');
    h = await st({ action: 'save-seats', total: base.total, holds: e.seats.holds.map((x) => ({ id: x.id, name: x.name + (x.id === t1.id ? ' Sr' : ''), kind: x.kind, qty: x.qty, sponsor: x.sponsor })) });
    ok(h.seats.holds[0].name === 'Hank Held Sr' && h.seats.holds[0].url === url && h.seats.holds[0].sent_to === 'hank@held.com', 'editing the holds keeps their links');
    const x = await post(checkout, { action: 'start', provider: 'stripe', kind: 'table', item: 'hold', hold: code, contact: who('Hank') }); const xo = await x.json(); const pay = T.payments.find((q) => (q.meta || {}).hold === hl[0].link);
    ok(x.status === 200 && pay && Number(pay.amount) === 1200 && pay.meta.qty === 12 && pay.purpose === 'table' && /1 table of 10 and 2 seats/.test(pay.description), 'paying through the link charges for exactly what is held, even though tickets are not on public sale');
    let v2 = await st({ action: 'summary' }); ok(v2.seats.left === base.left && v2.seats.pending === base.pending, 'while they are paying, their seats are not counted twice');
    const r0 = sent.length; await lib.finalizePayment(pay); v2 = await st({ action: 'summary' }); const rc = sent.slice(r0).find((m) => m.to[0] === 'hank@tix.com');
    ok(v2.seats.sold === base.sold + 12 && v2.seats.held === base.held - 12 && v2.seats.left === base.left && v2.seats.holds.length === 2 && rc && rc.html.includes('/dinner-guests?t='), 'once paid, the hold becomes a sale and the buyer gets the guest-names link');
    ok((await getCfg(code)).gone && (await post(checkout, { action: 'start', provider: 'stripe', kind: 'table', item: 'hold', hold: code, contact: who('Hank') })).status === 400, 'a used link stops working');
    { const stale = await st({ action: 'save-seats', total: base.total, holds: e.seats.holds.map((x) => ({ id: x.id, name: x.name, kind: x.kind, qty: x.qty, sponsor: x.sponsor })) });
      ok(stale.seats.holds.length === 2 && !stale.seats.holds.some((x) => x.id === t1.id || x.id === s1.id) && stale.seats.held === base.held - 12, 'saving the holds from a page opened before the payment does not bring the paid hold back'); }
    h = await st({ action: 'hold-link', ids: [c1.id] }); const code2 = new URL(h.seats.holds.find((q) => q.id === c1.id).url).searchParams.get('hold');
    const ck = await post(checkout, { action: 'pledge', kind: 'tickets', item: 'hold', hold: code2, contact: who('Cora') }); const cko = await ck.json(); v2 = await st({ action: 'summary' });
    ok(cko.ok && cko.reserved && cko.seats === 3 && v2.seats.checks === base.checks + 3 && v2.seats.held === base.held - 15 && v2.seats.left === base.left && sent.some((m) => /reserved by check: Cora Buyer \(3 seats\)/.test(m.subject) && /reservation link/.test(m.html)), 'a held guest can reserve by check through the link; the hold becomes a check reservation');
    h = await st({ action: 'hold-link', ids: [sp.id] }); const un = await st({ action: 'save-seats', total: b0.total, held_tables: b0.held_tables, held_seats: b0.held_seats });
    for (const q of T.payments.filter((q) => ['hank@tix.com', 'cora@tix.com'].includes((T.contacts.find((c) => c.id === q.contact_id) || {}).email))) T.payments.splice(T.payments.indexOf(q), 1); }
  { // staff can email another copy of a receipt
    const rc = (await import('../functions/receipt.mjs')).default; const rp = async (id, auth = 'Bearer staff-jwt') => { const x = await rc(new Request('https://x/', { method: 'POST', headers: { authorization: auth }, body: JSON.stringify({ payment_id: id }) })); return { status: x.status, ...(await x.json()) }; };
    const paid = T.payments.find((x) => (x.purpose === 'tickets' || x.purpose === 'table') && x.status === 'succeeded' && x.receipt_no && x.contact_id); const was = paid.receipt_sent_at; const n0 = sent.length;
    let o = await rp(paid.id, 'Bearer viewer-jwt'); ok(o.status === 403 && sent.length === n0, 'sending a receipt again needs edit access');
    o = await rp(paid.id); const m = sent[sent.length - 1]; const who = T.contacts.find((x) => x.id === paid.contact_id).email;
    ok(o.ok && o.to === who && sent.length === n0 + 1 && [].concat(m.to)[0] === who && /\(copy\)$/.test(m.subject) && m.html.includes('another copy of your receipt') && m.html.includes(paid.receipt_no) && paid.receipt_sent_at === was && paid.status === 'succeeded', 'staff can email another copy of a receipt; the payment itself is untouched');
    const pend = T.payments.find((x) => x.status !== 'succeeded'); if (pend) { o = await rp(pend.id); ok(o.status === 400 && sent.length === n0 + 1, 'an unpaid payment has no receipt to send'); } }
  { // the waiting list opens by itself when the room is full
    const wl = (await import('../functions/dinner-waitlist.mjs')).default; const ek = new URL(v.earlyUrl).searchParams.get('early');
    const join = async (b) => { const x = await post(wl, { early: ek, t: -5000, ...b }); return { status: x.status, ...(await x.json()) }; };
    const n0 = sent.length;
    o = await join({ first_name: 'Wanda', last_name: 'Waits', email: 'Wanda@Wait.com', phone: '6305550100', want: 'tables', qty: 1, note: 'Would take 6 seats' });
    const row = T.dinner_waitlist[0]; const mail = sent.slice(n0);
    ok(o.ok && !('place' in o) && !mail.some((m) => /place in line|ahead of you/i.test(m.html)) && row.email === 'wanda@wait.com' && row.want === 'tables' && row.qty === 1 && row.status === 'Waiting' && mail.some((m) => [].concat(m.to)[0] === 'wanda@wait.com' && /waiting list/i.test(m.subject) && /1 table of 10/.test(m.html)) && mail.some((m) => /\[Website\] Charity Dinner waiting list: Wanda Waits/.test(m.subject)), 'when the dinner is sold out, someone can join the waiting list; they get a confirmation and staff are told');
    ok(mail.some((m) => /waiting list: Wanda Waits/.test(m.subject) && [].concat(m.to)[0] === 'wendy@wearecalledtocare.com'), 'Charity Dinner alerts also go to the dinner contact');
    o = await join({ first_name: 'Walt', last_name: 'Second', email: 'walt@wait.com', want: 'seats', qty: 4 }); ok(o.ok && T.dinner_waitlist[1].email === 'walt@wait.com', 'the waiting list keeps people in the order they joined');
    o = await join({ first_name: 'Wanda', last_name: 'Waits', email: 'wanda@wait.com', want: 'seats', qty: 6 }); ok(o.ok && o.updated && T.dinner_waitlist[0] === row && T.dinner_waitlist.length === 2 && row.qty === 6 && row.want === 'seats', 'joining again changes the request and keeps the place in line');
    o = await join({ first_name: 'Bot', last_name: 'Bot', email: 'bot@wait.com', want: 'seats', qty: 2, website: 'spam' }); ok(o.ok && T.dinner_waitlist.length === 2, 'a bot filling in the hidden field is not added');
    o = await join({ first_name: 'No', last_name: 'Email', email: 'nope', want: 'seats', qty: 2 }); const o2 = await join({ first_name: 'Too', last_name: 'Many', email: 'many@wait.com', want: 'tables', qty: 40 });
    ok(o.status === 400 && o2.status === 400 && T.dinner_waitlist.length === 2, 'a waiting list request needs a real email and a sensible number');
    o = await join({ first_name: 'Eve', last_name: 'Out', email: 'eve@wait.com', want: 'seats', qty: 2, early: 'wrong' }); ok(o.status === 400 && /December 15/.test(o.error), 'the waiting list is not open before tickets are');
    let sm = await st({ action: 'summary' }); ok(sm.waitlist.length === 2 && sm.waitlist[0].first_name === 'Wanda' && (await st({ action: 'summary' }, 'Bearer nobody')).status === 403, 'staff see the waiting list on Tickets & Tables; nobody else can');
    o = await st({ action: 'wait-status', id: row.id, status: 'Offered' }, 'Bearer viewer-jwt'); sm = await st({ action: 'wait-status', id: row.id, status: 'Offered' });
    ok(o.status === 403 && sm.waitlist[0].status === 'Offered', 'staff with edit access can mark someone as offered seats');
    sm = await st({ action: 'wait-status', id: T.dinner_waitlist[1].id, status: 'Removed' }); ok(sm.waitlist.length === 1, 'someone taken off the waiting list no longer shows');
    await st({ action: 'save-seats', total: 320, held_tables: 0, held_seats: 0 });
    o = await join({ first_name: 'Sam', last_name: 'Seats', email: 'sam@wait.com', want: 'seats', qty: 2 }); ok(o.status === 400 && /open right now/.test(o.error) && T.dinner_waitlist.length === 2, 'while seats are still for sale, the waiting list sends people to buy instead');
    v = await st({ action: 'summary' }); await st({ action: 'save-seats', total: v.seats.total - v.seats.left + 4, held_tables: 0, held_seats: 0 });
    o = await join({ first_name: 'Tia', last_name: 'Table', email: 'tia@wait.com', want: 'tables', qty: 1 }); ok(o.ok, 'with a few seats left but no full table, someone can wait for a table');
    await st({ action: 'save-seats', total: v.seats.total - v.seats.left, held_tables: 1, held_seats: 2 }); T.dinner_waitlist.length = 0; }
  await st({ action: 'save-seats', total: 320, held_tables: 0, held_seats: 0 }); T.settings.find((x) => x.key === 'tickets_on').value = true;
  cfg = await (await config(new Request('https://x/.netlify/functions/config'))).json(); o = await buy('Eve', 'tickets', 2);
  ok(cfg.ticketsOn && cfg.early === false && typeof cfg.seatsLeft === 'number' && cfg.ticketMax === 2 && o.ok, 'once tickets open to everyone, no link is needed');
  o = await buy('Eve', 'tickets', 3); const o3 = await buy('Eve', 'table'); const o4 = await buy('Eve', 'tickets', 2);
  ok(o.status === 400 && /up to 2 at a time/.test(o.error) && o3.status === 400 && /tables are not available/.test(o3.error) && o4.ok, 'the public sale is two tickets an order with no full tables, and someone may come back for another pair');
  T.settings.find((x) => x.key === 'tickets_on').value = false; ['dinner_seats', 'dinner_early_rev'].forEach((k) => { const i = T.settings.findIndex((x) => x.key === k); if (i >= 0) T.settings.splice(i, 1); });
  T.payments.splice(p0); T.contacts.splice(c0); T.attendance.splice(a0); T.sponsorships.splice(T.sponsorships.indexOf(leg), 1); T.sponsorships.splice(T.sponsorships.indexOf(asked), 1);
}
{ // the live sponsor list a Google Sheet reads
  const sheet = (await import('../functions/sponsor-sheet.mjs')).default; const sp = (action, auth = 'Bearer staff-jwt') => sheet(new Request('https://x/', { method: 'POST', headers: { authorization: auth }, body: JSON.stringify({ action }) }));
  ok((await sp('link', 'Bearer viewer-jwt')).status === 403 && (await sp('link', '')).status === 403, 'only staff who can edit sponsors get the Google Sheet link');
  const c1 = { id: uid(), email: 'kim@x.com', first_name: 'Kim', last_name: 'Lee', org: '', phone: '+1 630 555 0101', street: '1 Main St, Apt 2', city: 'Plano', state: 'IL', zip: '60545' }; T.contacts.push(c1);
  const a = { id: uid(), contact_id: c1.id, year: 2027, sponsor_name: '=Lee "Family" Co', level: 'Gold', amount: '2500.00', received: '1000.00', status: 'Partially Paid', method: 'Check', source: 'Added by staff', notes: 'line one\nline two', guest_names: 'A\nB', created_at: '2026-11-30T18:00:00Z' };
  const b2 = { id: uid(), contact_id: c1.id, year: 2026, sponsor_name: 'Lee Co', level: 'Silver', amount: '1000.00', received: '0', status: 'Declined', method: '', source: 'Website', notes: '', guest_names: '', created_at: '2026-01-05T18:00:00Z' };
  T.sponsorships.push(b2, a);
  const { url } = await (await sp('link')).json(); const get = (u) => sheet(new Request(u));
  ok(/\/\.netlify\/functions\/sponsor-sheet\?k=[0-9a-f]{40}$/.test(url), 'the link carries a long private key');
  ok((await get(url.replace(/k=.*/, 'k=nope'))).status === 404 && (await get(url.split('?')[0])).status === 404, 'a wrong or missing key shows nothing');
  let res = await get(url); let txt = await res.text(); let lines = txt.trim().split('\n');
  ok(res.status === 200 && /text\/csv/.test(res.headers.get('content-type')) && lines[0].startsWith('Dinner Year,Sponsor,Level,Pledged,Received,Still Owed,Status') && lines.length === T.sponsorships.length + 1, 'the right key returns every sponsorship as a spreadsheet');
  const la = lines.find((l) => l.includes('Gold')), lb = lines.find((l) => l.includes('Lee Co'));
  ok(la.startsWith(`2027,"'=Lee ""Family"" Co",Gold,2500,1000,1500,Partially Paid,Check,Kim Lee,kim@x.com,'+1 630 555 0101,"1 Main St, Apt 2",Plano,IL,60545,A; B,line one; line two,Added by staff,11/30/2026`), 'amounts, what is still owed, contact details and guests are filled in, and formulas are made plain');
  ok(lb.includes(',1000,0,0,Declined,') && lines.indexOf(la) < lines.indexOf(lb), 'declined sponsors owe nothing and the newest dinner comes first');
  txt = await (await get(url + '&year=2026')).text(); ok(txt.includes('Lee Co') && !txt.includes('Gold'), 'a year can be asked for by itself');
  const fresh = (await (await sp('new')).json()).url; ok(fresh !== url && (await get(url)).status === 404 && (await get(fresh)).status === 200, 'making a new link switches the old one off');
  T.sponsorships.splice(T.sponsorships.indexOf(a), 1); T.sponsorships.splice(T.sponsorships.indexOf(b2), 1); T.contacts.splice(T.contacts.indexOf(c1), 1);
}
const before = T.sponsorships.length + sent.length;
await webhook(new Request('https://x/', { method: 'POST', body: evt, headers: { 'stripe-signature': sig(evt) } }));
ok(T.sponsorships.length + sent.length === before, 'Stripe retry does not double-record or double-email');
const other = JSON.stringify({ type: 'payment_intent.succeeded', data: { object: { id: 'pi_donorbox', metadata: {} } } });
r = await webhook(new Request('https://x/', { method: 'POST', body: other, headers: { 'stripe-signature': sig(other) } })); ok(r.status === 200 && !T.payments.some((p) => p.provider_id === 'pi_donorbox'), 'Donorbox payments ignored');

console.log('donor baskets');
{ const bk = { id: uid(), title: 'Movie Night', description: 'Four passes', cost: 250, photo: 'baskets/a.jpg', active: true, sort: 1, claimed_at: null, held_until: null };
  T.baskets.push(bk, { id: uid(), title: 'Hidden', cost: 99, active: false, claimed_at: null, sort: 2 });
  const cfg = await (await (await import('../functions/config.mjs')).default()).json();
  ok(cfg.baskets.length === 1 && cfg.baskets[0].photo === 'https://db.test/storage/v1/object/public/photos/baskets/a.jpg' && !cfg.baskets[0].given, 'only baskets turned on show on the dinner page, with photo link');
  const who = { first: 'Gi', last: 'Ver', email: 'gi@x.com', street: '1 Main St', city: 'Plano', state: 'IL', zip: '60545' };
  r = await (await post(checkout, { kind: 'basket', item: T.baskets[1].id, amount: 1, provider: 'stripe', contact: who })).json(); ok(!r.ok && /no longer available/.test(r.error), 'a basket that is off cannot be bought');
  const n0 = stripeCalls.length;
  r = await (await post(checkout, { kind: 'basket', item: bk.id, amount: 1, display_name: 'The Ver Family', provider: 'stripe', contact: who })).json();
  const bpi = stripeCalls.slice(n0).find((c) => c[1] === 'payment_intents');
  ok(r.ok && new URLSearchParams(bpi[2]).get('amount') === '25000' && bk.held_until, 'basket price set by server ($250) and basket held during checkout');
  r = await (await post(checkout, { kind: 'basket', item: bk.id, provider: 'stripe', contact: { ...who, email: 'two@x.com' } })).json(); ok(!r.ok && /checking out/.test(r.error), 'a second donor cannot pay for a basket on hold');
  const bp = T.payments.find((p) => p.meta?.basket_id === bk.id);
  const be = JSON.stringify({ type: 'payment_intent.succeeded', data: { object: { id: bp.provider_id, metadata: { c2c_payment_id: bp.id } } } });
  await webhook(new Request('https://x/', { method: 'POST', body: be, headers: { 'stripe-signature': sig(be) } }));
  ok(bk.claimed_at && bk.claimed_payment === bp.id && bk.claimed_name === 'The Ver Family' && bp.purpose === 'donation', 'paid basket marked given, recorded as a donation');
  ok(sent.some((e) => e.to[0] === 'gi@x.com' && /receipt/i.test(e.subject) && /auction basket/.test(e.html) && e.html.includes('No goods or services')), 'basket donor gets a receipt');
  const cfg2 = await (await (await import('../functions/config.mjs')).default()).json();
  ok(cfg2.baskets[0].given && cfg2.baskets[0].givenBy === 'The Ver Family', 'dinner page shows the basket as given');
  bk.held_until = null; r = await (await post(checkout, { kind: 'basket', item: bk.id, provider: 'stripe', contact: who })).json(); ok(!r.ok && /just gave/.test(r.error), 'a given basket cannot be bought again'); }

console.log('basket claims and links');
{ const bk = T.baskets[0]; ok(bk.claim_kind === 'paid', 'a basket paid online is recorded as paid');
  const b2 = { id: uid(), title: 'Spa Day', description: 'Robe\nCandles\nGift card', cost: 400, active: true, sort: 3, claimed_at: null, held_until: null };
  const b3 = { id: uid(), title: 'Private Chef', description: '', cost: 900, active: true, unlisted: true, sort: 4, claimed_at: null, held_until: null };
  T.baskets.push(b2, b3);
  let cfg = await (await (await import('../functions/config.mjs')).default()).json();
  ok(cfg.basketClaims.open && cfg.basketClaims.deadline === '2027-02-01', 'claims are open until Feb 1, 2027 by default');
  ok(cfg.baskets.find((x) => x.id === b3.id)?.unlisted === true, 'a link-only basket is sent to the page marked unlisted (so its link works)');
  const who = { first: 'Cl', last: 'Aim', email: 'claim@x.com', street: '1 Main St', city: 'Plano', state: 'IL', zip: '60545' };
  r = await (await post(checkout, { action: 'claim', kind: 'basket', item: b2.id, contact: who })).json(); ok(!r.ok && /phone/.test(r.error), 'claiming needs a phone number');
  const n0 = stripeCalls.length, m0 = sent.length;
  r = await (await post(checkout, { action: 'claim', kind: 'basket', item: b2.id, display_name: 'The Aims', contact: { ...who, phone: '(630) 555-0100' } })).json();
  ok(r.ok && /February 1, 2027/.test(r.deadline) && b2.claimed_at && b2.claim_kind === 'fill' && b2.claimed_name === 'The Aims' && stripeCalls.length === n0, 'claim holds the basket with no payment');
  const mail = sent.slice(m0); ok(mail.some((e) => e.to[0] === 'claim@x.com' && /Spa Day/.test(e.subject) && /Candles/.test(e.html) && /February 1, 2027/.test(e.html)), 'claimer gets the list and the fill-by date');
  ok(mail.some((e) => /Basket claimed/.test(e.subject)), 'staff are told about the claim');
  ok(mail.some((e) => /Basket claimed/.test(e.subject) && [].concat(e.to)[0] === 'wendy@wearecalledtocare.com'), 'the basket claimed alert also goes to the basket contact');
  r = await (await post(checkout, { action: 'claim', kind: 'basket', item: b2.id, contact: { ...who, email: 'b@x.com', phone: '6305550101' } })).json(); ok(!r.ok && /claimed/.test(r.error), 'a claimed basket cannot be claimed again');
  r = await (await post(checkout, { kind: 'basket', item: b2.id, provider: 'stripe', contact: who })).json(); ok(!r.ok, 'a claimed basket cannot be paid for');
  cfg = await (await (await import('../functions/config.mjs')).default()).json();
  const c2 = cfg.baskets.find((x) => x.id === b2.id); ok(c2.given && c2.claimed && c2.givenBy === 'The Aims', 'dinner page shows it as claimed');
  T.settings.push({ key: 'basket_claims', value: { on: true, deadline: '2026-01-31', dropoff: '' } });
  r = await (await post(checkout, { action: 'claim', kind: 'basket', item: b3.id, contact: { ...who, phone: '6305550100' } })).json(); ok(!r.ok && /closed/.test(r.error) && !b3.claimed_at, 'no claims after the deadline');
  cfg = await (await (await import('../functions/config.mjs')).default()).json(); ok(!cfg.basketClaims.open, 'dinner page hides claiming after the deadline');
  T.settings.find((x) => x.key === 'basket_claims').value = { on: false, deadline: '2027-02-01' };
  cfg = await (await (await import('../functions/config.mjs')).default()).json(); ok(!cfg.basketClaims.open, 'claiming can be turned off');
  T.settings = T.settings.filter((x) => x.key !== 'basket_claims'); }

console.log('monthly gift');
r = await (await post(checkout, { kind: 'donation', amount: 50, recurring: true, provider: 'stripe', contact: { first: 'Cy', last: 'Ro', email: 'cy@x.com', street: '1 Main St', city: 'Plano', state: 'IL', zip: '60545' } })).json();
ok(r.ok && T.subscriptions.length === 1 && T.contacts.find((c) => c.email === 'cy@x.com').tags.includes('Monthly Partner'), 'monthly gift creates subscription + Monthly Partner tag');
const inv = JSON.stringify({ type: 'invoice.paid', data: { object: { id: 'in_2', billing_reason: 'subscription_cycle', parent: { subscription_details: { subscription: 'sub_1' } }, amount_paid: 5000 } } });
await webhook(new Request('https://x/', { method: 'POST', body: inv, headers: { 'stripe-signature': sig(inv) } }));
ok(T.payments.some((p) => p.provider_id === 'pi_month2' && p.status === 'succeeded' && p.amount === 50), 'second month recorded and receipted (new Stripe event format)');
{ const cyId = T.contacts.find((c) => c.email === 'cy@x.com').id; const firstPaid = T.payments.some((p) => p.contact_id === cyId && p.recurring && p.status === 'succeeded' && p.provider_id !== 'pi_month2');
  if (!firstPaid) { const fp = T.payments.find((p) => p.contact_id === cyId && p.recurring && p.provider_id !== 'pi_month2'); fp.status = 'succeeded'; fp.paid_at = '2026-11-03T15:00:00Z'; T.payments.find((p) => p.provider_id === 'pi_month2').receipt_sent_at = null; const n = sent.length; await (await import('../functions/_lib.mjs')).finalizePayment(T.payments.find((p) => p.provider_id === 'pi_month2')); globalThis.__rec = sent.slice(n); }
  const mails = globalThis.__rec || sent; const a = mails.find((e) => /^\[Website\] Recurring donation: \$50/.test(e.subject));
  ok(a && /Started [A-Z][a-z]+ 20\d\d/.test(a.html) && !mails.some((e) => e === a && /New donation/.test(e.html)), 'a monthly gift after the first is announced as a recurring donation, with the month it started'); }
{ const ml = T.donor_letters.find((l) => l.recurring); const { letterKind } = await import('../functions/_letter.mjs');
  const months = (new Date(ml.next_after) - new Date()) / (30.4 * 864e5);
  ok(ml && ml.kind === 'monthly-first' && months > 1.8 && months < 5.2, 'monthly partner gets a letter, next one 2-5 months out');
  ok(await letterKind({ recurring: true, contact_id: ml.contact_id }) === null, 'no letter for the next monthly gift'); }

console.log('paypal');
globalThis.__ppAmt = '2500.00'; r = await (await post(checkout, { kind: 'sponsorship', item: 'diamond', provider: 'paypal', contact: { first: 'Di', last: 'Ko', email: 'di@x.com', street: '1 Main St', city: 'Plano', state: 'IL', zip: '60545' } })).json();
ok(r.orderID === 'ORDER1', 'PayPal order created');
r = await (await post(checkout, { action: 'capture', orderID: 'ORDER1' })).json();
ok(r.ok && r.receipt && T.sponsorships.length === 2, 'PayPal capture finalizes sponsorship + receipt'); globalThis.__ppAmt = '';
{ const g = sent.find((e) => e.to[0] === 'di@x.com' && /who is coming/.test(e.subject)); const row = T.sponsorships.find((x) => x.level === 'Diamond');
  ok(g && g.html.includes('names of your 2 guests') && g.html.includes('/sponsor-guests?t=' + row.guest_token) && row.guests_asked_at, 'a paid Diamond sponsorship automatically asks the sponsor for 2 guest names'); }
console.log('sponsor by check');
r = await (await post(checkout, { action: 'pledge', kind: 'sponsorship', item: 'gold', display_name: 'Fox Dental', guests: 'A, B', contact: { first: 'Dana', last: 'Ellis', email: 'dana@fox.com', street: '1 Main', city: 'Yorkville', state: 'IL', zip: '60560' } })).json();
ok(r.ok && T.sponsorships.some((x) => x.sponsor_name === 'Fox Dental' && x.status === 'Committed' && x.method === 'Check' && x.amount === 10000), 'check sponsorship reserved as Committed');
ok(sent.some((e) => e.to[0] === 'dana@fox.com' && e.html.includes('15450 State Route 47')), 'check mailing instructions emailed');
r = await post(checkout, { action: 'pledge', kind: 'sponsorship', item: 'gold', contact: { first: 'Dana', last: 'Ellis', email: 'dana@fox.com', street: '1 Main', city: 'Yorkville', zip: '60560' } });
ok(r.status === 400, 'no duplicate sponsorship for the same sponsor');
console.log('support night rsvp');
const rsvp = (await import('../functions/rsvp.mjs')).default;
const sreminders = await import('../functions/support-reminders.mjs');
T.events.push({ id: 'evA', kind: 'support_night', starts_at: '2026-12-04T00:30:00Z', location: 'Plano', registration_open: true }, { id: 'evB', kind: 'support_night', starts_at: '2027-01-08T00:30:00Z', location: 'Plano', registration_open: true });
r = await (await post(submit, { form: 'support', data: { first_name: 'Mo', last_name: 'M', email: 'mo@x.com', event_id: 'evA', event_label: 'Thursday, December 3', children: [{ first: 'Ava', age_group: '3 years-5 years' }, { first: '', age_group: '' }] } })).json();
const sn = T.submissions.find((x) => x.id === r.id);
ok(sn.data.children.length === 1 && sn.admin.manage_token && sent.some((e) => e.to[0] === 'mo@x.com' && e.html.includes('Ava (3–5 years)')), 'registration saves each child with age group');
let sr = await sreminders.run(new Date('2026-11-30T14:00:00Z')); ok(sr.length === 0, 'no reminder 3 days out');
sr = await sreminders.run(new Date('2026-12-01T14:00:00Z')); ok(sr.includes(sn.id) && sent.some((e) => e.to[0] === 'mo@x.com' && /Reminder: Support Night/.test(e.subject) && e.html.includes(`r=${sn.id}.${sn.admin.manage_token}`)), 'reminder two days before with change/cancel link');
sr = await sreminders.run(new Date('2026-12-01T15:00:00Z')); ok(!sr.includes(sn.id), 'reminder sent once');
{ const two = sent.filter((e) => e.to[0] === 'mo@x.com' && /^Reminder: Support Night/.test(e.subject)).pop();
  ok(two.subject === 'Reminder: Support Night Thursday, December 3 at 6:30 PM' && /See you Thursday, Mo!/.test(two.html) && two.html.includes('<b>6:30 PM</b>') && two.html.includes('Plano') && two.html.includes('maps/search/?api=1&query=Plano'), 'the two-day reminder gives the start time and the address with directions');
  sr = await sreminders.run(new Date('2026-12-02T14:00:00Z')); ok(sr.length === 0, 'no reminder the day before');
  const late = { id: uid(), form: 'support', event_id: 'evA', status: 'New', data: { first_name: 'Lia', email: 'lia@x.com', children: [] }, admin: {} }; const gone = { id: uid(), form: 'support', event_id: 'evA', status: 'Cancelled', data: { first_name: 'Cy', email: 'cy@x.com' }, admin: {} }; T.submissions.push(late, gone);
  const d0 = sent.length; sr = await sreminders.run(new Date('2026-12-03T14:00:00Z')); const day = sent.slice(d0);
  ok(sr.length === 2 && sr.includes(sn.id) && sr.includes(late.id) && day.every((e) => e.subject === 'Tonight at 6:30 PM: Support Night') && day.some((e) => e.to[0] === 'lia@x.com' && /See you tonight, Lia!/.test(e.html) && e.html.includes('6:30 PM') && e.html.includes('Plano')), 'a second reminder goes out the morning of, including to someone who signed up late, and never to someone who cancelled');
  ok((await sreminders.run(new Date('2026-12-03T15:00:00Z'))).length === 0 && (await sreminders.run(new Date('2026-12-04T01:00:00Z'))).length === 0 && sn.admin.reminder_sent_at && sn.admin.reminder_day_sent_at, 'each reminder is sent once, and nothing after the night has started');
  T.submissions.splice(T.submissions.indexOf(late), 1); T.submissions.splice(T.submissions.indexOf(gone), 1); }
const ref = `${sn.id}.${sn.admin.manage_token}`;
r = await (await rsvp(new Request('https://x/?ref=' + ref))).json(); ok(r.ok && r.children[0].first === 'Ava' && r.nights.some((n) => n.id === 'evB'), 'RSVP page loads with children and nights');
r = await (await rsvp(new Request('https://x/?ref=' + sn.id + '.wrong'))); ok(r.status === 404, 'wrong link refused');
r = await (await post(rsvp, { ref, action: 'update', event_id: 'evB', children: [{ first: 'Ava', age_group: '3 years-5 years' }, { first: 'Leo', age_group: 'Newborn-2 years' }] })).json();
ok(r.ok && sn.event_id === 'evB' && sn.data.children.length === 2, 'family changes night and adds a child');
r = await (await post(rsvp, { ref, action: 'cancel' })).json(); ok(r.ok && sn.status === 'Cancelled', 'family cancels');
console.log('camp scholarships');
const camp = (await import('../functions/camp.mjs')).default;
const reminders = await import('../functions/camp-reminders.mjs');
r = await (await post(submit, { form: 'camp', data: { adult_first: 'Kim', adult_last: 'Fox', email: 'kim@x.com', youth_first: 'Eli', camp_name: 'Camp Hope', camp_dates: 'June 8-12, 2026' } })).json();
ok(sent.some((e) => e.to[0] === "wendy@wearecalledtocare.com" && /New camp form/.test(e.subject)) && sent.some((e) => e.to[0] === "staff@example.org" && /New camp form/.test(e.subject)), "camp application alert also goes to Wendy");
const app = T.submissions.find((x) => x.id === r.id);
ok(app.admin.camp_end === '2026-06-12' && app.admin.followup_token, 'camp application gets end date + private follow-up link');
r = await camp(new Request('https://x/', { method: 'POST', body: JSON.stringify({ action: 'send_followup', id: app.id }) }));
ok(r.status === 403, 'follow-up request refused without staff sign-in');
r = await camp(new Request('https://x/', { method: 'POST', headers: { authorization: 'Bearer staff-jwt' }, body: JSON.stringify({ action: 'send_followup', id: app.id }) }));
ok(r.status === 200 && sent.some((e) => e.to[0] === 'kim@x.com' && /How was camp, Eli/.test(e.subject) && e.html.includes(`cf=${app.id}.${app.admin.followup_token}`)), 'staff sends follow-up request with private link');
app.status = 'Approved'; app.admin.followup_requested_at = '2026-06-01T00:00:00Z';
let n = await reminders.run(new Date('2026-06-15T15:00:00Z')); ok(n.length === 0, 'no reminder before a week has passed');
n = await reminders.run(new Date('2026-06-20T15:00:00Z')); ok(n.length === 1 && app.admin.reminder_sent_at, 'reminder sent one week after camp');
n = await reminders.run(new Date('2026-06-25T15:00:00Z')); ok(n.length === 0, 'reminder only sent once');
const tiny = 'data:image/jpeg;base64,' + Buffer.from('fakejpeg').toString('base64');
r = await (await post(submit, { form: 'camp_followup', ref: `${app.id}.${app.admin.followup_token}`, photos: [tiny, tiny], data: { youth_name: 'Eli Fox', guardian_name: 'Kim Fox', email: 'kim@x.com', camp_name: 'Camp Hope', youth_story: 'I learned to canoe!' } })).json();
const fu = T.submissions.find((x) => x.id === r.id);
ok(fu.data.photos.length === 2 && stored.length === 2, 'recap photos saved to private storage');
ok(app.status === 'Follow-up Received' && app.admin.followup_id === fu.id && fu.status === 'Linked', 'recap attached to the application');
console.log('sponsor letters');
{ const letter = (await import('../functions/letter.mjs')).default;
  const lpost = (body, auth) => letter(new Request('https://x/', { method: 'POST', headers: auth ? { authorization: 'Bearer staff-jwt' } : {}, body: JSON.stringify(body) }));
  const spc = T.contacts.find((c) => c.id === T.sponsorships[0].contact_id); spc.street = '1 Main St'; spc.city = 'Plano'; spc.zip = '60545';
  T.sponsorships.push({ contact_id: spc.id, year: 2025, status: 'Paid in Full' }, { contact_id: spc.id, year: 2026, status: 'Paid in Full' });
  const nobody = T.contacts.find((c) => !c.street && c.id !== spc.id);
  r = await lpost({ action: 'sponsors', contact_ids: [spc.id] }); ok(r.status === 403, 'sponsor letters need staff sign-in');
  r = await lpost({ action: 'sponsors', contact_ids: [spc.id, nobody.id] }, true);
  const buf = Buffer.from(await r.arrayBuffer()); const pages = (buf.toString('latin1').match(/\/Type \/Page /g) || []).length;
  ok(r.status === 200 && buf.subarray(0, 5).toString() === '%PDF-' && pages === 2 && r.headers.get('x-letters') === '2', 'two sponsors make one PDF with two pages');
  ok(buf.toString('latin1').includes('in 2025 and 2026'), 'letter names the years they sponsored');
  r = await lpost({ action: 'sponsors', contact_ids: [spc.id, nobody.id], skip_no_address: true }, true); ok(r.headers.get('x-letters') === '1', 'sponsors without an address can be left out');
  r = await lpost({ action: 'sponsors', contact_ids: [spc.id], text: { paragraphs: ['Thank you.'], signer: { name: 'Wendy Peterson', title: 'Event Chair' } } }, true);
  const sb2 = Buffer.from(await r.arrayBuffer()).toString('latin1'); ok(sb2.includes('Wendy Peterson') && sb2.includes('Event Chair') && !sb2.includes('Shari Chapman'), 'sponsor letters use their own signer');
  T.settings.push({ key: 'sponsor_letter', value: { paragraphs: ['Saved wording.'], closing: 'Warmly,', signer: { name: 'Jen Hall', title: 'Committee Director' } } });
  r = await lpost({ action: 'sponsors', contact_ids: [spc.id] }, true); const sb3 = Buffer.from(await r.arrayBuffer()).toString('latin1');
  ok(sb3.includes('Jen Hall') && sb3.includes('Committee Director') && sb3.includes('Warmly,'), 'saved sponsor signer and wording are used');
  const dl = await (await import('../functions/_letter.mjs')).letterSettings(); ok(dl.signer.name !== 'Jen Hall', 'donor letters keep their own signer'); }
console.log('partner organizations');
{ const who = { first: 'Pat', last: 'Lee', email: 'pat@firstchurch.org', street: '5 Elm St', city: 'Plano', state: 'IL', zip: '60545' };
  r = await post(checkout, { kind: 'donation', amount: 500, provider: 'stripe', partner: true, designation: 'Corporate & church partner', contact: who });
  ok(r.status === 400 && /business or church/i.test((await r.json()).error), 'a partner gift needs the business or church name');
  r = await post(checkout, { kind: 'donation', amount: 500, provider: 'stripe', partner: true, designation: 'Corporate & church partner', contact: { ...who, org: 'First Church of Plano' } });
  const c = T.contacts.find((x) => x.email === 'pat@firstchurch.org'); const pay = T.payments.filter((x) => x.contact_id === c.id).pop();
  ok(r.status === 200 && c.org === 'First Church of Plano' && c.tags.includes('Partner Organization') && c.tags.includes('Donor') && !c.tags.includes('Monthly Partner'), 'the organization is saved on the contact and tagged Partner Organization');
  ok(pay && Number(pay.amount) === 500 && pay.designation === 'Corporate & church partner' && pay.description === 'Donation: Corporate & church partner', 'the gift is recorded as a partner gift');
  r = await post(checkout, { kind: 'donation', amount: 25, provider: 'stripe', contact: { first: 'Ian', last: 'Di', email: 'ian@x.com', street: '1 A St', city: 'Plano', state: 'IL', zip: '60545' } });
  ok(r.status === 200 && !T.contacts.find((x) => x.email === 'ian@x.com').tags.includes('Partner Organization') && !T.contacts.find((x) => x.email === 'ian@x.com').tags.includes('Stand with Kids Lemonade Stand'), 'ordinary gifts are unchanged');
  r = await post(checkout, { kind: 'donation', amount: 37.5, provider: 'stripe', lemonade: true, designation: 'Lemonade stand', display_name: 'Ava and Ben', contact: { first: 'Mo', last: 'Ray', email: 'mo@x.com', street: '2 B St', city: 'Plano', state: 'IL', zip: '60545' } });
  const lc = T.contacts.find((x) => x.email === 'mo@x.com'); const lp = T.payments.filter((x) => x.contact_id === lc.id).pop();
  ok(r.status === 200 && Number(lp.amount) === 37.5 && lp.designation === 'Lemonade stand' && lc.tags.includes('Stand with Kids Lemonade Stand') && lp.meta.display_name === 'Ava and Ben', 'a lemonade stand deposit is recorded as Lemonade stand, with who ran it, and the family joins that segment'); }
console.log('weekly support night report');
{ // Board votes: private links, one vote each, results never shown to voters
  const U = (n) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
  const v1 = { id: U(1), question: 'Approve the 2027 budget <as presented>?', details: 'See the attached summary.', status: 'open', secret: false }; const v2 = { id: U(2), question: 'Secret question?', details: '', status: 'open', secret: true };
  T.votes.push(v1, v2);
  const B = (n, vote, name, email) => { const b = { id: U(n), vote_id: vote.id, member_name: name, member_email: email, token: U(n), sent_at: null, voted_at: null, choice: null }; T.vote_ballots.push(b); return b; };
  const ann = B(3, v1, 'Ann Lee', 'ann@board.com'), bo = B(4, v1, 'Bo Ray', 'bo@board.com'), cy = B(5, v1, 'Cy Dunn', ''), sec = B(6, v2, 'Ann Lee', 'ann@board.com');
  const vp = (await import('../functions/board-vote.mjs')).default; const get = (t) => vp(new Request('https://x/vote?t=' + t)); const cast = (t, choice) => vp(new Request('https://x/vote?t=' + t, { method: 'POST', body: new URLSearchParams(choice ? { choice } : {}).toString() }));
  ok((await get('nope')).status === 404 && (await get(U(9))).status === 404, 'a wrong voting link shows nothing');
  let res = await get(ann.token); let h = await res.text();
  ok(res.status === 200 && h.includes('Approve the 2027 budget &lt;as presented&gt;?') && h.includes('Ann Lee') && h.includes('value="yes"') && h.includes('value="no"') && h.includes('See the attached summary.') && res.headers.get('cache-control') === 'no-store' && /noindex/.test(res.headers.get('x-robots-tag')), 'the voting page shows the question with Yes and No, and is never cached or indexed');
  ok(!/Bo Ray|Cy Dunn/.test(h) && !/\b\d+ of \d+\b/.test(h), 'it shows nothing about other board members or the count');
  res = await cast(ann.token, ''); ok(res.status === 400 && /Choose Yes or No/.test(await res.text()) && !ann.voted_at, 'submitting without a choice records nothing');
  res = await cast(ann.token, 'maybe'); ok(res.status === 400 && !ann.voted_at, 'only Yes or No is accepted');
  let nv = sent.length; h = await (await cast(ann.token, 'yes')).text();
  { const m = sent.slice(nv); ok(m.length === 1 && m[0].to[0] === 'phil@wearecalledtocare.com' && /^Ann Lee voted Yes \(1 of 3\)$/.test(m[0].subject) && m[0].html.includes('1 of 3 voted: Yes 1, No 0') && /Central/.test(m[0].html) && m[0].html.includes('&lt;as presented&gt;'), 'the vote admin is emailed the moment a vote comes in, with who, what, when and the running count'); }
  ok(ann.choice === 'yes' && ann.voted_at && /Your vote is recorded/.test(h) && !/yes|no\b/i.test(h.split('<section>')[1].replace(/nothing|not/gi, '')), 'a vote is recorded and the thank-you page does not repeat the choice or show results');
  nv = sent.length; await cast(ann.token, 'no'); ok(sent.length === nv, 'a second attempt sends no notice'); h = await (await get(ann.token)).text();
  ok(ann.choice === 'yes' && /Your vote is recorded/.test(h) && !h.includes('value="no"'), 'voting again changes nothing, and the link no longer offers a ballot');
  nv = sent.length; await cast(sec.token, 'no'); ok(sent.length === nv + 1 && /^Voting complete: Ann Lee voted \(secret ballot\) \(1 of 1\)$/.test(sent[nv].subject) && sent[nv].html.includes('Recorded (secret ballot)') && sent[nv].html.includes('Yes 0, No 1'), 'a secret ballot notice names who voted but not which way; the last vote is marked complete');
  ok(sec.voted_at && sec.choice === null && T.vote_secret.length === 1 && T.vote_secret[0].choice === 'no' && !('member_name' in T.vote_secret[0]), 'a secret ballot stores the choice apart from the person');
  h = await (await get(B(7, v2, 'Dee', 'dee@board.com').token)).text(); ok(/secret ballot/.test(h), 'a secret ballot says so on the page');
  { const dee = T.vote_ballots.find((x) => x.member_name === 'Dee'); const eve = B('a', v2, 'Eve', 'eve@board.com'); nv = sent.length; await cast(dee.token, 'yes'); ok(/^Dee voted \(secret ballot\) \(2 of 3\)$/.test(sent[nv].subject) && /Totals stay sealed/.test(sent[nv].html) && !/Yes \d, No \d/.test(sent[nv].html), 'while a secret ballot is still open, notices never include the running totals'); T.vote_ballots.splice(T.vote_ballots.indexOf(eve), 1); }
  // attachments: shown on the ballot, opened only through a valid link
  T.vote_files.push({ id: U(8), vote_id: v1.id, name: 'Budget <2027>.pdf', path: `${v1.id}/abc-Budget-2027.pdf`, mime: 'application/pdf', size: 1572864, created_at: '1' }, { id: U(9), vote_id: v1.id, name: 'chart.png', path: `${v1.id}/def-chart.png`, mime: 'image/png', size: 20480, created_at: '2' }, { id: U(0), vote_id: v2.id, name: 'other.pdf', path: `${v2.id}/x-other.pdf`, mime: 'application/pdf', size: 10, created_at: '3' });
  h = await (await get(bo.token)).text();
  ok(h.includes(`/vote?t=${bo.token}&amp;f=${U(8)}`) && h.includes('Budget &lt;2027&gt;.pdf') && h.includes('PDF, 1.5 MB') && h.includes(`<img src="/vote?t=${bo.token}&amp;f=${U(9)}"`) && !h.includes('other.pdf') && !h.includes('abc-Budget'), 'attachments show on the ballot (images inline, files as links) without exposing where they are stored');
  res = await vp(new Request(`https://x/vote?t=${bo.token}&f=${U(8)}`));
  ok(res.status === 302 && /\/storage\/v1\/object\/sign\/board-files\/.+abc-Budget-2027\.pdf\?token=PASS$/.test(res.headers.get('location')) && res.headers.get('cache-control') === 'no-store', 'opening an attachment through a valid link hands over a short-lived pass to that one file');
  const n1 = signed.length; res = await vp(new Request(`https://x/vote?t=${bo.token}&f=${U(0)}`)); ok(res.status === 404 && signed.length === n1, 'a link cannot open a file that belongs to a different question');
  res = await vp(new Request(`https://x/vote?t=${U(9)}&f=${U(8)}`)); ok(res.status === 404 && signed.length === n1, 'a file cannot be opened without a valid voting link');
  // emailing the links: only the vote admin
  const adm = (await import('../functions/board-vote-admin.mjs')).default; const ad = (body, auth) => adm(new Request('https://x/', { method: 'POST', headers: auth ? { authorization: auth } : {}, body: JSON.stringify(body) }));
  ok((await ad({ action: 'send', vote_id: v1.id })).status === 403 && (await ad({ action: 'send', vote_id: v1.id }, 'Bearer staff-jwt')).status === 403, 'other staff, even owners, cannot send or reach board votes');
  let n0 = sent.length; r = await (await ad({ action: 'send', vote_id: v1.id }, 'Bearer phil-jwt')).json(); const mail = sent.slice(n0);
  ok(r.ok && r.sent === 1 && r.skipped.join() === 'Cy Dunn' && mail.length === 1 && mail[0].to[0] === 'bo@board.com' && mail[0].html.includes('/vote?t=' + bo.token) && !mail[0].html.includes(ann.token) && mail[0].html.includes('&lt;as presented&gt;') && bo.sent_at && !ann.sent_at,
    'links go only to members who have not voted, each with their own link; someone with no email is reported');
  n0 = sent.length; r = await (await ad({ action: 'send', vote_id: v1.id, ballot_ids: [bo.id] }, 'Bearer phil-jwt')).json(); ok(r.sent === 1 && /^Reminder: board vote needed/.test(sent[n0].subject), 'sending again is worded as a reminder');
  { const q = v1.question; v1.question = 'Line one\nline two?'; n0 = sent.length; await ad({ action: 'send', vote_id: v1.id, ballot_ids: [bo.id] }, 'Bearer phil-jwt'); ok(sent[n0] && !/[\r\n]/.test(sent[n0].subject) && /vote needed: Line one$/.test(sent[n0].subject) && !sent[n0].html.includes('line two'), 'a question pasted on several lines uses only its first line as the email subject and headline');
    h = await (await get(bo.token)).text(); ok(/<h1>Line one<\/h1>/.test(h) && /<div class="more"><p>line two\?<\/p><\/div>/.test(h), 'on the ballot the first line is the headline and the rest is normal text'); v1.question = q;
    globalThis.__resendFail = { status: 429, body: { message: 'You have reached your daily email sending quota' } }; r = await (await ad({ action: 'send', vote_id: v1.id, ballot_ids: [bo.id] }, 'Bearer phil-jwt')).json(); globalThis.__resendFail = null;
    ok(r.ok && r.sent === 0 && r.skipped.join() === 'Bo Ray' && /sending limit/.test(r.why), 'when the email service refuses, the screen is told why'); }
  v1.status = 'closed'; h = await (await get(bo.token)).text(); res = await cast(bo.token, 'yes');
  ok(/Voting has closed/.test(h) && !bo.voted_at && /Voting has closed/.test(await res.text()), 'once voting is closed, unused links cannot vote');
  ok(/Your vote is recorded/.test(await (await get(ann.token)).text()), 'someone who already voted still sees their confirmation after closing');
  r = await (await ad({ action: 'send', vote_id: v1.id }, 'Bearer phil-jwt')).json(); ok(!r.ok && /closed/.test(r.error), 'links are not emailed for a closed question');
  T.votes.length = 0; T.vote_ballots.length = 0; T.vote_secret.length = 0; T.vote_files.length = 0;
}
{ // Support Night volunteers: the team screen's server function and the public sign-up page
  const UU = (n) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
  const keepEv = [...T.events]; const keepSubs = [...T.submissions]; T.events.length = 0; T.submissions.length = 0;
  const far = (d) => new Date(Date.now() + d * 864e5).toISOString();
  const ev = { id: UU(1), kind: 'support_night', title: 'Christmas Support Night', starts_at: far(5), location: 'Called to Care, Plano' }; const ev2 = { id: UU(2), kind: 'support_night', title: 'Support Night', starts_at: far(40), location: 'Plano' };
  T.events.push(ev, ev2, { id: UU(3), kind: 'support_night', title: 'Old', starts_at: far(-20) }, { id: UU(4), kind: 'dinner', title: 'Dinner', starts_at: far(9) });
  T.submissions.push({ id: 's1', form: 'support', event_id: ev.id, status: 'New', created_at: far(-1), data: { children: [{ first: 'Kid One', age_group: 'Newborn-2 years' }, { first: 'Kid Two', age_group: '1st Grade - 5th Grade' }] } },
    { id: 's2', form: 'support', event_id: ev.id, status: 'Cancelled', created_at: far(-1), data: { children: [{ first: 'X', age_group: '3 years-5 years' }] } });
  const crew = (await import('../functions/night-crew.mjs')).default; const cw = (body, auth = 'Bearer staff-jwt') => crew(new Request('https://x/', { method: 'POST', headers: { authorization: auth }, body: JSON.stringify(body) }));
  ok((await cw({ action: 'summary', event_id: ev.id }, 'Bearer nobody')).status === 403, 'the volunteer team screen needs a signed-in staff member');
  r = await (await cw({ action: 'summary', event_id: ev.id }, 'Bearer viewer-jwt')).json();
  ok(r.ok && r.families === 1 && r.kids === 2 && r.groups[0].kids === 1 && r.texting === false && !JSON.stringify(r).includes('Kid One'), 'the summary gives family and age-group counts, never children\'s names');
  const A = { id: UU(5), event_id: ev.id, first_name: 'Ann', last_name: 'Lee', email: 'ann@x.com', phone: '(630) 555-0101', area: 'Babies', status: 'Confirmed', text_ok: true };
  const B = { id: UU(6), event_id: ev.id, first_name: 'Bo', last_name: 'Ray', email: '', phone: '(630) 555-0102', area: '', status: 'Signed up', text_ok: false };
  const C = { id: UU(7), event_id: ev2.id, first_name: 'Other', last_name: 'Night', email: 'other@x.com', phone: '', area: '', status: 'Confirmed', text_ok: false };
  T.night_volunteers.push(A, B, C);
  ok((await cw({ action: 'send', event_id: ev.id, channel: 'email', subject: 'Hi', body: 'Hello', ids: [A.id] }, 'Bearer viewer-jwt')).status === 403, 'view-only staff cannot send to the team');
  let n0 = sent.length; r = await (await cw({ action: 'send', event_id: ev.id, channel: 'email', subject: 'See you Thursday', body: 'Hi {first_name},\n\nDoors open at 6. <b>Thanks</b>', ids: [A.id, B.id, C.id] })).json();
  const em = sent[n0];
  ok(r.ok && r.sent === 1 && r.skipped.join() === 'Bo Ray' && sent.length === n0 + 1 && em.to[0] === 'ann@x.com' && em.subject === 'See you Thursday' && em.html.includes('Hi Ann,') && em.html.includes('&lt;b&gt;Thanks') && em.html.includes('Your spot: <b>Babies</b>') && em.reply_to === 'mattie@x.com',
    'an email to the team goes only to that night\'s volunteers with an email, with their name and area, and replies go to the sender');
  ok(T.night_messages.length === 1 && T.night_messages[0].sent === 1 && T.night_messages[0].sent_by === 'Mattie Patrick' && T.night_messages[0].channel === 'email', 'what was sent is kept on record');
  r = await (await cw({ action: 'send', event_id: ev.id, channel: 'text', body: 'Reminder', ids: [A.id] })).json(); ok(!r.ok && /not switched on/.test(r.error) && !texts.length, 'texting stays off until a texting account is connected');
  process.env.TWILIO_ACCOUNT_SID = 'ACtest'; process.env.TWILIO_AUTH_TOKEN = 'tok'; process.env.TWILIO_FROM = '+16305559999';
  r = await (await cw({ action: 'send', event_id: ev.id, channel: 'text', body: 'Hi {first_name}, see you at 6!', ids: [A.id, B.id] })).json();
  ok(r.ok && r.sent === 1 && r.skipped.join() === 'Bo Ray' && texts.length === 1 && texts[0].to === '+16305550101' && texts[0].from === '+16305559999' && /^Hi Ann, see you at 6!/.test(texts[0].body) && /Reply STOP to opt out\.$/.test(texts[0].body) && texts[0].auth.startsWith('Basic '),
    'once connected, texts go only to people who said yes to texts, with the opt-out line');
  ok((await (await cw({ action: 'summary', event_id: ev.id })).json()).texting === true, 'and the screen is told texting is on');
  delete process.env.TWILIO_ACCOUNT_SID; delete process.env.TWILIO_AUTH_TOKEN; delete process.env.TWILIO_FROM;
  r = await (await cw({ action: 'link', id: A.id })).json(); const ac = T.contacts.find((c) => c.email === 'ann@x.com');
  ok(r.ok && ac && A.contact_id === ac.id && ac.tags.includes('Support Night Volunteer'), 'a volunteer with an email is filed under Contacts in the Support Night Volunteer segment');
  r = await (await cw({ action: 'link', id: B.id })).json(); ok(r.ok && r.contact_id === null && !B.contact_id, 'a volunteer with no email is not guessed at');

  const signup = (await import('../functions/night-signup.mjs')).default;
  let h = await (await signup(new Request('https://x/serve'))).text();
  ok((h.match(/name="event_id"/g) || []).length === 2 && h.includes('Christmas Support Night') && !h.includes('Old') && h.includes('<option >Babies</option>') && h.includes('Reply STOP'), 'the sign-up page lists only upcoming Support Nights and the areas');
  const sg = (o) => signup(new Request('https://x/serve', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ts: String(Date.now() - 9000), ...o }).toString() }));
  let res = await sg({ event_id: ev.id, first_name: 'Cy', last_name: 'Dunn', email: 'not-an-email', phone: '630 555 0103' }); h = await res.text();
  ok(res.status === 400 && h.includes('does not look right') && h.includes('value="Cy"') && T.night_volunteers.length === 3, 'a bad email is sent back with their answers kept');
  n0 = sent.length; res = await sg({ event_id: ev.id, first_name: 'Cy', last_name: 'Dunn', email: 'Cy@X.com', phone: '630 555 0103', area: 'Toddlers', text_ok: '1' }); h = await res.text();
  const cy = T.night_volunteers.find((v) => v.email === 'cy@x.com'); const cc = T.contacts.find((c) => c.email === 'cy@x.com');
  ok(res.status === 200 && h.includes('Thank you, Cy') && cy && cy.event_id === ev.id && cy.status === 'Signed up' && cy.area === '' && cy.text_ok === true && cy.phone === '(630) 555-0103' && /Toddlers/.test(cy.notes) && cc && cy.contact_id === cc.id && cc.tags.includes('Support Night Volunteer'),
    'a sign-up lands on that night as "Signed up", unassigned, with their preference in the notes');
  ok(sent.slice(n0).some((e) => e.to[0] === 'cy@x.com' && /signed up to serve/.test(e.subject)) && sent.slice(n0).some((e) => e.to[0] === 'mattieellapatrick@gmail.com' && /New Support Night volunteer: Cy Dunn/.test(e.subject) && e.reply_to === 'cy@x.com'), 'the volunteer is thanked and the volunteer leader is told');
  n0 = sent.length; await sg({ event_id: ev.id, first_name: 'Cy', last_name: 'Dunn', email: 'cy@x.com', phone: '630 555 0103' });
  ok(T.night_volunteers.filter((v) => v.email === 'cy@x.com').length === 1 && !sent.slice(n0).some((e) => /New Support Night volunteer/.test(e.subject)), 'signing up twice for the same night does not duplicate them or alert twice');
  const before = T.night_volunteers.length; res = await sg({ event_id: ev.id, first_name: 'Bot', last_name: 'Bot', email: 'bot@x.com', phone: '6305550104', company: 'Spam Inc' });
  ok(res.status === 200 && T.night_volunteers.length === before, 'a robot that fills the hidden box is quietly ignored');
  T.events.length = 0; T.events.push(...keepEv); T.submissions.length = 0; T.submissions.push(...keepSubs); T.night_volunteers.length = 0; T.night_messages.length = 0;
}
{ // Foster parent email signup (replaces the Flodesk page)
  const n0 = sent.length;
  r = await (await post(submit, { form: 'emaillist', data: { first_name: 'Fay', last_name: 'Parent', email: 'fay@x.com', segment: 'Foster Parents' } })).json();
  let c = T.contacts.find((x) => x.email === 'fay@x.com');
  ok(r.ok && c && c.tags.includes('Foster Parents') && !c.tags.includes('Newsletter'), 'the foster parent signup joins the Foster Parents segment only');
  ok(sent.slice(n0).some((e) => e.to[0] === 'fay@x.com' && /foster parent email list/.test(e.subject)), 'and sends a foster-parent welcome');
  r = await (await post(submit, { form: 'emaillist', data: { first_name: 'Sly', email: 'sly@x.com', segment: 'Made Up Segment' } })).json();
  c = T.contacts.find((x) => x.email === 'sly@x.com'); ok(r.ok && c.tags.includes('Newsletter') && !c.tags.includes('Made Up Segment'), 'a made-up segment name from the website is ignored');
}
{ // The dinner year follows the Events list, not a fixed number in the code
  const lib = await import('../functions/_lib.mjs'); const keepEv = [...T.events]; const yr = async () => { lib._resetDinnerYear(); return lib.dinnerYear(); };
  const soon = (d) => new Date(Date.now() + d * 864e5).toISOString();
  ok(await yr() === 2027, 'with no dinner on the calendar the year stays 2027');
  T.events.push({ id: 'd27', kind: 'dinner', starts_at: soon(-30) });
  T.events.push({ id: 'd28', kind: 'dinner', starts_at: '2028-03-11T23:00:00Z' }, { id: 'd29', kind: 'dinner', starts_at: '2029-03-10T23:00:00Z' });
  ok(await yr() === 2028, 'the next upcoming dinner sets the year (not a later one, not a past one)');
  r = await (await post(checkout, { kind: 'sponsorship', item: 'ruby', provider: 'stripe', contact: { first: 'Yr', last: 'Test', email: 'yr@x.com', street: '1 Main St', city: 'Plano', state: 'IL', zip: '60545' }, display_name: 'Yr Co' })).json();
  const pay = T.payments[T.payments.length - 1];
  ok(/^2028 Charity Dinner: Ruby Sponsor/.test(pay.description), 'a sponsorship bought on the website is for the next dinner');
  T.events.splice(T.events.findIndex((e) => e.id === 'd28'), 1); T.events.splice(T.events.findIndex((e) => e.id === 'd29'), 1);
  ok(await yr() === 2027, 'after a dinner is over, the year stays put until the next dinner is added');
  T.payments.splice(T.payments.indexOf(pay), 1); T.events.length = 0; T.events.push(...keepEv); lib._resetDinnerYear();
}
{ const rep = await import('../functions/support-report.mjs'); const keep = { ev: [...T.events], sub: [...T.submissions], set: [...T.settings] };
  const now = new Date('2026-11-25T13:00:00Z');   // Wednesday, 7 AM in Illinois
  const ev = { id: uid(), kind: 'support_night', title: 'Support Night', starts_at: '2026-12-04T00:30:00Z', location: 'Called to Care, Plano' };   // Thursday Dec 3, 6:30 PM
  const later = { id: uid(), kind: 'support_night', title: 'Support Night', starts_at: '2027-01-15T00:30:00Z', location: 'Called to Care, Plano' };
  T.events.length = 0; T.events.push(ev, later, { id: uid(), kind: 'support_night', starts_at: '2026-11-13T00:30:00Z' });
  const reg = (kids, extra = {}) => T.submissions.push({ id: uid(), form: 'support', event_id: ev.id, status: 'New', created_at: '2026-11-10T12:00:00Z', data: { first_name: 'Secret', last_name: 'Name', email: 'mom@x.com', children: kids.map(([first, age_group]) => ({ first, age_group })) }, ...extra });
  T.submissions.length = 0;
  reg([['Ava', 'Newborn-2 years'], ['Ben', '3 years-5 years'], ['Cy', '3 years-5 years']]); reg([['Dee', '1st Grade - 5th Grade']], { created_at: '2026-11-22T12:00:00Z' }); reg([]); reg([['Eli', '']]);
  const named = (i, f, l) => { T.submissions[i].data.first_name = f; T.submissions[i].data.last_name = l; }; named(0, 'Zoe', 'Young'); named(1, 'Amy', 'Baker'); named(2, 'Bea', 'adams'); named(3, 'Cat', 'Baker');
  reg([['Gone', 'Newborn-2 years']], { status: 'Cancelled' }); T.submissions[4].data.first_name = 'Quit'; T.submissions[4].data.last_name = 'Person'; T.submissions.push({ id: uid(), form: 'contact', event_id: ev.id, status: 'New', created_at: '2026-11-28T12:00:00Z', data: {} });
  T.settings.push({ key: 'childcare_ratios', value: [1, 2, 4] });
  const t = rep.tally(T.submissions.filter((x) => x.form === 'support'), [1, 2, 4], now);
  ok(t.moms === 4 && t.kids === 5 && t.cancelled === 1 && t.fresh === 1, 'counts moms and kids, leaving out cancellations');
  ok(JSON.stringify(t.groups.map((g) => [g.label, g.kids, g.volunteers])) === JSON.stringify([['Newborn–2 years', 1, 1], ['3–5 years', 2, 1], ['1st–5th grade', 1, 1], ['Age not given', 1, 1]]) && t.volunteers === 4, 'kids are broken down by age group, with childcare volunteers from the Settings ratios');
  const n0 = sent.length; r = await rep.run(now); const mine = sent.slice(n0);
  ok(r.sent === 4 && mine.map((m) => m.to[0]).sort().join() === 'jen@wearecalledtocare.com,mattieellapatrick@gmail.com,phil@wearecalledtocare.com,shari@wearecalledtocare.com', 'goes to Shari, Mattie, Phil and Jen');
  ok(mine[0].subject === 'Support Night December 3: 4 moms, 5 kids' && mine[0].html.includes('Thursday, December 3') && mine[0].html.includes('8 days away'), 'subject and date are for the next Support Night');
  const h = mine[0].html; const order = ['Bea adams', 'Amy Baker', 'Cat Baker', 'Zoe Young'].map((n) => h.indexOf(n));
  ok(order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1])) && !h.includes('Quit Person'), 'lists who is registered, by last name, without anyone who cancelled');
  ok(h.includes('3: Newborn–2 years, 2 × 3–5 years') && h.includes('1: age not given') && !h.includes('Ava') && !h.includes('Cy') && !h.includes('mom@x.com'), 'each mom shows how many kids and their age groups, never the children\'s names or her email');
  ok(!h.includes('January 14'), 'a later night with nobody signed up is left off');
  T.settings.push({ key: 'support_report_names', value: false }); const q0 = sent.length; await rep.run(now); const off = sent[q0].html;
  ok(!off.includes('Zoe Young') && !off.includes('Who is registered') && off.includes('See Who Is Registered') && off.includes('Names are kept in the admin') && off.includes('Moms registered'), 'with the list switched off in Settings, it goes back to numbers and the button');
  T.settings.pop();
  const at = (iso) => rep.run(new Date(iso), true).then((x) => x.sent);
  ok(await at('2026-11-25T13:00:00Z') === 4 && await at('2026-11-27T13:00:00Z') === 4, 'sends Wednesday and Friday at 7 AM');
  ok(await at('2026-11-25T12:00:00Z') === 0 && await at('2026-11-25T14:00:00Z') === 0 && await at('2026-11-24T13:00:00Z') === 0, 'not at 6 AM or 8 AM, and not on other days');
  ok(await at('2026-07-01T12:00:00Z') === 4 && await at('2026-07-01T13:00:00Z') === 0, 'still 7 AM after the clocks change for summer');
  ok(await at('2026-11-26T13:00:00Z') === 0, 'a Thursday with no Support Night sends nothing');
  const n3 = sent.length; ok(await at('2026-12-03T13:00:00Z') === 4 && sent[n3].html.includes('Support Night is tonight') && sent[n3].html.includes('(tonight)'), 'the Thursday of Support Night sends the final numbers that morning');
  ok(await at('2026-12-04T13:00:00Z') === 0 || !sent[sent.length - 1].html.includes('December 3'), 'the Friday after reports the next Support Night, not the one that just happened');
  T.settings.push({ key: 'support_report_email', value: ['wendy@wearecalledtocare.com', 'not an email'] }); const n1 = sent.length; r = await rep.run(now);
  ok(r.sent === 1 && sent[n1].to[0] === 'wendy@wearecalledtocare.com', 'the list of who gets it can be changed in Settings');
  T.events.length = 0; const n2 = sent.length; r = await rep.run(now); ok(r.sent === 0 && sent.length === n2, 'nothing is sent when no Support Night is on the calendar');

  T.events.length = 0; T.events.push(...keep.ev); T.submissions.length = 0; T.submissions.push(...keep.sub); T.settings.length = 0; T.settings.push(...keep.set); }
console.log('email list');
{ const send = (await import('../functions/email-send.mjs')).default; const unsub = (await import('../functions/unsubscribe.mjs')).default;
  const hook = await import('../functions/resend-webhook.mjs');
  const epost = (body, staff = true) => send(new Request('https://x/', { method: 'POST', body: JSON.stringify(body), headers: staff ? { authorization: 'Bearer staff-jwt' } : {} }));
  T.contacts.length = 0;
  const mk = (email, first, tags, extra = {}) => { const c = { id: uid(), email, first_name: first, tags, email_ok: true, do_not_email: false, do_not_email_reason: '', unsub_token: uid(), ...extra }; T.contacts.push(c); return c; };
  const amy = mk('amy@x.com', 'Amy Jo', ['Foster Parents']), ben = mk('ben@x.com', '', ['Foster Parents', 'Volunteer']); mk('cat@x.com', 'Cat', ['Volunteer']);
  mk('gone@x.com', 'Gone', ['Foster Parents'], { do_not_email: true, do_not_email_reason: 'Unsubscribed', email_ok: false }); mk('reject@x.com', 'Rex', ['Foster Parents']);
  const html = '<p>Hi {{first_name}},</p><p>News for you & yours.</p><a href="{{unsubscribe_url}}">Unsubscribe</a>' + ' '.repeat(40);
  const camp = { id: uid(), name: 'Support Night', subject: 'Support Night, {{first_name}}', html, reply_to: 'jen@wearecalledtocare.com', audience: { mode: 'tags', tags: ['Foster Parents'], skip: [] }, status: 'draft', total: 0, sent: 0, failed: 0 };
  T.email_campaigns.push(camp);
  r = await epost({ action: 'start', id: camp.id }, false); ok(r.status === 403, 'only signed-in staff with edit access can send');
  const before = sent.length;
  r = await (await epost({ action: 'test', subject: camp.subject, html, to: ['phil@x.com', 'not-an-email'], first_name: 'Phil' })).json();
  const test = sent[sent.length - 1];
  ok(r.ok && r.sent === 1 && sent.length === before + 1 && test.subject === '[Test] Support Night, Phil' && test.html.includes('Hi Phil,') && !test.html.includes('{{'), 'test email goes only to the address typed, with the name filled in');
  r = await (await epost({ action: 'start', id: camp.id })).json();
  ok(r.ok && r.total === 3 && camp.status === 'sending' && !T.email_sends.some((x) => x.email === 'gone@x.com' || x.email === 'cat@x.com'), 'audience is the chosen tag, minus anyone unsubscribed');
  r = await (await epost({ action: 'start', id: camp.id })).json(); ok(r.total === 3 && T.email_sends.length === 3, 'pressing Send twice does not line people up twice');
  const b0 = sent.length;
  r = await (await epost({ action: 'batch', id: camp.id })).json();
  const toAmy = sent.find((e, i) => i >= b0 && e.to[0] === 'amy@x.com'), toBen = sent.find((e, i) => i >= b0 && e.to[0] === 'ben@x.com');
  ok(r.done && r.sent === 2 && r.failed === 1 && camp.status === 'sent', 'everyone is sent to; the one address the mail service rejects is marked failed, not the whole group');
  ok(toAmy.subject === 'Support Night, Amy' && toAmy.html.includes('Hi Amy,') && toBen.html.includes('Hi Friend,') && toAmy.reply_to === 'jen@wearecalledtocare.com', 'each email is personal: first name, or "Friend" when we have none');
  ok(toAmy.html.includes(`https://example.org/unsubscribe?t=${amy.unsub_token}`) && toAmy.headers['List-Unsubscribe'] === `<https://example.org/unsubscribe?t=${amy.unsub_token}>` && toAmy.headers['List-Unsubscribe-Post'] === 'List-Unsubscribe=One-Click' && !toBen.html.includes(amy.unsub_token), 'every email carries that person\'s own unsubscribe link');
  ok(T.email_sends.find((x) => x.email === 'amy@x.com').provider_id && T.email_sends.find((x) => x.email === 'reject@x.com').status === 'failed', 'each send is recorded');
  const n = sent.length; r = await (await epost({ action: 'batch', id: camp.id })).json(); ok(r.done && sent.length === n, 'a finished email cannot be sent again');

  const camp2 = { ...camp, id: uid(), audience: { mode: 'all' }, status: 'draft', total: 0, sent: 0, failed: 0 }; T.email_campaigns.push(camp2);
  await epost({ action: 'start', id: camp2.id }); resendMode = 'quota';
  r = await (await epost({ action: 'batch', id: camp2.id })).json();
  ok(!r.done && /limit/i.test(r.stop) && r.left === 4 && T.email_sends.filter((x) => x.campaign_id === camp2.id).every((x) => x.status === 'queued'), 'when the mail service hits its limit, sending pauses and nobody is lost');
  resendMode = ''; r = await (await epost({ action: 'cancel', id: camp2.id })).json();
  ok(camp2.status === 'canceled' && !T.email_sends.some((x) => x.campaign_id === camp2.id), 'a send under way can be stopped');
  const camp3 = { ...camp, id: uid(), html: '<p>No link</p>', status: 'draft' }; T.email_campaigns.push(camp3);
  r = await epost({ action: 'start', id: camp3.id }); ok(r.status === 400 && camp3.status === 'draft', 'an email without an unsubscribe link is refused');

  // Scheduled sending
  const sched = await import('../functions/email-scheduled.mjs');
  const camp4 = { ...camp, id: uid(), name: 'Later', audience: { mode: 'tags', tags: ['Volunteer'], skip: [] }, status: 'draft', total: 0, sent: 0, failed: 0, scheduled_at: null }; T.email_campaigns.push(camp4);
  const soon = new Date(Date.now() + 3600e3).toISOString();
  r = await epost({ action: 'schedule', id: camp4.id, at: soon }, false); ok(r.status === 403 && !camp4.scheduled_at, 'only staff with edit access can schedule an email');
  r = await epost({ action: 'schedule', id: camp4.id, at: new Date(Date.now() - 60e3).toISOString() }); ok(r.status === 400 && !camp4.scheduled_at, 'an email cannot be scheduled for a time that has passed');
  r = await epost({ action: 'schedule', id: camp3.id, at: soon }); ok(r.status === 400, 'an email without an unsubscribe link cannot be scheduled');
  r = await epost({ action: 'schedule', id: camp.id, at: soon }); ok(r.status === 400, 'an email that already went out cannot be scheduled');
  r = await (await epost({ action: 'schedule', id: camp4.id, at: soon })).json(); ok(r.ok && camp4.scheduled_at === soon && camp4.status === 'draft', 'a draft can be scheduled for later');
  let n0 = sent.length; let out = await sched.run(new Date()); ok(!out.length && sent.length === n0 && camp4.status === 'draft', 'nothing is sent before the scheduled time');
  r = await (await epost({ action: 'unschedule', id: camp4.id })).json(); out = await sched.run(new Date(Date.now() + 2 * 3600e3));
  ok(r.ok && camp4.scheduled_at === null && !out.length && sent.length === n0, 'a canceled schedule sends nothing');
  await epost({ action: 'schedule', id: camp4.id, at: soon }); const late = mk('late@x.com', 'Late', ['Volunteer']);
  out = await sched.run(new Date(Date.now() + 2 * 3600e3)); const got = sent.slice(n0).map((e) => [].concat(e.to)[0]);
  ok(camp4.status === 'sent' && out[0].sent === got.length && got.includes('cat@x.com') && got.includes('late@x.com') && !got.includes('gone@x.com'), 'at the scheduled time the email sends by itself, including people added to the segment since');
  n0 = sent.length; out = await sched.run(new Date(Date.now() + 3 * 3600e3)); ok(!out.length && sent.length === n0, 'a scheduled email is only ever sent once');
  const camp5 = { ...camp4, id: uid(), status: 'draft', total: 0, sent: 0, failed: 0, scheduled_at: null }; T.email_campaigns.push(camp5); await epost({ action: 'schedule', id: camp5.id, at: soon });
  resendMode = 'quota'; out = await sched.run(new Date(Date.now() + 2 * 3600e3)); resendMode = '';
  ok(out[0].stopped && camp5.scheduled_at === null && camp5.status === 'sending' && T.email_sends.filter((x) => x.campaign_id === camp5.id).every((x) => x.status === 'queued'), 'if the mail service stops a scheduled send, it waits for staff instead of retrying forever');
  await epost({ action: 'cancel', id: camp5.id }); T.contacts.splice(T.contacts.indexOf(late), 1);

  const page = (method, t, body) => unsub(new Request(`https://example.org/unsubscribe?t=${t}`, { method, body, headers: body ? { 'content-type': 'application/x-www-form-urlencoded' } : {} }));
  r = await page('GET', amy.unsub_token); let txt = await r.text();
  ok(r.status === 200 && txt.includes('amy@x.com') && /Yes, unsubscribe me/.test(txt) && !amy.do_not_email, 'opening the unsubscribe link asks first (mail scanners cannot unsubscribe anyone)');
  r = await page('POST', amy.unsub_token, 'List-Unsubscribe=One-Click'); txt = await r.text();
  ok(amy.do_not_email && amy.do_not_email_reason === 'Unsubscribed' && amy.email_ok === false && /unsubscribed/i.test(txt), 'confirming (or one-click in Gmail) unsubscribes');
  r = await page('POST', amy.unsub_token, 'again=1'); ok(!amy.do_not_email && amy.email_ok === true, 'someone who unsubscribed by mistake can put themselves back');
  ben.do_not_email = true; ben.do_not_email_reason = 'Bounced'; await page('POST', ben.unsub_token, 'again=1'); ok(ben.do_not_email, 'a bounced address cannot switch itself back on');
  r = await page('GET', 'nope'); ok(r.status === 404, 'a broken unsubscribe link shows a helpful page');

  process.env.RESEND_WEBHOOK_SECRET = 'whsec_' + Buffer.from('shhh-secret').toString('base64');
  const hpost = (ev, good = true) => { const body = JSON.stringify(ev), id = 'msg_1', ts = String(Math.floor(Date.now() / 1000));
    const sg = crypto.createHmac('sha256', Buffer.from('shhh-secret')).update(`${id}.${ts}.${body}`).digest('base64');
    return hook.default(new Request('https://x/', { method: 'POST', body, headers: { 'svix-id': id, 'svix-timestamp': ts, 'svix-signature': good ? `v1,${sg}` : 'v1,AAAA' } })); };
  const pid = T.email_sends.find((x) => x.email === 'amy@x.com').provider_id;
  r = await hpost({ type: 'email.bounced', data: { to: ['amy@x.com'], email_id: pid, bounce: { type: 'Permanent' } } }, false); ok(r.status === 401 && !amy.do_not_email, 'a forged bounce notice is refused');
  r = await hpost({ type: 'email.bounced', data: { to: ['Amy@X.com'], email_id: pid, bounce: { type: 'Permanent' } } });
  ok(r.status === 200 && amy.do_not_email && amy.do_not_email_reason === 'Bounced' && T.email_sends.find((x) => x.provider_id === pid).status === 'failed', 'a bounced address is marked Do Not Email');
  const cat = T.contacts.find((c) => c.email === 'cat@x.com'); await hpost({ type: 'email.complained', data: { to: ['cat@x.com'] } }); ok(cat.do_not_email_reason === 'Marked as spam', 'a spam complaint is marked Do Not Email');
  const rex = T.contacts.find((c) => c.email === 'reject@x.com'); await hpost({ type: 'email.bounced', data: { to: ['reject@x.com'], bounce: { type: 'Transient' } } }); ok(!rex.do_not_email, 'a temporary bounce (full inbox) changes nothing'); }
console.log('pages');
{ // Every page's own code must at least parse: one stray apostrophe stops a whole page from working.
  const fs = await import('node:fs'); const vm = await import('node:vm'); const root = new URL('../../', import.meta.url);
  for (const file of ['index.html', 'admin/index.html', 'auction/index.html', 'auction/reveal.html']) {
    const html = fs.readFileSync(new URL(file, root), 'utf8'); let bad = '';
    for (const m of html.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*type="(?:application\/(?:ld\+)?json|text\/template)")[^>]*>([\s\S]*?)<\/script>/g)) {
      try { new vm.Script(m[1]); } catch (e) { bad = `${e.message} near: ${String(e.stack).split('\n')[1] || ''}`.slice(0, 200); break; } }
    ok(!bad, `${file}: the page's code has no typos that would stop it${bad ? ' (' + bad + ')' : ''}`);
  }
  let bad = ''; try { new vm.Script(fs.readFileSync(new URL('admin/email.js', root), 'utf8')); } catch (e) { bad = e.message; }
  ok(fs.existsSync(new URL('admin/vendor/html2canvas.min.js', root)) && fs.existsSync(new URL('admin/vendor/jspdf.umd.min.js', root)) && fs.existsSync(new URL('assets/shade-project-logo.png', root)) && fs.existsSync(new URL('assets/logo-navy.png', root)), 'files the emails and newsletter PDF need are in place');
  ok(!bad, 'admin/email.js parses');
  let bad2 = ''; try { new vm.Script(fs.readFileSync(new URL('admin/seating.js', root), 'utf8')); } catch (e) { bad2 = e.message; }
  ok(!bad2 && fs.readFileSync(new URL('admin/index.html', root), 'utf8').includes('seating.js?v=3'), 'admin/seating.js parses and is loaded by the admin'); }
{ // Basket Tracker: website baskets and other baskets in one list, with a committee member and a collected flag, and a Google Sheet feed
  const bt = (await import('../functions/basket-tracker.mjs')).default;
  const call = async (b, auth = 'Bearer staff-jwt') => { const x = await bt(new Request('https://x/', { method: 'POST', headers: { authorization: auth }, body: JSON.stringify(b) })); return { status: x.status, ...(await x.json()) }; };
  const b0 = T.baskets.length, c0 = T.contacts.length;
  const donor = { id: uid(), first_name: 'Dana', last_name: 'Donor', email: 'dana@x.com', phone: '(630) 555-0101', tags: [] }; T.contacts.push(donor, { id: uid(), first_name: 'Wendy', last_name: 'Chair', email: 'w@x.com', tags: ['Charity Dinner Committee'] }, { id: uid(), first_name: 'Not', last_name: 'OnIt', email: 'n@x.com', tags: ['Volunteer'] });
  const open = { id: uid(), title: 'Movie Night', description: 'Popcorn', cost: 75, active: true, unlisted: false, sort: 1, claimed_at: null, claim_kind: '', received_at: null, committee_member: '', track_notes: '' };
  const filled = { id: uid(), title: 'Coffee Basket', description: '', cost: 60, active: true, unlisted: false, sort: 2, claimed_at: '2026-12-08T19:00:00Z', claimed_contact: donor.id, claimed_name: 'The Donors', claim_kind: 'fill', received_at: null, committee_member: '', track_notes: '' };
  const off = { id: uid(), title: 'Retired', cost: 10, active: false, sort: 3, claimed_at: null };
  T.baskets.push(open, filled, off);
  ok((await call({ action: 'list' }, 'Bearer nobody')).status === 403, 'the Basket Tracker needs a staff sign-in');
  let o = await call({ action: 'list' }, 'Bearer viewer-jwt'); const mine = (r) => r.rows.filter((x) => [open.id, filled.id, off.id].includes(x.id));
  ok(o.ok && !o.canEdit && mine(o).length === 2 && mine(o)[0].status === 'Not claimed yet' && mine(o)[1].status === 'Claimed: donor is filling it' && mine(o)[1].donor_name === 'Dana Donor' && /dana@x.com/.test(mine(o)[1].donor_contact) && o.committee.includes('Wendy Chair') && !o.committee.includes('Not OnIt'),
    'it lists the website baskets with who claimed each one, and offers the dinner committee as the people responsible');
  ok((await call({ action: 'track', id: filled.id, committee_member: 'Wendy Chair' }, 'Bearer viewer-jwt')).status === 403 && filled.committee_member === '', 'changing the tracker needs edit access');
  o = await call({ action: 'track', id: filled.id, committee_member: 'Wendy Chair', notes: 'Picking up Friday' }); ok(o.ok && filled.committee_member === 'Wendy Chair' && filled.track_notes === 'Picking up Friday' && filled.claimed_at && filled.title === 'Coffee Basket', 'a committee member and a note can be put on a website basket without touching the basket itself');
  o = await call({ action: 'track', id: filled.id, collected: true }); const when = filled.received_at; const o2 = await call({ action: 'track', id: filled.id, collected: true });
  ok(o.ok && when && filled.received_at === when && mine(o2)[1].collected, 'a claimed basket can be marked collected (the same flag Donor Baskets shows)');
  ok((await call({ action: 'track', id: open.id, collected: true })).status === 400 && !open.received_at, 'a basket nobody has claimed cannot be marked collected');
  o = await call({ action: 'track', id: filled.id, collected: false }); ok(o.ok && filled.received_at === null, 'collected can be undone');
  ok((await call({ action: 'save', title: '' })).status === 400 && (await call({ action: 'save', title: 'X', est_value: 'lots' })).status === 400, 'another basket needs a name and a sensible value');
  o = await call({ action: 'save', title: 'Golf Foursome', description: 'Four rounds', donor_name: 'Whitetail Ridge', donor_contact: '630-555-0199', est_value: 400, committee_member: 'Wendy Chair', collected: false, notes: '' });
  const ex = T.basket_extras[0]; ok(o.ok && ex.title === 'Golf Foursome' && ex.year === o.year && ex.donor_name === 'Whitetail Ridge' && Number(ex.est_value) === 400 && ex.received_at === null && o.rows.some((r) => r.id === ex.id && r.source === 'other' && r.status === 'Committed'), 'a basket that is not on the website can be added');
  o = await call({ action: 'save', id: ex.id, title: 'Golf Foursome', description: 'Four rounds', donor_name: 'Whitetail Ridge GC', donor_contact: '630-555-0199', est_value: 400, committee_member: 'Wendy Chair', collected: true }); ok(o.ok && ex.donor_name === 'Whitetail Ridge GC' && ex.received_at && T.basket_extras.length === 1, 'and changed, and marked collected');
  const sh = await call({ action: 'sheet' }); const get = async (u) => { const x = await bt(new Request(u)); return { status: x.status, text: await x.text() }; };
  const csv = await get(sh.url); const bad = await get(sh.url.replace(/k=.*/, 'k=nope'));
  ok(sh.ok && csv.status === 200 && bad.status === 404 && /^Basket,List,Status,Donated By/.test(csv.text) && /Coffee Basket,Website list,Claimed: donor is filling it,Dana Donor/.test(csv.text) && /Golf Foursome,Other basket,Committed,Whitetail Ridge GC,630-555-0199,Wendy Chair,Yes,[0-9/]+,400,Four rounds/.test(csv.text) && /Movie Night,Website list,Not claimed yet/.test(csv.text) && !/Retired/.test(csv.text),
    'the Google Sheet address serves the whole list, and only with its private key');
  ex.notes = '=HYPERLINK("http://bad")'; ok(/'=HYPERLINK/.test((await get(sh.url)).text), 'text that a spreadsheet would run as a formula is made plain');
  const nw = await call({ action: 'sheet-new' }); ok(nw.url !== sh.url && (await get(sh.url)).status === 404 && (await get(nw.url)).status === 200, 'a new sheet link switches the old one off');
  o = await call({ action: 'delete', id: ex.id }); ok(o.ok && T.basket_extras.length === 0 && (await call({ action: 'delete', id: filled.id })).ok && T.baskets.includes(filled), 'another basket can be removed; website baskets are never deleted from here');
  { // the private team form: add a basket with no dashboard login
    const bf = (await import('../functions/basket-form.mjs')).default; const fl = await call({ action: 'form-link' });
    const send = async (u, fields) => { const x = await bf(new Request(u, fields ? { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString() } : {})); return { status: x.status, html: await x.text() }; };
    ok((await call({ action: 'form-link' }, 'Bearer viewer-jwt')).status === 403 && /\/basketform$/.test(fl.url) && fl.on === true, 'staff with edit access can get the simple team form address');
    T.contacts.push({ id: uid(), first_name: 'Donna, Kris, Amanda,', last_name: 'Denise Example', email: 'group@x.com', tags: ['Charity Dinner Committee'] }); filled.committee_member = 'Ann & Bob';
    let pg = await send(fl.url); const lst0 = await call({ action: 'list' });
    ok(pg.status === 200 && /Add a <i>donated basket<\/i>/.test(pg.html) && /<option value="Wendy Chair">/.test(pg.html) && /action="\/basketform"/.test(pg.html) && !/Dana Donor|Coffee Basket|dana@x.com/.test(pg.html), 'the form opens at its simple address and shows nothing from the tracker');
    ok(!/Donna, Kris/.test(pg.html) && lst0.committee.includes('Wendy Chair') && !lst0.committee.some((n) => /Donna/.test(n)), 'an entry that lists several people at once is not offered as a name to pick');
    filled.committee_member = 'Wendy Chair';
    pg = await send(fl.url, { your_name: 'Terry Team', title: '', donor_name: 'Acme' }); ok(pg.status === 200 && /Please fill in your name/.test(pg.html) && /value="Terry Team"/.test(pg.html) && T.basket_extras.length === 0, 'a missing answer sends them back to the form with what they typed');
    pg = await send(fl.url, { your_name: 'Terry Team', title: 'Tool Set', donor_name: 'Acme', est_value: 'a lot' }); ok(/estimated value as a number/.test(pg.html) && T.basket_extras.length === 0, 'the value has to be a number');
    const n0 = sent.length; pg = await send(fl.url, { your_name: 'Terry Team', title: 'Tool <b>Set</b>', description: 'Drill and bits', donor_name: 'Acme Hardware', donor_contact: '630-555-0142', est_value: '$1,250', collected: 'yes', notes: 'In my garage' });
    const nb = T.basket_extras[0]; const al = sent.slice(n0);
    ok(pg.status === 200 && /Thank you!/.test(pg.html) && /Tool &lt;b&gt;Set&lt;\/b&gt;/.test(pg.html) && nb.title === 'Tool <b>Set</b>' && nb.committee_member === 'Terry Team' && nb.donor_name === 'Acme Hardware' && Number(nb.est_value) === 1250 && nb.received_at && nb.created_by === 'Team form: Terry Team' && nb.year === o.year,
      'a team member can add a basket through the form');
    ok(al.some((m) => /New auction basket: Tool/.test(m.subject) && /Terry Team/.test(m.html)) && al.some((m) => [].concat(m.to)[0] === 'wendy@wearecalledtocare.com'), 'staff and the dinner contact are told about it');
    const lst = await call({ action: 'list' }); ok(lst.rows.some((r) => r.id === nb.id && r.source === 'other' && r.via_form && r.collected && r.committee_member === 'Terry Team'), 'it shows in the Basket Tracker as an Other basket added through the form');
    pg = await send(fl.url, { your_name: 'Bot', title: 'Spam', donor_name: 'Spam', website: 'http://x' }); ok(/Thank you!/.test(pg.html) && T.basket_extras.length === 1, 'a bot filling the hidden box adds nothing');
    const off = await call({ action: 'form-toggle', on: false }); const shut = await send(fl.url); const shut2 = await send(fl.url, { your_name: 'Terry Team', title: 'Late', donor_name: 'Acme' });
    ok(off.on === false && shut.status === 404 && /closed right now/.test(shut.html) && shut2.status === 404 && T.basket_extras.length === 1 && (await call({ action: 'form-toggle', on: true }, 'Bearer viewer-jwt')).status === 403, 'staff can turn the form off, and then nothing can be added through it');
    const on = await call({ action: 'form-toggle', on: true }); ok(on.on === true && (await send(fl.url)).status === 200, 'and turn it back on');
    T.basket_extras.length = 0; const j = T.settings.findIndex((x) => x.key === 'basket_form_on'); if (j >= 0) T.settings.splice(j, 1); }
  T.baskets.splice(b0); T.contacts.splice(c0); const i = T.settings.findIndex((x) => x.key === 'basket_sheet_rev'); if (i >= 0) T.settings.splice(i, 1);
}
console.log(`\n${pass} checks passed`);
