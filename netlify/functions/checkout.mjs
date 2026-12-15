// POST /.netlify/functions/checkout
//   { action:'start', provider:'stripe'|'paypal', kind:'sponsorship'|'tickets'|'table'|'donation',
//     item, qty, amount, recurring, designation, display_name, guests, contact:{first,last,email,phone,...} }
//   -> Stripe: { clientSecret, paymentId }  |  PayPal: { orderID, paymentId }
//   { action:'capture', orderID }  (PayPal, after the buyer approves)
// Prices are decided here on the server, never by the browser.
import { seatCount, earlyOk, buyerSeats, EARLY_MAX_SEATS, TABLE_SEATS, PUBLIC_MAX_TICKETS, PUBLIC_TABLES, holdGroup, releaseHold } from './_tickets.mjs';
import { nameList, ticketGuestsUrl } from './_sponsor.mjs';
import { ticketsOpen, claimsOpen, longDate, CHECK_ADDRESS, sendEmail, emailShell, p, box, alertStaff, money as fmtMoney, esc, SITE_URL } from './_lib.mjs';
import { db, setting, upsertContact, finalizePayment, json, fail, clean, isEmail, looksLikeBot, env, money,
  SPONSOR_LEVELS, TICKET_PRICE, TABLE_PRICE, dinnerYear, dinnerAlso } from './_lib.mjs';

