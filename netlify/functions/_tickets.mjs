// Charity Dinner seats: how many the room holds, how many are spoken for, and the private early-access link.
//   seatCount()     everything that uses a seat: sponsors' seats, tickets and tables sold, seats held back, checkouts in progress
//   earlyKey()      the code inside the early-access link (worked out from the database secret, never stored)
//   buyerSeats()    what one buyer already has, for the early-access limit (up to 10 seats: one table)
// Early access runs until December 14, 2026 at 10:00 PM Central. After that the link stops working, and tickets open to everyone December 15 at noon.
import crypto from 'node:crypto';
import { db, setting, env, dinnerYear, sponsorLevel, SITE_URL, TICKET_PRICE, TABLE_PRICE } from './_lib.mjs';

export const SEATS_KEY = 'dinner_seats', EARLY_REV = 'dinner_early_rev';
export const EARLY_MAX_SEATS = 10, TABLE_SEATS = 10;
// Public sale: up to two tickets an order (people may come back for another pair), and no full tables. Private links for held seats are not limited by this.
export const PUBLIC_MAX_TICKETS = 2, PUBLIC_TABLES = false;
export const EARLY_CLOSE_AT = Date.parse('2026-12-15T04:00:00Z');   // Dec 14, 10:00 PM Central
const whole = (v, d = 0) => { const n = v == null || v === '' ? NaN : Math.floor(Number(v)); return Number.isFinite(n) && n >= 0 ? n : d; };
// Holds can carry who they are for: [{ id, name, kind: 'table' | 'seats', qty, sponsor, note }]. When that list is there, the
// two totals are worked out from it, so the names and the numbers can never disagree.
const txt = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
export const cleanHolds = (list) => (Array.isArray(list) ? list : []).slice(0, 200).map((h) => ({ id: txt(h && h.id, 40) || crypto.randomBytes(6).toString('hex'), name: txt(h && h.name, 120),
  kind: h && h.kind === 'seats' ? 'seats' : 'table', qty: Math.min(whole(h && h.qty), 500), sponsor: !!(h && h.sponsor), note: txt(h && h.note, 200),
  ...(h && /^[0-9a-f]{12}$/.test(h.link || '') && !h.sponsor ? { link: h.link, ...(txt(h.sent_to, 200) ? { sent_to: txt(h.sent_to, 200), sent_at: txt(h.sent_at, 40) } : {}) } : {}) })).filter((h) => h.qty > 0);
export const cleanSeats = (s) => { const holds = s && Array.isArray(s.holds) ? cleanHolds(s.holds) : null; const sum = (k) => holds.filter((h) => h.kind === k).reduce((n, h) => n + h.qty, 0);
  return { total: whole(s && s.total, 320), held_seats: holds ? sum('seats') : whole(s && s.held_seats), held_tables: holds ? sum('table') : whole(s && s.held_tables), ...(holds ? { holds } : {}),
    // Holds that were paid for through their link. An admin page that was opened before the payment still lists them, so a save from that page must not bring them back.
    ...(holds && s && Array.isArray(s.released) && s.released.length ? { released: s.released.slice(-300).map((x) => txt(x, 40)) } : {}) }; };
export const seatSettings = async () => cleanSeats(await setting(SEATS_KEY, null));

