// Staff: email someone another copy of their receipt (they lost it, or it went to spam).
//   POST { payment_id }  -> sends the copy to the email on the payment's contact and says where it went.
// Needs edit access to the section the payment belongs to (Payments covers all of them). Only paid payments have a receipt.
import { db, json, fail, staffLevel, sendReceipt } from './_lib.mjs';

const SECTION = { tickets: 'dinner', table: 'dinner', sponsorship: 'sponsors', donation: 'donations' };

export default async (req) => {
  if (req.method !== 'POST') return fail('Use POST', 405);
  let b; try { b = await req.json(); } catch { return fail('Invalid request'); }
  if (!/^[0-9a-f-]{36}$/i.test(b.payment_id || '')) return fail('Unknown payment');
  try {
    const [pay] = await db(`payments?id=eq.${b.payment_id}&select=*`);
    const own = pay && SECTION[pay.purpose];
    if ((await staffLevel(req, 'payments')) < 3 && !(own && (await staffLevel(req, own)) >= 3)) return fail('You need edit access to send a receipt.', 403);
    if (!pay) return fail('That payment could not be found.', 404);
    if (pay.status !== 'succeeded' || !pay.receipt_no) return fail('Only a payment that has been paid has a receipt.');
    const c = await sendReceipt(pay, { again: true });
    if (!c || !c.email) return fail('There is no email address on this payment. Add one to the contact, then try again.');
    return json({ ok: true, to: c.email });
  } catch (e) { console.error('receipt', e.message); return fail('The receipt could not be sent just now.', 500); }
};