const STRIPE_VERSION = '2024-06-20';
const form = (obj, prefix = '') => Object.entries(obj).flatMap(([k, v]) => {
  const key = prefix ? `${prefix}[${k}]` : k;
  if (v === undefined || v === null) return [];
  if (typeof v === 'object') return form(v, key).split('&').filter(Boolean);
  return [`${encodeURIComponent(key)}=${encodeURIComponent(v)}`];
}).join('&');
export async function stripe(path, params, method = 'POST') {
  const r = await fetch(`https://api.stripe.com/v1/${path}`, {
    method, headers: { authorization: `Bearer ${env('STRIPE_SECRET_KEY')}`, 'stripe-version': STRIPE_VERSION, 'content-type': 'application/x-www-form-urlencoded' },
    body: method === 'GET' ? undefined : form(params || {}),
  });
  const out = await r.json();
  if (!r.ok) throw new Error(`Stripe: ${out.error?.message || r.status}`);
  return out;
}
const PAYPAL_BASE = () => (env('PAYPAL_ENV', 'sandbox') === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com');
export async function paypal(path, body) {
  const auth = btoa(`${env('PAYPAL_CLIENT_ID')}:${env('PAYPAL_SECRET')}`);
  const t = await fetch(`${PAYPAL_BASE()}/v1/oauth2/token`, { method: 'POST', headers: { authorization: `Basic ${auth}`, 'content-type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials' });
  const tok = await t.json(); if (!t.ok) throw new Error('PayPal sign-in failed');
  const r = await fetch(`${PAYPAL_BASE()}${path}`, { method: 'POST', headers: { authorization: `Bearer ${tok.access_token}`, 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
  const out = await r.json(); if (!r.ok) throw new Error(`PayPal: ${out.message || r.status}`);
  return out;
}

// What is being bought, and for how much.
async function price(b) {
  const DY = await dinnerYear();
  if (b.kind === 'donation') {
    const amount = Math.round(Number(b.amount) * 100) / 100;
    if (!(amount >= 5 && amount <= 50000)) throw new Error('Please choose a gift between $5 and $50,000.');
    const fund = clean(b.designation, 60) || 'Where needed most';
    // A business or church giving as a partner organization (the Partner Now button on the Donate page)
    const partner = b.partner === true;
    if (partner && !clean(b.contact?.org, 150)) throw new Error('Please enter the name of your business or church.');
    return { purpose: 'donation', amount, description: `${b.recurring ? 'Monthly gift' : 'Donation'}: ${fund}`, designation: fund, recurring: !!b.recurring, tags: ['Donor', ...(b.recurring ? ['Monthly Partner'] : []), ...(partner ? ['Partner Organization'] : []), ...(b.lemonade === true ? ['Stand with Kids Lemonade Stand'] : [])] };
  }
  if (b.kind === 'basket') {
    if (!/^[0-9a-f-]{36}$/.test(String(b.item || ''))) throw new Error('Unknown basket.');
    const [bk] = await db(`baskets?id=eq.${b.item}&select=id,title,cost,active,claimed_at,held_until`);
    if (!bk || !bk.active) throw new Error('This basket is no longer available. Please choose another.');
    if (bk.claimed_at) throw new Error('Someone just gave this basket. Thank you for thinking of it! Please choose another.');
    if (bk.held_until && new Date(bk.held_until) > new Date()) throw new Error('Someone is checking out with this basket right now. Please choose another, or try again in a few minutes.');
    return { purpose: 'donation', amount: Number(bk.cost), description: `Charity Dinner donor basket: ${bk.title}`.slice(0, 200), designation: 'Charity Dinner donor basket',
      basket: bk.id, tags: ['Donor', 'Basket Donor'] };
  }
  if (b.kind === 'sponsorship') {
    const lv = SPONSOR_LEVELS[b.item]; if (!lv) throw new Error('Unknown sponsorship level.');
    if (lv.limit) {
      const taken = await db(`sponsorships?year=eq.${DY}&level=eq.${encodeURIComponent(lv.level)}&status=neq.Declined&select=id`);
      if (taken.length >= lv.limit) throw new Error(`Sorry, the ${lv.name} spot is already taken. Please choose another level.`);
    }
    return { purpose: 'sponsorship', amount: lv.price, description: `${DY} Charity Dinner: ${lv.name}`, tags: [`Sponsor ${DY}`, 'Charity Dinner Sponsor'] };
  }
  if (b.kind === 'tickets' || b.kind === 'table') {
    // A private link for seats held back for this person: they buy exactly what is held, whether or not tickets are open or sold out.
    if (b.hold) { const g = await holdGroup(clean(b.hold, 40)); if (!g) throw new Error('This reservation link is no longer active. It may already have been used. Please email donations@wearecalledtocare.com and we will help.');
      return { purpose: g.tables ? 'table' : 'tickets', amount: g.amount, description: `${DY} Charity Dinner: ${g.tables && !g.singles && g.tables === 1 ? 'Table of 10' : g.what}`, qty: g.seats, hold: g.link, what: g.what, year: DY, tags: [`Dinner Guest ${DY}`] }; }
    // Open to everyone from Dec 15 (or when staff open it). Before that, only the private early-access link works, with a limit per buyer.
    const open = await ticketsOpen(); const early = !open && (await earlyOk(clean(b.early, 64)));
    if (!open && !early) throw new Error('Dinner tickets go on sale December 15 at noon.');
    if (!early && b.kind === 'table' && !PUBLIC_TABLES) throw new Error('Full tables are not available right now. Because of the demand for seats, tickets are available up to two at a time.');
    const qty = b.kind === 'table' ? TABLE_SEATS : Math.max(1, Math.min(20, parseInt(b.qty, 10) || 1));
    if (!early && b.kind === 'tickets' && qty > PUBLIC_MAX_TICKETS) throw new Error(`Because of the demand for seats, tickets are available up to ${PUBLIC_MAX_TICKETS} at a time. You are welcome to come back for another pair.`);
    if (early && qty > EARLY_MAX_SEATS) throw new Error(`Early access is for up to ${EARLY_MAX_SEATS} seats, which is one table. Please choose ${EARLY_MAX_SEATS} or fewer.`);
    const { left } = await seatCount(DY);
    if (left < qty) throw new Error(left <= 0 ? 'The dinner is sold out. Close this panel and choose Join the Waiting List, and we will contact you if seats open up.'
      : b.kind === 'table' ? `There are not enough seats left for a full table. ${left} ${left === 1 ? 'seat is' : 'seats are'} left; you can buy ${left === 1 ? 'it' : 'them'} as single tickets.`
      : `Only ${left} ${left === 1 ? 'seat is' : 'seats are'} left. Please choose ${left} or fewer.`);
    if (b.kind === 'table') return { purpose: 'table', amount: TABLE_PRICE, description: `${DY} Charity Dinner: Table of 10`, qty, early, year: DY, tags: [`Dinner Guest ${DY}`] };
    return { purpose: 'tickets', amount: qty * TICKET_PRICE, description: `${DY} Charity Dinner: ${qty} ticket${qty > 1 ? 's' : ''}`, qty, early, year: DY, tags: [`Dinner Guest ${DY}`] };
  }
  throw new Error('Unknown purchase.');
}

async function stripeCustomer(email, name) {
  const found = await stripe(`customers?email=${encodeURIComponent(email)}&limit=1`, null, 'GET');
  return found.data[0] || stripe('customers', { email, name, metadata: { source: 'wearecalledtocare.com' } });
}
async function monthlyProduct() {
  const found = await stripe(`products/search?query=${encodeURIComponent("metadata['c2c']:'monthly-gift'")}`, null, 'GET');
  return found.data[0] || stripe('products', { name: 'Monthly gift to We Are Called to Care', metadata: { c2c: 'monthly-gift' } });
}

export default async (req) => {
  if (req.method !== 'POST') return fail('Use POST', 405);
  let b; try { b = await req.json(); } catch { return fail('Invalid request'); }

  // ----- PayPal: capture after approval -----
  if (b.action === 'capture') {
    try {
      const orderID = clean(b.orderID, 64);
      const [pay] = await db(`payments?provider=eq.paypal&provider_id=eq.${encodeURIComponent(orderID)}&select=*`);
      if (!pay) return fail('Payment not found.', 404);
      if (pay.status === 'succeeded') return json({ ok: true, receipt: pay.receipt_no });
      const cap = await paypal(`/v2/checkout/orders/${orderID}/capture`);
      if (cap.status !== 'COMPLETED') return fail('PayPal did not complete the payment.');
      const captured = Number(cap.purchase_units?.[0]?.payments?.captures?.[0]?.amount?.value || 0);
      if (Math.abs(captured - Number(pay.amount)) > 0.01) return fail('Payment amount did not match. Please contact us.');
      await finalizePayment(pay, { method: 'PayPal' });
      const [done] = await db(`payments?id=eq.${pay.id}&select=receipt_no`);
      return json({ ok: true, receipt: done?.receipt_no });
    } catch (e) { console.error(e); return fail('We could not finish the PayPal payment. You have not been charged twice; please try again or contact us.', 500); }
  }

  // ----- start a payment -----
  if (looksLikeBot(b)) return fail('Please try again.');
  if (b.action === 'pledge') return pledge(b);
  if (b.action === 'claim') return claimBasket(b);
  const c = b.contact || {};
  const email = clean(c.email, 200).toLowerCase();
  if (!clean(c.first) || !clean(c.last) || !isEmail(email)) return fail('Please enter your first name, last name, and a valid email.');
  if (!clean(c.street) || !clean(c.city) || !clean(c.zip)) return fail('Please enter your mailing address so we can send a thank-you note.');
  let item; try { item = await price(b); } catch (e) { return fail(e.message); }
  if (b.provider === 'paypal' && item.recurring) return fail('Monthly gifts use card or bank account. PayPal is for one-time gifts.');

  try {
    const contactId = await upsertContact({ first: c.first, last: c.last, email, phone: c.phone, street: c.street, city: c.city, state: c.state, zip: c.zip, org: c.org, tags: item.tags, source: 'Website checkout' });
    if (item.early) { const no = await earlyLimit(contactId, item); if (no) return fail(no); }
    const meta = { item: b.item || b.kind, qty: item.qty, ...(item.early ? { early: true } : {}), ...(item.hold ? { hold: item.hold } : {}), ...(item.basket ? { basket_id: item.basket } : {}), display_name: clean(b.display_name, 120), guests: clean(b.guests, 1000), name: `${clean(c.first)} ${clean(c.last)}` };
    const [pay] = await db('payments', { method: 'POST', prefer: 'return=representation', body: {
      provider: b.provider === 'paypal' ? 'paypal' : 'stripe', contact_id: contactId, purpose: item.purpose, description: item.description,
      designation: item.designation || '', amount: item.amount, recurring: !!item.recurring, status: 'pending', meta } });
    const metadata = { c2c_payment_id: pay.id, purpose: item.purpose, item: meta.item };
    if (item.basket) {   // hold the basket for 20 minutes so two donors can't pay for the same one
      const until = new Date(Date.now() + 20 * 60e3).toISOString(), now = new Date().toISOString();
      const held = await db(`baskets?id=eq.${item.basket}&claimed_at=is.null&or=(held_until.is.null,held_until.lt.${now})`, { method: 'PATCH', prefer: 'return=representation', body: { held_until: until, held_payment: pay.id } });
      if (!held.length) { await db(`payments?id=eq.${pay.id}`, { method: 'PATCH', body: { status: 'failed' } }); return fail('Someone is checking out with this basket right now. Please choose another, or try again in a few minutes.'); }
    }

    if (b.provider === 'paypal') {
      const order = await paypal('/v2/checkout/orders', { intent: 'CAPTURE', purchase_units: [{ reference_id: pay.id, custom_id: pay.id, description: item.description.slice(0, 127),
        amount: { currency_code: 'USD', value: item.amount.toFixed(2) } }], application_context: { brand_name: 'We Are Called to Care', shipping_preference: 'NO_SHIPPING', user_action: 'PAY_NOW' } });
      await db(`payments?id=eq.${pay.id}`, { method: 'PATCH', body: { provider_id: order.id } });
      return json({ ok: true, provider: 'paypal', orderID: order.id, paymentId: pay.id });
    }

    const cents = Math.round(item.amount * 100);
    if (item.recurring) {
      const customer = await stripeCustomer(email, meta.name);
      const product = await monthlyProduct();
      const sub = await stripe('subscriptions', { customer: customer.id, items: { 0: { price_data: { currency: 'usd', product: product.id, unit_amount: cents, recurring: { interval: 'month' } } } },
        payment_behavior: 'default_incomplete', payment_settings: { save_default_payment_method: 'on_subscription' }, metadata, expand: { 0: 'latest_invoice.payment_intent' } });
      const pi = sub.latest_invoice.payment_intent;
      await stripe(`payment_intents/${pi.id}`, { metadata, description: item.description });
      await db(`payments?id=eq.${pay.id}`, { method: 'PATCH', body: { provider_id: pi.id } });
      await db('subscriptions', { method: 'POST', body: { contact_id: contactId, provider: 'stripe', provider_id: sub.id, amount: item.amount, status: 'incomplete', designation: item.designation } });
      return json({ ok: true, provider: 'stripe', clientSecret: pi.client_secret, paymentId: pay.id });
    }
    const pi = await stripe('payment_intents', { amount: cents, currency: 'usd', description: item.description, metadata, automatic_payment_methods: { enabled: 'true' },
      // Until our own receipt emails are on (RESEND_API_KEY), let Stripe email the donor its receipt.
      ...(env('RESEND_API_KEY') ? {} : { receipt_email: email }) });
    await db(`payments?id=eq.${pay.id}`, { method: 'PATCH', body: { provider_id: pi.id } });
    return json({ ok: true, provider: 'stripe', clientSecret: pi.client_secret, paymentId: pay.id, amount: money(item.amount) });
  } catch (e) {
    console.error('checkout failed', e.message);
    return fail('Sorry, checkout is not available right now. Please try again in a few minutes or contact us.', 500);
  }
};

// Early access: up to 10 seats (one table) for each buyer, across everything they have bought or reserved. Returns the reason, or '' when fine.
async function earlyLimit(contactId, item) {
  const had = await buyerSeats(contactId, item.year);
  if (had.table || had.seats >= EARLY_MAX_SEATS) return `You already have ${had.table ? 'a table reserved' : `${had.seats} seats`} through early access, which is the most it allows. Thank you! More seats open to everyone on December 15 at noon.`;
  if (item.purpose === 'table' && had.seats) return `You already have ${had.seats} ${had.seats === 1 ? 'seat' : 'seats'} through early access, which is limited to ${EARLY_MAX_SEATS} seats in all. To switch to a full table, email donations@wearecalledtocare.com.`;
  if (item.purpose === 'tickets' && had.seats + item.qty > EARLY_MAX_SEATS) return `You already have ${had.seats} ${had.seats === 1 ? 'seat' : 'seats'}. Early access allows up to ${EARLY_MAX_SEATS}, so you can add ${EARLY_MAX_SEATS - had.seats} more.`;
  return '';
}

// Early access, pay by check: hold the seats, email where to mail the check and the guest-names link, alert staff.
// The seats stay held until staff mark the check received (Tickets & Tables in the admin) or cancel the reservation.
async function ticketCheck(b) {
  const c = b.contact || {}; const email = clean(c.email, 200).toLowerCase();
  if (!clean(c.first) || !clean(c.last) || !isEmail(email)) return fail('Please enter your first name, last name, and a valid email.');
  if (!clean(c.street) || !clean(c.city) || !clean(c.zip)) return fail('Please enter your mailing address so we can send a thank-you note.');
  let item; try { item = await price(b); } catch (e) { return fail(e.message); }
  if (!item.early && !item.hold) return fail('Paying by check is part of early access, which has ended. Please pay online.');
  try {
    const contactId = await upsertContact({ first: c.first, last: c.last, email, phone: c.phone, street: c.street, city: c.city, state: c.state, zip: c.zip, org: c.org, tags: item.tags, source: 'Website checkout' });
    if (!item.hold) { const no = await earlyLimit(contactId, item); if (no) return fail(no); }
    const name = `${clean(c.first)} ${clean(c.last)}`; const seats = item.qty;
    let names = nameList(clean(b.guests, 1000).replace(/\s*[,;]\s*/g, '\n')).slice(0, seats); if (!names.length && seats === 1) names = [name];
    const meta = { item: b.item || b.kind, qty: seats, ...(item.hold ? { hold: item.hold } : { early: true }), check: true, guests: clean(b.guests, 1000), name,
      guest_token: globalThis.crypto.randomUUID(), guest_names: names.join('\n'), guests_asked_at: new Date().toISOString() };
    await db('payments', { method: 'POST', body: { provider: 'check', contact_id: contactId, purpose: item.purpose, description: item.description, amount: item.amount, status: 'pending', method: 'Check', meta } });
    // The seats are now counted as reserved by check, so the holds behind the link come off the held list.
    if (item.hold) await releaseHold(item.hold).catch((e) => console.error('release hold', e.message));
    const plain = !item.hold || item.what === '1 table of 10' || !/table/.test(item.what);   // one table, or seats only
    const what = !plain ? item.what : item.purpose === 'table' ? 'table of 10' : `${seats} ${seats === 1 ? 'seat' : 'seats'}`; const link = ticketGuestsUrl(meta.guest_token);
    const html = emailShell({ preheader: `Your ${what} is reserved. Here's where to mail your check.`, heading: `Thank you, ${esc(clean(c.first))}!`,
      bodyHtml: p(`Your <b>${esc(what)}</b> for the ${item.year} Charity Dinner &amp; Auction ${plain && (item.purpose === 'table' || seats === 1) ? 'is' : 'are'} reserved. We can't wait to see you.`)
        + box([['Reserved', esc(!plain ? item.what : item.purpose === 'table' ? 'Table of 10' : `${seats} ${seats === 1 ? 'ticket' : 'tickets'}`)], ['Amount', fmtMoney(item.amount)], ['Pay by', 'Check']])
        + p('<b>Please make your check payable to We Are Called to Care, NFP</b> and mail it to:')
        + `<div style="margin:0 0 16px;padding:16px 20px;border-left:4px solid #E2197A;background:#FBF8F4;font-size:16px;line-height:24px;">${CHECK_ADDRESS.map(esc).join('<br>')}</div>`
        + p(`Write "${item.year} Dinner Tickets" in the memo. We'll email your receipt when it arrives.`)
        + (names.length >= seats ? '' : p(`So we can have your seats ready, please tell us who is coming. Add the names you know now and come back to the same link anytime.`) + `<p style="margin:0 0 16px;"><a href="${link}" style="color:#1E5F82;font-weight:700;">Add your guest names</a></p>`),
      reason: "You're receiving this because you reserved seats for the Charity Dinner & Auction on wearecalledtocare.com." });
    await sendEmail({ to: email, subject: `Your Charity Dinner ${!plain ? 'seats are' : item.purpose === 'table' ? 'table is' : seats === 1 ? 'seat is' : 'seats are'} reserved: mailing your check`, html, template: 'ticket-check', contactId }).catch((e) => console.error('ticket check email', e.message));
    await alertStaff(`Dinner seats reserved by check: ${name} (${what})`, [`${esc(name)} (${esc(email)}) reserved ${plain && (item.purpose === 'table' || seats === 1) ? 'a ' : ''}<b>${esc(what)}</b> through ${item.hold ? 'their reservation link (seats you were holding)' : 'early access'} and is mailing a check.`, 'When the check arrives, open the reservation in Tickets &amp; Tables and press Mark Check Received.'], `${SITE_URL()}/admin/?dashboard=1#dinner`, { also: await dinnerAlso() }).catch(() => {});
    return json({ ok: true, reserved: true, seats, amount: fmtMoney(item.amount) });
  } catch (e) { console.error('ticket check failed', e.message); return fail('Sorry, we could not reserve your seats just now. Please try again in a few minutes or contact us.', 500); }
}

// Sponsor now, pay by check: reserve the sponsorship, email mailing instructions, alert staff.
async function pledge(b) {
  if (b.kind === 'tickets' || b.kind === 'table') return ticketCheck(b);
  const DY = await dinnerYear();
  if (b.kind !== 'sponsorship') return fail('Checks are for sponsorships. Please pay online.');
  const c = b.contact || {}; const email = clean(c.email, 200).toLowerCase();
  if (!clean(c.first) || !clean(c.last) || !isEmail(email)) return fail('Please enter your first name, last name, and a valid email.');
  if (!clean(c.street) || !clean(c.city) || !clean(c.zip)) return fail('Please enter your mailing address so we can send a thank-you note.');
  let item; try { item = await price(b); } catch (e) { return fail(e.message); }
  try {
    const lv = SPONSOR_LEVELS[b.item]; const display = clean(b.display_name, 120) || `${clean(c.first)} ${clean(c.last)}`;
    const contactId = await upsertContact({ first: c.first, last: c.last, email, phone: c.phone, street: c.street, city: c.city, state: c.state, zip: c.zip, tags: item.tags, source: 'Website checkout' });
    const dupe = await db(`sponsorships?contact_id=eq.${contactId}&year=eq.${DY}&status=neq.Declined&select=id`);
    if (dupe.length) return fail(`You already have a ${DY} sponsorship with us. Questions? Email donations@wearecalledtocare.com.`);
    await db('sponsorships', { method: 'POST', body: { contact_id: contactId, year: DY, sponsor_name: display, level: lv.level, amount: item.amount, status: 'Committed',
      received: 0, method: 'Check', source: 'Website (check)', program_name: display, notes: clean(b.guests, 1000) ? `Guest names: ${clean(b.guests, 1000)}` : '' } });
    const addr = CHECK_ADDRESS.map(esc).join('<br>');
    const html = emailShell({ preheader: `Your ${lv.name} is reserved. Here's where to mail your check.`, heading: `Thank you, ${esc(clean(c.first))}!`,
      bodyHtml: p(`Your <b>${esc(lv.name)}</b> for the ${DY} Charity Dinner &amp; Auction is reserved. We're so grateful to have <b>${esc(display)}</b> with us.`)
        + box([['Sponsorship', esc(lv.name)], ['Amount', fmtMoney(item.amount)], ['Pay by', 'Check']])
        + p(`<b>Please make your check payable to We Are Called to Care, NFP</b> and mail it to:`)
        + `<div style="margin:0 0 16px;padding:16px 20px;border-left:4px solid #E2197A;background:#FBF8F4;font-size:16px;line-height:24px;">${addr}</div>`
        + p(`Write "${DY} Dinner Sponsor" in the memo. We'll email your tax receipt when it arrives. Please send your logo (for signage and the program) to donations@wearecalledtocare.com.`),
      reason: "You're receiving this because you became a Charity Dinner sponsor on wearecalledtocare.com." });
    await sendEmail({ to: email, subject: `Your ${lv.name} is reserved: mailing your check`, html, template: 'sponsor-check', contactId });
    await alertStaff(`New sponsor (paying by check): ${display}`, [`${lv.name} · ${fmtMoney(item.amount)} · check is coming by mail.`, `Contact: ${clean(c.first)} ${clean(c.last)} · ${email} · ${clean(c.phone)}`], `${SITE_URL()}/admin/#sponsors`, { also: await dinnerAlso() });
    return json({ ok: true, check: CHECK_ADDRESS });
  } catch (e) { console.error('pledge', e.message); return fail('Sorry, something went wrong. Please try again or email donations@wearecalledtocare.com.', 500); }
}

// Claim a donor basket: the donor fills it themselves and brings it in by the deadline. No payment.
async function claimBasket(b) {
  const DY = await dinnerYear();
  if (b.kind !== 'basket' || !/^[0-9a-f-]{36}$/.test(String(b.item || ''))) return fail('Unknown basket.');
  const c = b.contact || {}; const email = clean(c.email, 200).toLowerCase();
  if (!clean(c.first) || !clean(c.last) || !isEmail(email)) return fail('Please enter your first name, last name, and a valid email.');
  if (String(clean(c.phone)).replace(/\D/g, '').length < 10) return fail('Please enter a phone number so we can reach you about your basket.');
  const cl = await setting('basket_claims', { on: true, deadline: '2027-02-01', dropoff: '' });
  if (!claimsOpen(cl)) return fail('Claiming baskets has closed. You can still give this basket by paying its cost online.');
  try {
    const [bk] = await db(`baskets?id=eq.${b.item}&select=id,title,cost,description,active,claimed_at,held_until`);
    if (!bk || !bk.active) return fail('This basket is no longer available. Please choose another.');
    if (bk.claimed_at) return fail('Someone just claimed this basket. Thank you for thinking of it! Please choose another.');
    const contactId = await upsertContact({ first: c.first, last: c.last, email, phone: c.phone, street: c.street, city: c.city, state: c.state, zip: c.zip, tags: ['Basket Donor'], source: 'Website basket claim' });
    const now = new Date().toISOString(); const display = clean(b.display_name, 120);
    const got = await db(`baskets?id=eq.${bk.id}&active=eq.true&claimed_at=is.null&or=(held_until.is.null,held_until.lt.${now})`, { method: 'PATCH', prefer: 'return=representation',
      body: { claimed_at: now, claimed_contact: contactId, claimed_name: display, claim_kind: 'fill', updated_at: now } });
    if (!got.length) return fail('Someone is giving this basket right now. Please choose another, or try again in a few minutes.');
    const due = longDate(cl.deadline);
    const lines = String(bk.description || '').split(/\n+/).map((x) => x.trim()).filter(Boolean);
    const html = emailShell({ preheader: `You claimed the ${bk.title} basket. Please bring it in filled by ${due}.`, heading: `Thank you, ${esc(clean(c.first))}!`,
      bodyHtml: p(`You claimed the <b>${esc(bk.title)}</b> basket for the ${DY} Charity Dinner &amp; Auction. We're holding it for you, so no one else can take it.`)
        + box([['Basket', esc(bk.title)], ['Fill it by', esc(due)], ...(display ? [['Name on the basket', esc(display)]] : [])])
        + (lines.length ? p('<b>What goes inside:</b>') + `<ul style="margin:0 0 16px;padding-left:20px;">${lines.map((l) => `<li style="margin:0 0 4px;">${esc(l)}</li>`).join('')}</ul>` : '')
        + p(`<b>Please bring or send the filled basket by ${esc(due)}.</b> ${esc(cl.dropoff || "We'll email you where to drop it off.")}`)
        + p('Questions, or need to change your plans? Email donations@wearecalledtocare.com.'),
      reason: "You're receiving this because you claimed a donor basket on wearecalledtocare.com." });
    await sendEmail({ to: email, subject: `You claimed the ${bk.title} basket`, html, template: 'basket-claim', contactId });
    await alertStaff(`Basket claimed: ${bk.title}`, [`${clean(c.first)} ${clean(c.last)} will fill the ${bk.title} basket and bring it in by ${due}.`,
      `Contact: ${email} · ${clean(c.phone)}`, display ? `Name to show: ${display}` : 'Name to show: (none, giving quietly)'], `${SITE_URL()}/auction/#admin`,
      { also: await dinnerAlso() });
    return json({ ok: true, deadline: due, dropoff: cl.dropoff || '' });
  } catch (e) { console.error('claim', e.message); return fail('Sorry, something went wrong. Please try again or email donations@wearecalledtocare.com.', 500); }
}
