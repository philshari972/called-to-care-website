// Charity Dinner waiting list. It opens by itself the moment the room is full (or has fewer seats than someone wants).
//   POST { first_name, last_name, email, phone, want: 'seats' | 'tables', qty, note, website (honeypot), t }
// Saves the request, emails the person a confirmation with their place in line, and alerts staff.
// The same email joining twice updates their request and keeps their place. Needs dinner-waitlist.sql.
import { db, json, fail, clean, isEmail, fmtPhone, esc, looksLikeBot, upsertContact, sendEmail, alertStaff, dinnerAlso, emailShell, p, box, ticketsOpen, dinnerYear, SITE_URL } from './_lib.mjs';
import { seatCount, earlyOk, TABLE_SEATS } from './_tickets.mjs';

export const wantText = (w) => w.want === 'tables' ? `${w.qty} ${w.qty === 1 ? 'table' : 'tables'} of ${TABLE_SEATS}` : `${w.qty} ${w.qty === 1 ? 'seat' : 'seats'}`;
export const wantSeats = (w) => w.qty * (w.want === 'tables' ? TABLE_SEATS : 1);
// Everyone still in line for one dinner, first come first.
export const waiting = async (year) => db(`dinner_waitlist?year=eq.${year}&status=in.(Waiting,Offered)&order=created_at.asc&select=*`);

export default async (req) => {
  if (req.method !== 'POST') return fail('Use POST', 405);
  let b; try { b = await req.json(); } catch { return fail('Invalid request'); }
  if (looksLikeBot(b)) return json({ ok: true, place: 1 });
  const first = clean(b.first_name, 60), last = clean(b.last_name, 60), email = clean(b.email, 200).toLowerCase(), phone = fmtPhone(b.phone);
  const want = b.want === 'tables' ? 'tables' : 'seats'; const qty = Math.floor(Number(b.qty)); const note = clean(b.note, 600);
  if (!first || !last) return fail('Please give your first and last name.');
  if (!isEmail(email)) return fail('Please give an email address we can reach you at.');
  if (!(qty >= 1 && qty <= (want === 'tables' ? 10 : 50))) return fail(want === 'tables' ? 'How many tables are you hoping for? (1 to 10)' : 'How many seats are you hoping for? (1 to 50)');
  try {
    if (!(await ticketsOpen()) && !(await earlyOk(b.early))) return fail('Tickets are not on sale yet. They open December 15 at noon.');
    const seats = await seatCount(); const year = seats.year; const row = { want, qty };
    if (seats.left >= wantSeats(row)) return fail(`Good news: there ${seats.left === 1 ? 'is 1 seat' : `are ${seats.left} seats`} open right now. You can buy ${wantSeats(row) === 1 ? 'it' : 'them'} above.`);
    let contactId = null; try { contactId = await upsertContact({ email, first, last, phone, tags: [`Charity Dinner ${year} Waiting List`], source: 'Charity Dinner waiting list' }); } catch (e) { console.error('waitlist contact', e.message); }
    if (contactId && typeof contactId === 'object') contactId = contactId.id || null;
    const [mine] = await db(`dinner_waitlist?year=eq.${year}&email=eq.${encodeURIComponent(email)}&status=in.(Waiting,Offered)&select=id`);
    const body = { first_name: first, last_name: last, phone, want, qty, note, contact_id: contactId, updated_at: new Date().toISOString() };
    if (mine) await db(`dinner_waitlist?id=eq.${mine.id}`, { method: 'PATCH', body });
    else await db('dinner_waitlist', { method: 'POST', body: { ...body, year, email, status: 'Waiting' } });
    const line = await waiting(year); const place = Math.max(1, line.findIndex((w) => w.email === email) + 1);
    const ahead = place - 1;
    await sendEmail({ to: email, contactId, template: 'dinner-waitlist', subject: "You're on the Charity Dinner waiting list",
      html: emailShell({ preheader: `We have you down for ${wantText(row)}.`, heading: `You're on the list, ${esc(first)}.`,
        bodyHtml: p(`The ${year} Charity Dinner &amp; Auction is sold out right now, and we have saved your place on the waiting list.`)
          + box([['Hoping for', esc(wantText(row))], ['Your place in line', ahead ? `${place} (${ahead} ${ahead === 1 ? 'request' : 'requests'} ahead of you)` : 'First']])
          + p('If seats open up, we will contact you in the order requests came in. There is nothing to pay unless we reach you and you say yes.')
          + p('Need to change your request or come off the list? Just reply to this email.'), reason: "You're receiving this because you joined the Charity Dinner waiting list." }) }).catch((e) => console.error('waitlist email', e.message));
    await alertStaff(`Charity Dinner waiting list: ${first} ${last}`, [`${esc(first)} ${esc(last)} ${mine ? 'updated their request on' : 'joined'} the waiting list, hoping for <b>${esc(wantText(row))}</b>.`, `${esc(email)}${phone ? ' · ' + esc(phone) : ''}`, ...(note ? [`Note: ${esc(note)}`] : []), `${line.length} ${line.length === 1 ? 'request is' : 'requests are'} on the list now.`], `${SITE_URL()}/admin/#dinner`, { also: await dinnerAlso() }).catch((e) => console.error('waitlist alert', e.message));
    return json({ ok: true, place, updated: !!mine });
  } catch (e) { console.error('dinner waitlist', e.message); return fail('We could not save your request just now. Please email donations@wearecalledtocare.com and we will add you by hand.', 500); }
};