export const earlyKey = (rev) => crypto.createHmac('sha256', env('SUPABASE_SERVICE_ROLE_KEY') || '').update(`dinner-early:${rev || 0}`).digest('hex').slice(0, 20);
export async function earlyOk(k) {
  if (!k || !env('SUPABASE_SERVICE_ROLE_KEY') || Date.now() >= EARLY_CLOSE_AT) return false;
  const a = Buffer.from(String(k)), b = Buffer.from(earlyKey(await setting(EARLY_REV, 0)));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
export const earlyUrl = async () => `${SITE_URL()}/?early=${earlyKey(await setting(EARLY_REV, 0))}#charity-dinner`;

// A private link for the person a hold is for: they pay for exactly what is held (one hold, or several joined together),
// then get the usual guest-names page. Holds that share a 'link' id travel on one link. The code in the link is that id plus
// a signature worked out from the database secret, so a link cannot be guessed or altered, and it stops working the moment
// the holds are paid for, released or unlinked. Holds marked as held for a sponsorship never get a link.
const holdSig = (link) => crypto.createHmac('sha256', env('SUPABASE_SERVICE_ROLE_KEY') || '').update(`dinner-hold:${link}`).digest('hex').slice(0, 16);
export const newHoldLink = () => crypto.randomBytes(6).toString('hex');
export const holdUrl = (link) => `${SITE_URL()}/?hold=${link}-${holdSig(link)}#charity-dinner`;
export const holdWhat = (tables, singles) => [tables ? (tables === 1 ? '1 table of 10' : `${tables} tables of 10`) : '', singles ? (singles === 1 ? '1 seat' : `${singles} seats`) : ''].filter(Boolean).join(' and ');
export function holdSummary(holds, link) {
  const mine = (holds || []).filter((h) => h.link === link && !h.sponsor); if (!mine.length) return null;
  const tables = mine.filter((h) => h.kind === 'table').reduce((n, h) => n + h.qty, 0), singles = mine.filter((h) => h.kind === 'seats').reduce((n, h) => n + h.qty, 0);
  return { link, name: [...new Set(mine.map((h) => h.name).filter(Boolean))].join(', '), tables, singles, seats: tables * TABLE_SEATS + singles, amount: tables * TABLE_PRICE + singles * TICKET_PRICE, what: holdWhat(tables, singles) };
}
// The holds behind a link code, or null when the code is wrong or the holds are gone.
export async function holdGroup(code) {
  const m = /^([0-9a-f]{12})-([0-9a-f]{16})$/.exec(String(code || '')); if (!m || !env('SUPABASE_SERVICE_ROLE_KEY')) return null;
  const a = Buffer.from(m[2]), b = Buffer.from(holdSig(m[1])); if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return holdSummary((await seatSettings()).holds, m[1]);
}
// Paid for (or reserved by check): the seats now count as a purchase, so the holds come off the held list.
export async function releaseHold(link) {
  const s = await seatSettings(); if (!s.holds || !s.holds.some((h) => h.link === link)) return false;
  const gone = s.holds.filter((h) => h.link === link).map((h) => h.id);
  await db('settings?on_conflict=key', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { key: SEATS_KEY, value: cleanSeats({ total: s.total, holds: s.holds.filter((h) => h.link !== link), released: [...(s.released || []), ...gone] }) } });
  return true;
}

const COUNTS = ['Committed', 'Invoiced', 'Partially Paid', 'Paid in Full'];
export const payYear = (p) => Number((String(p.description || '').match(/^(20\d\d) Charity Dinner/) || [])[1]) || 0;
// Seats reserved by an early buyer who is mailing a check: held until the check arrives (or staff cancel the reservation).
export const isCheckHold = (p) => p.provider === 'check' && p.status === 'pending';
export const paySeats = (p) => Number((p.meta || {}).qty) || (p.purpose === 'table' ? TABLE_SEATS : 1);
// Ticket and table payments for one dinner.
export async function ticketPayments(DY, extra = '') {
  return (await db(`payments?purpose=in.(tickets,table)${extra}&select=*`)).filter((p) => payYear(p) === DY);
}

export async function seatCount(DY) {
  DY = DY || (await dinnerYear());
  const s = await seatSettings();
  const [sps, pays, chart] = await Promise.all([db(`sponsorships?year=eq.${DY}&select=level,status`), ticketPayments(DY), setting(`dinner_seating_${DY}`, null)]);
  // Seats added by hand (a host table, staff, someone who paid by check): they use seats but are not a purchase.
  const manual = (chart && Array.isArray(chart.manual) ? chart.manual : []).reduce((n, m) => n + (Number(m.seats) || 0), 0);
  const sponsors = sps.filter((x) => COUNTS.includes(x.status)).reduce((n, x) => n + ((sponsorLevel(x.level) || {}).seats || 0), 0);
  const sold = pays.filter((p) => p.status === 'succeeded').reduce((n, p) => n + paySeats(p), 0);
  // Someone on the payment screen right now (last 15 minutes) keeps their seats while they finish. One buyer retrying counts once.
  const fresh = new Map();
  const checks = pays.filter(isCheckHold).reduce((n, p) => n + paySeats(p), 0);
  // (Someone paying through a hold link is not counted here: their seats are already counted as held.)
  for (const p of pays) if (p.status === 'pending' && !isCheckHold(p) && !(p.meta || {}).hold && Date.now() - new Date(p.created_at).getTime() < 15 * 60e3) { const k = p.contact_id || p.id; fresh.set(k, Math.max(fresh.get(k) || 0, paySeats(p))); }
  const pending = [...fresh.values()].reduce((a, b) => a + b, 0);
  const held = s.held_seats + s.held_tables * TABLE_SEATS;
  const left = Math.max(0, s.total - sponsors - sold - checks - manual - held - pending);
  return { year: DY, total: s.total, held_seats: s.held_seats, held_tables: s.held_tables, holds: s.holds || null, held, sponsors, sold, checks, manual, pending, left, tablesLeft: Math.floor(left / TABLE_SEATS), over: Math.max(0, sponsors + sold + checks + manual + held - s.total) };
}

// Seats one person already has at this dinner: paid for, or reserved with a check on the way.
export async function buyerSeats(contactId, DY) {
  const mine = (await ticketPayments(DY, `&contact_id=eq.${contactId}`)).filter((p) => p.status === 'succeeded' || isCheckHold(p));
  return { seats: mine.reduce((n, p) => n + paySeats(p), 0), table: mine.some((p) => p.purpose === 'table') };
}
