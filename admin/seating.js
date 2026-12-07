/* Charity Dinner seating chart: the room's tables, who sits where, and moving people between tables.
   Loaded by admin/index.html, which hands over its helpers and live data with SEAT.init({...}) (kept here as X).
   The people come from what the admin already knows: sponsors' dinner seats, ticket and table purchases, and anyone added by hand here.
   The chart itself (table names, sizes, who sits where) is saved through netlify/functions/dinner-tickets.mjs. */
const SEAT = (() => {
  let X = null;
  const $ = (q) => X.$(q), esc = (v) => X.esc(v), toast = (...a) => X.toast(...a);
  const S = { data: null, year: 0, loading: false, err: '', sel: new Set(), open: null, q: '', drag: null };
  const canEdit = () => X.PERMS.dinner === 'edit';
  const priv = () => !!X.PERMS.boardvote;   // only the vote admin sees which groups were added by hand, and adds or changes them
  const show = () => { if (X.VIEW === 'seating') X.render(); };
  const COUNTS = ['Committed', 'Invoiced', 'Partially Paid', 'Paid in Full'];
  const lines = (t) => String(t || '').split(/\r?\n/).map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16)));

  async function fn(body) { const { data: { session } } = await X.SB.auth.getSession();
    const r = await fetch('/.netlify/functions/dinner-tickets', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (session && session.access_token) }, body: JSON.stringify(body) });
    const o = await r.json().catch(() => ({})); if (!r.ok || !o.ok) throw new Error(o.error || 'That did not work just now. Please try again.'); return o; }
  async function load() { if (S.loading) return; S.loading = true; S.err = '';
    try { const o = await fn({ action: 'seating' }); S.data = o.seating; S.year = o.year; } catch (x) { S.err = x.message; }
    S.loading = false; show(); }
  // Change the chart: show it at once, then save. If the save fails, reload what is really saved.
  async function ops(list, done) {
    try { const o = await fn({ action: 'seating-ops', ops: list }); S.data = o.seating; if (done) toast(done); }
    catch (x) { toast(x.message, true); S.data = null; await load(); }
    show(); }

  // ---- everyone who has a seat ----
  function parties() { const out = [], Y = S.year;
    for (const s of X.DIN.spons || []) { const n = X.SEATS[s.level]; if (s.year !== Y || !n || !COUNTS.includes(s.status)) continue;
      const c = X.cById(s.cid) || {}; out.push({ id: 'sp:' + s.id, name: s.name || c.name || 'Sponsor', kind: `${s.level} sponsor`, seats: n, names: lines(s.guests) }); }
    for (const p of X.DIN.payments || []) { if (!(p.status === 'succeeded' || (p.provider === 'check' && p.status === 'pending')) || !['tickets', 'table'].includes(p.purpose) || !String(p.description || '').startsWith(Y + ' Charity Dinner')) continue;
      const m = p.meta || {}, c = X.CONTACTS.get(p.contact_id) || {}; const n = Number(m.qty) || (p.purpose === 'table' ? 10 : 1);
      out.push({ id: 'tk:' + p.id, name: m.name || c.name || 'Guest', kind: p.purpose === 'table' ? 'Table of 10' : `${n} ticket${n > 1 ? 's' : ''}`, seats: n, names: lines(m.guest_names) }); }
    for (const m of (S.data && S.data.manual) || []) out.push({ id: 'mn:' + m.id, name: m.name, kind: priv() ? 'Added by hand' : m.seats === 10 ? 'Table of 10' : `${m.seats} seat${m.seats > 1 ? 's' : ''}`, seats: m.seats, names: m.names || [], manual: priv() ? m : null });
    for (const p of out) p.people = Array.from({ length: p.seats }, (_, i) => ({ key: `${p.id}:${i}`, name: p.names[i] || '', label: p.names[i] || `Guest ${i + 1}`, party: p, table: (S.data.seats || {})[`${p.id}:${i}`] || null }));
    return out.sort((a, b) => a.name.localeCompare(b.name)); }
  const tableInfo = (n) => ({ label: '', cap: 10, ...((S.data.tables || {})[n] || {}) });
  function byTable(ps) { const m = new Map(); for (const p of ps) for (const x of p.people) if (x.table) { if (!m.has(x.table)) m.set(x.table, []); m.get(x.table).push(x); } return m; }
  // A table with no name of its own is called after the biggest group sitting at it.
  function autoLabel(list) { const c = new Map(); for (const x of list || []) c.set(x.party.name, (c.get(x.party.name) || 0) + 1); const top = [...c.entries()].sort((a, b) => b[1] - a[1]); return top.length ? top[0][0] + (top.length > 1 ? ' & more' : '') : ''; }

  // ---- the room, laid out like the printed chart: 7 across, the stage in the middle with tables 6 and 7 in front of it ----
  const SPOT = { 1: [1, 1], 2: [1, 2], 3: [1, 6], 31: [1, 7], 4: [2, 1], 5: [2, 2], 8: [2, 6], 9: [2, 7] };
  for (let i = 0; i < 21; i++) SPOT[10 + i] = [3 + Math.floor(i / 7), 1 + (i % 7)];
  const spot = (n) => SPOT[n] || [6 + Math.floor((n - 32) / 7), 1 + ((n - 32) % 7)];

  function tableBtn(n, seated) { const t = tableInfo(n), list = seated.get(n) || [], k = list.length;
    const state = k > t.cap ? 'over' : k === t.cap ? 'full' : k ? 'some' : 'none'; const name = t.label || autoLabel(list);
    const onStage = n === 6 || n === 7; const [r, c] = spot(n);
    return `<button type="button" class="st-t ${state}${S.open === n ? ' open' : ''}" data-st-table="${n}" ${onStage ? '' : `style="grid-row:${r};grid-column:${c}"`} aria-label="Table ${n}${name ? ', ' + esc(name) : ''}: ${k} of ${t.cap} seats filled">
      <span class="n">Table ${n}</span><b>${esc(name) || '&nbsp;'}</b><span class="c">${k} / ${t.cap}</span></button>`; }

  function personBtn(x, withParty) { const on = S.sel.has(x.key);
    return `<button type="button" class="st-p${on ? ' on' : ''}${x.name ? '' : ' tbd'}" data-st-person="${esc(x.key)}" aria-pressed="${on}" ${canEdit() ? 'draggable="true"' : 'disabled'}>
      <span>${esc(x.label)}${x.name ? '' : ' <i>name to come</i>'}</span>${withParty ? `<small>${esc(x.party.name)}</small>` : ''}</button>`; }

  function sidePanel(ps, seated) { const edit = canEdit();
    if (S.open) { const n = S.open, t = tableInfo(n), list = (seated.get(n) || []).slice().sort((a, b) => a.party.name.localeCompare(b.party.name) || a.key.localeCompare(b.key, undefined, { numeric: true }));
      return `<div class="panel st-side"><header><h2>Table ${n}</h2><button class="btn" type="button" data-st="close-table">Back to Everyone</button></header><div class="st-pad">
        ${edit ? `<div class="st-two"><label class="field" for="st-label">Table name<input id="st-label" maxlength="40" value="${esc(t.label)}" placeholder="${esc(autoLabel(list)) || 'Optional'}"></label><label class="field" for="st-cap">Seats<input id="st-cap" type="number" min="1" max="30" step="1" value="${t.cap}"></label></div>
        <button class="btn" type="button" data-st="save-table" style="justify-self:start">Save Table</button>` : ''}
        <span class="label" style="color:var(--muted)">${list.length} of ${t.cap} seats filled${list.length > t.cap ? ' · over by ' + (list.length - t.cap) : ''}</span>
        ${list.length ? `<div class="st-list">${list.map((x) => personBtn(x, true)).join('')}</div>${edit ? `<div class="st-row"><button class="btn" type="button" data-st="pick-table">Select Everyone Here</button></div><p class="note" style="margin:0">Tap people to select them, then tap another table to move them.</p>` : ''}`
          : `<p class="note" style="margin:0">Nobody is at this table yet.${edit ? ' Go back to everyone, select people, then tap this table.' : ''}</p>`}
      </div></div>`; }
    const q = S.q.trim().toLowerCase(); const hit = (p) => !q || p.name.toLowerCase().includes(q) || p.people.some((x) => x.label.toLowerCase().includes(q));
    const waiting = ps.filter((p) => p.people.some((x) => !x.table) && hit(p));
    const done = q ? ps.filter((p) => p.people.every((x) => x.table) && hit(p)) : [];
    const group = (p, only) => { const list = p.people.filter(only); const allOn = list.length && list.every((x) => S.sel.has(x.key));
      return `<div class="st-g"><div class="st-gh"><div><b>${esc(p.name)}</b><span class="note">${esc(p.kind)} · ${p.seats} seat${p.seats > 1 ? 's' : ''}${p.names.length < p.seats ? ` · ${p.seats - p.names.length} name${p.seats - p.names.length > 1 ? 's' : ''} to come` : ''}</span></div>
        <div class="st-row">${edit && list.length > 1 ? `<button class="btn" type="button" data-st="pick-party" data-id="${esc(p.id)}" aria-pressed="${!!allOn}">${allOn ? 'Unselect' : `Select All ${list.length}`}</button>` : ''}${edit && p.manual ? `<button class="btn" type="button" data-st="edit-manual" data-id="${esc(p.manual.id)}">Edit</button>` : ''}</div></div>
        <div class="st-list">${p.people.filter(only).map((x) => `${personBtn(x, false)}`).join('')}</div>
        ${p.people.some((x) => x.table) ? `<span class="note">${p.people.filter((x) => !only(x)).length ? 'Others in this group are at' : 'Seated at'} ${[...new Set(p.people.filter((x) => x.table).map((x) => 'Table ' + x.table))].join(', ')}</span>` : ''}</div>`; };
    return `<div class="panel st-side"><header><h2>Not Seated Yet</h2><span class="note">${ps.reduce((n, p) => n + p.people.filter((x) => !x.table).length, 0)} people</span></header><div class="st-pad">
      <label class="search" for="st-q"><input id="st-q" placeholder="Find a person or group" value="${esc(S.q)}" aria-label="Find a person or group"></label>
      ${waiting.length ? waiting.map((p) => group(p, (x) => !x.table)).join('') : `<p class="note" style="margin:0">${q ? 'Nobody waiting matches that.' : ps.length ? 'Everyone has a table.' : 'No one has dinner seats yet. Sponsors with seats and ticket buyers show up here on their own.'}</p>`}
      ${done.length ? `<span class="label" style="color:var(--muted)">Already seated</span>${done.map((p) => group(p, () => true)).join('')}` : ''}
    </div></div>`; }

  function page() {
    css();
    const head = `<div class="ph"><div><span class="label">Guests &amp; Sponsors</span><h1>Seating Chart</h1><p>Tap people to select them, then tap a table. You can also drag them. Everything saves as you go.</p></div>`;
    if (!S.data) { if (!S.err && !S.loading) load(); return `${head}</div><div class="panel" style="padding:16px 18px"><p class="note" style="margin:0">${S.err ? esc(S.err) : 'Setting the tables…'}</p></div>`; }
    const edit = canEdit(), ps = parties(), seated = byTable(ps), all = ps.flatMap((p) => p.people);
    for (const k of [...S.sel]) if (!all.some((x) => x.key === k)) S.sel.delete(k);
    const nSeated = all.filter((x) => x.table).length, used = seated.size, tbd = all.filter((x) => !x.name).length;
    const caps = Array.from({ length: S.data.count }, (_, i) => tableInfo(i + 1).cap).reduce((a, b) => a + b, 0);
    const nums = Array.from({ length: S.data.count }, (_, i) => i + 1), stage = nums.filter((n) => n === 6 || n === 7), floor = nums.filter((n) => n !== 6 && n !== 7);
    const selSeated = [...S.sel].some((k) => (S.data.seats || {})[k]);
    return `${head}<div class="actions">${edit ? `${priv() ? '<button class="btn" type="button" data-st="add-manual">Add People by Hand</button>' : ''}<button class="btn" type="button" data-st="add-table">Add a Table</button>${S.data.count > 31 && !(seated.get(S.data.count) || []).length ? `<button class="btn" type="button" data-st="del-table">Remove Table ${S.data.count}</button>` : ''}` : '<span class="readonly">View only</span>'}<button class="btn primary" type="button" data-st="print">Print</button></div></div>
    <div class="summary"><div><b>${nSeated} of ${all.length}</b><span>People seated</span></div><div><b>${used} of ${S.data.count}</b><span>Tables in use</span></div><div><b>${caps}</b><span>Seats at the tables</span></div><div><b>${tbd}</b><span>Names still to come</span></div></div>
    ${edit ? `<div class="st-bar${S.sel.size ? ' on' : ''}" role="status">${S.sel.size ? `<span><b>${S.sel.size} selected.</b> Tap a table to seat them there, or choose one:</span>` : ''}${S.sel.size ? `<span class="st-row"><select class="sel" id="st-go" aria-label="Seat them at"><option value="">Seat at…</option>${nums.map((n) => { const t = tableInfo(n), k = (seated.get(n) || []).length, nm = t.label || autoLabel(seated.get(n)); return `<option value="${n}">Table ${n}${nm ? ' · ' + esc(nm) : ''} (${k}/${t.cap})</option>`; }).join('')}</select>${selSeated ? '<button class="btn" type="button" data-st="unseat">Take Off Their Table</button>' : ''}<button class="btn" type="button" data-st="clear">Clear</button></span>` : ''}</div>` : ''}
    <div class="st-wrap"><div class="panel st-roomwrap"><div class="st-room" style="grid-template-rows:repeat(${Math.max(5, spot(S.data.count)[0])},auto)">
      <div class="st-stage"><span>Main Stage</span><div>${stage.map((n) => tableBtn(n, seated)).join('')}</div></div>
      ${floor.map((n) => tableBtn(n, seated)).join('')}</div></div>
      ${sidePanel(ps, seated)}</div>`; }

  // ---- actions ----
  const seatAt = (keys, n) => { const t = tableInfo(n), now = Object.values(S.data.seats || {}).filter((v) => v === n).length, moving = keys.filter((k) => S.data.seats[k] !== n);
    if (!moving.length) return; for (const k of moving) S.data.seats[k] = n; S.sel.clear(); show();
    const over = now + moving.length - t.cap;
    ops(moving.map((k) => ['seat', k, n]), `${moving.length} ${moving.length === 1 ? 'person' : 'people'} seated at Table ${n}${over > 0 ? `, which is now ${over} over its ${t.cap} seats` : ''}`); };
  function manualForm(m) { X.layer(`<div class="modal"><button class="scrim" data-close aria-label="Close"></button><form class="box" id="stManual" role="dialog" aria-modal="true" aria-label="Add people by hand" style="max-width:520px">
    <button class="x" type="button" data-close aria-label="Close">×</button>
    <span class="label" style="color:var(--pink)">Seating chart</span><h3>${m ? 'Edit This Group' : 'Add People by Hand'}</h3>
    <p class="note">For anyone who is not a sponsor or a ticket buyer on the website: a table you are holding, staff, speakers, someone who paid by check.</p>
    <label class="field" for="stm-name">Group name<input id="stm-name" maxlength="80" required value="${esc(m ? m.name : '')}" placeholder="Village table, Staff, The Smith family"></label>
    <label class="field" for="stm-seats">How many seats<input id="stm-seats" type="number" min="1" max="30" step="1" required value="${m ? m.seats : 10}"></label>
    <label class="field" for="stm-names">Names, one on each line (add them later if you don't know yet)<textarea id="stm-names" rows="6" placeholder="First and last name">${esc(m ? (m.names || []).join('\n') : '')}</textarea></label>
    <p class="err" id="stm-err" role="alert"></p>
    <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:space-between"><span class="st-row"><button class="btn primary" type="submit">Save</button><button class="btn" type="button" data-close>Cancel</button></span>${m ? `<button class="btn" type="button" data-st="del-manual" data-id="${esc(m.id)}">Remove This Group</button>` : ''}</div></form></div>`);
    $('#stManual').addEventListener('submit', (e) => { e.preventDefault(); const name = $('#stm-name').value.trim(), seats = Math.floor(+$('#stm-seats').value), names = lines($('#stm-names').value);
      if (!name) { $('#stm-err').textContent = 'Give the group a name.'; return; } if (!(seats >= 1 && seats <= 30)) { $('#stm-err').textContent = 'Seats must be between 1 and 30.'; return; }
      if (names.length > seats) { $('#stm-err').textContent = `You typed ${names.length} names for ${seats} seats. Raise the seats or remove a name.`; return; }
      X.closeLayer(); ops([['manual', { id: m ? m.id : uuid(), name, seats, names }]], m ? 'Group saved' : `${name} added. Select them, then tap a table.`); }); }

  // What gets printed: each table with its people, then everyone A to Z with their table.
  function printHtml() { const ps = parties(), seated = byTable(ps), all = ps.flatMap((p) => p.people);
    const who = (x) => (x.name ? esc(x.name) : `Guest of ${esc(x.party.name)}`);
    const tables = Array.from({ length: S.data.count }, (_, i) => i + 1).map((n) => { const t = tableInfo(n), list = seated.get(n) || [];
      return `<section><h2><span>Table ${n}${t.label || autoLabel(list) ? ' · ' + esc(t.label || autoLabel(list)) : ''}</span> <small>${list.length} of ${t.cap}</small></h2>${list.length ? `<ol>${list.map((x) => `<li>${who(x)}</li>`).join('')}</ol>` : '<p>Open</p>'}</section>`; }).join('');
    const az = all.filter((x) => x.table && x.name).sort((a, b) => { const l = (s) => s.split(' ').slice(-1)[0].toLowerCase(); return l(a.name).localeCompare(l(b.name)) || a.name.localeCompare(b.name); });
    const waiting = all.filter((x) => !x.table);
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${S.year} Charity Dinner seating</title><style>body{font:13px/1.45 Helvetica,Arial,sans-serif;color:#111;margin:28px}h1{font-size:22px;margin:0 0 4px}h2{font-size:14px;margin:0 0 4px;border-bottom:1px solid #999;padding-bottom:2px;display:flex;justify-content:space-between;align-items:baseline;gap:8px}h2 small{font-weight:400;color:#555;white-space:nowrap}
      .grid{columns:3;column-gap:22px}section{break-inside:avoid;margin:0 0 14px}ol{margin:0;padding-left:20px}p{margin:0;color:#777}.az{columns:3;column-gap:22px;list-style:none;padding:0;margin:0}.az li{display:flex;justify-content:space-between;gap:8px;border-bottom:1px dotted #bbb;break-inside:avoid}
      .break{break-before:page}@media print{body{margin:10mm}}</style></head><body>
      <h1>${S.year} Charity Dinner &amp; Auction: Seating</h1><p style="margin-bottom:14px">${all.filter((x) => x.table).length} of ${all.length} people seated${waiting.length ? ` · ${waiting.length} not seated yet` : ''} · printed ${new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}</p>
      <div class="grid">${tables}</div><h1 class="break">Guests A to Z</h1><p style="margin-bottom:14px">By last name. Guests whose names we don't have yet are listed under their table only.</p><ul class="az">${az.map((x) => `<li><span>${esc(x.name)}</span><b>Table ${x.table}</b></li>`).join('')}</ul></body></html>`; }

  function wire() {
    document.addEventListener('click', (e) => { if (!X || X.VIEW !== 'seating' || !S.data) return;
      const p = e.target.closest('[data-st-person]'); if (p && canEdit()) { const k = p.dataset.stPerson; S.sel.has(k) ? S.sel.delete(k) : S.sel.add(k); show(); return; }
      const t = e.target.closest('[data-st-table]'); if (t) { const n = +t.dataset.stTable; if (S.sel.size && canEdit()) seatAt([...S.sel], n); else { S.open = S.open === n ? null : n; show(); } return; }
      const b = e.target.closest('[data-st]'); if (!b) return; const a = b.dataset.st;
      if (a === 'close-table') { S.open = null; show(); }
      else if (a === 'clear') { S.sel.clear(); show(); }
      else if (a === 'unseat') { const keys = [...S.sel].filter((k) => S.data.seats[k]); keys.forEach((k) => delete S.data.seats[k]); S.sel.clear(); show(); ops(keys.map((k) => ['seat', k, null]), `${keys.length} ${keys.length === 1 ? 'person' : 'people'} taken off their table`); }
      else if (a === 'pick-party') { const list = parties().find((x) => x.id === b.dataset.id).people.filter((x) => !x.table || S.q.trim()); const allOn = list.every((x) => S.sel.has(x.key)); list.forEach((x) => (allOn ? S.sel.delete(x.key) : S.sel.add(x.key))); show(); }
      else if (a === 'pick-table') { Object.entries(S.data.seats).forEach(([k, v]) => { if (v === S.open) S.sel.add(k); }); show(); }
      else if (a === 'save-table') { const cap = Math.floor(+$('#st-cap').value); if (!(cap >= 1 && cap <= 30)) { toast('Seats must be between 1 and 30.', true); return; } const n = S.open, row = { label: $('#st-label').value.trim(), cap }; S.data.tables[n] = row; show(); ops([['table', n, row]], `Table ${n} saved`); }
      else if (a === 'add-table') { ops([['count', S.data.count + 1]], `Table ${S.data.count + 1} added`); }
      else if (a === 'del-table') { if (S.open === S.data.count) S.open = null; ops([['count', S.data.count - 1]], 'Table removed'); }
      else if (a === 'add-manual') manualForm(null);
      else if (a === 'edit-manual') manualForm(S.data.manual.find((m) => m.id === b.dataset.id));
      else if (a === 'del-manual') { if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Sure? They lose their seats'; return; } X.closeLayer(); ops([['unmanual', b.dataset.id]], 'Group removed'); }
      else if (a === 'print') { const w = window.open('', '_blank'); if (!w) { toast('Allow pop-ups for this site to print.', true); return; } w.document.write(printHtml()); w.document.close(); w.focus(); setTimeout(() => w.print(), 300); }
    });
    document.addEventListener('change', (e) => { if (e.target.id !== 'st-go' || !S.data || !e.target.value || !S.sel.size || !canEdit()) return; seatAt([...S.sel], +e.target.value); });
    document.addEventListener('input', (e) => { if (e.target.id !== 'st-q') return; S.q = e.target.value; const at = e.target.selectionStart; show(); const i = $('#st-q'); if (i) { i.focus(); try { i.setSelectionRange(at, at); } catch (x) {} } });
    // Dragging: one person, or everyone selected if the person dragged is part of the selection.
    document.addEventListener('dragstart', (e) => { const p = e.target.closest && e.target.closest('[data-st-person]'); if (!p || !canEdit()) return; const k = p.dataset.stPerson;
      S.drag = S.sel.has(k) ? [...S.sel] : [k]; e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', S.drag.join(',')); } catch (x) {} });
    document.addEventListener('dragover', (e) => { const t = S.drag && e.target.closest && e.target.closest('[data-st-table]'); if (!t) return; e.preventDefault(); t.classList.add('drop'); });
    document.addEventListener('dragleave', (e) => { const t = e.target.closest && e.target.closest('[data-st-table]'); if (t) t.classList.remove('drop'); });
    document.addEventListener('drop', (e) => { const t = S.drag && e.target.closest && e.target.closest('[data-st-table]'); if (!t) return; e.preventDefault(); const keys = S.drag; S.drag = null; seatAt(keys, +t.dataset.stTable); });
    document.addEventListener('dragend', () => { S.drag = null; document.querySelectorAll('.st-t.drop').forEach((x) => x.classList.remove('drop')); });
  }

  let styled = false;
  function css() { if (styled) return; styled = true; const el = document.createElement('style'); el.textContent = `
  .st-wrap{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:16px;align-items:start}
  .st-roomwrap{overflow-x:auto;padding:18px}
  .st-room{display:grid;grid-template-columns:repeat(7,minmax(84px,1fr));gap:12px;min-width:700px}
  .st-stage{grid-row:1/3;grid-column:3/6;background:var(--navy);border-radius:14px;display:grid;grid-template-rows:1fr auto;justify-items:center;padding:14px 12px 12px;gap:8px}
  .st-stage > span{align-self:center;font-family:var(--mono);font-size:.74rem;letter-spacing:.2em;text-transform:uppercase;color:var(--sky)}
  .st-stage > div{display:grid;grid-template-columns:repeat(2,minmax(84px,104px));gap:16px}
  .st-t{aspect-ratio:1;border-radius:50%;border:2px dashed var(--line);background:var(--surface);color:var(--ink);cursor:pointer;display:grid;align-content:center;justify-items:center;gap:1px;padding:6px;font:inherit;min-width:0;width:100%}
  .st-t .n{font-family:var(--mono);font-size:.6rem;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
  .st-t b{font-size:.74rem;line-height:1.15;font-weight:700;max-width:100%;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;text-align:center;overflow-wrap:anywhere}
  .st-t .c{font-size:.74rem;font-variant-numeric:tabular-nums;color:var(--muted)}
  .st-t.some{border-style:solid;border-color:var(--teal)}
  .st-t.full{border-style:solid;border-color:var(--ok);background:var(--ok-bg)}.st-t.full .c{color:var(--ok);font-weight:700}
  .st-t.over{border-style:solid;border-color:var(--bad);background:var(--bad-bg)}.st-t.over .c{color:var(--bad);font-weight:700}
  .st-t:hover,.st-t.drop{border-color:var(--pink);border-style:solid}.st-t.drop{box-shadow:0 0 0 4px var(--pink-pale)}
  .st-t.open{box-shadow:0 0 0 4px var(--sky)}
  .st-t:focus-visible,.st-p:focus-visible{outline:3px solid var(--pink);outline-offset:2px}
  .st-side{position:sticky;top:12px;max-height:calc(100vh - 24px);display:grid;grid-template-rows:auto 1fr}
  .st-side > header h2{margin:0;font-size:1.05rem}
  .st-pad{padding:14px 16px 16px;display:grid;gap:12px;overflow-y:auto;align-content:start}
  .st-g{display:grid;gap:8px;padding-top:12px;border-top:1px solid var(--line)}
  .st-gh{display:flex;justify-content:space-between;gap:10px;align-items:flex-start}.st-gh > div:first-child{display:grid;min-width:0}
  .st-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
  .st-list{display:flex;flex-wrap:wrap;gap:6px}
  .st-p{font:inherit;font-size:.86rem;border:1px solid var(--line);background:var(--surface-2);color:var(--ink);border-radius:10px;padding:6px 10px;cursor:pointer;display:grid;text-align:left;max-width:100%}
  .st-p[draggable=true]{cursor:grab}.st-p small{font-size:.72rem;color:var(--muted)}.st-p i{color:var(--muted);font-size:.78rem}
  .st-p.tbd{border-style:dashed}
  .st-p.on{background:var(--navy);border-color:var(--navy);color:#fff}.st-p.on small,.st-p.on i{color:var(--sky)}
  .st-two{display:grid;grid-template-columns:1fr 90px;gap:10px}
  .st-bar{min-height:46px;display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;justify-content:space-between;padding:8px 14px;border-radius:12px;border:1px dashed var(--line);color:var(--muted);position:sticky;top:66px;z-index:3;background:var(--bg)}
  .st-bar.on{border:1px solid var(--pink);background:var(--pink-pale);color:var(--ink)}
  .st-bar:not(.on)::before{content:'Nobody selected. Tap a table to see who is sitting there.';font-size:.88rem}
  @media (max-width:980px){.st-wrap{grid-template-columns:1fr}.st-side{position:static;max-height:none}}`; document.head.appendChild(el); }

  return { init(ctx) { X = ctx; wire(); }, page, reset() { S.data = null; S.err = ''; S.sel.clear(); }, _print: () => printHtml() };
})();
