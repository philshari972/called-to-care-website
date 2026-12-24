/* Basket Tracker: every auction basket for the Charity Dinner in one list.
   Website baskets (the ones donors give or claim on the Charity Dinner page) come in by themselves; other baskets are added here.
   For each one: who is donating it, which committee member is responsible, and whether we have it in hand.
   Loaded by admin/index.html, which hands over its helpers with BASKETS.init({...}) (kept here as X).
   Everything is read and saved through netlify/functions/basket-tracker.mjs, which also feeds a Google Sheet. */
const BASKETS = (() => {
  let X = null;
  const $ = (q) => X.$(q), esc = (v) => X.esc(v), toast = (...a) => X.toast(...a);
  const S = { data: null, loading: false, err: '', q: '', f: 'all' };
  const show = () => { if (X.VIEW === 'baskets') X.render(); };
  const money = (n) => n == null ? '' : '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const day = (t) => t ? new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '';

  async function fn(body) { const { data: { session } } = await X.SB.auth.getSession();
    const r = await fetch('/.netlify/functions/basket-tracker', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (session && session.access_token) }, body: JSON.stringify(body) });
    const o = await r.json().catch(() => ({})); if (!r.ok || !o.ok) throw new Error(o.error || 'That did not work just now. Please try again.'); return o; }
  async function load() { if (S.loading) return; S.loading = true; S.err = '';
    try { S.data = await fn({ action: 'list' }); } catch (x) { S.err = x.message; }
    S.loading = false; show(); }
  const take = (o) => { S.data = { ...S.data, rows: o.rows, year: o.year }; };
  const canEdit = () => !!(S.data && S.data.canEdit);

  let styled = false;
  function css() { if (styled) return; styled = true; const el = document.createElement('style'); el.textContent = `
  .bk-got{display:inline-flex;align-items:center;gap:8px;border:1px solid var(--line);background:var(--surface);border-radius:999px;padding:6px 12px 6px 8px;font:inherit;font-size:.82rem;font-weight:600;cursor:pointer;white-space:nowrap}
  .bk-got i{width:18px;height:18px;border-radius:50%;border:2px solid var(--muted);display:grid;place-items:center;font-style:normal;font-size:.7rem;line-height:1;color:transparent}
  .bk-got.on{background:#E6F3EC;border-color:#BFDFCB;color:#1F6B45}.bk-got.on i{background:#1F6B45;border-color:#1F6B45;color:#fff}
  .bk-got[disabled]{opacity:.55;cursor:default}
  .bk-who{font:inherit;font-size:.86rem;border:1px solid var(--line);border-radius:10px;padding:7px 9px;background:var(--surface);max-width:190px;width:100%}
  .bk-who.none{color:var(--muted);border-style:dashed}
  .bk-table td{vertical-align:top}.bk-table .sub{display:block}
  .bk-src{font-size:.68rem;font-weight:700;letter-spacing:.04em;padding:2px 8px;border-radius:999px;white-space:nowrap}
  .bk-src.web{background:var(--sky-pale);color:var(--teal)}.bk-src.oth{background:#F3E9F7;color:#6B3A86}`; document.head.appendChild(el); }

  const FILTERS = [['all', 'All'], ['website', 'Website list'], ['other', 'Other baskets'], ['open', 'Not claimed yet'], ['tocollect', 'Still to collect'], ['collected', 'Collected'], ['nobody', 'No committee member']];
  const pass = (r) => S.f === 'website' ? r.source === 'website' : S.f === 'other' ? r.source === 'other' : S.f === 'open' ? !r.claimed : S.f === 'tocollect' ? r.claimed && !r.collected
    : S.f === 'collected' ? r.collected : S.f === 'nobody' ? !r.committee_member : true;
  const found = (r) => { const q = S.q.trim().toLowerCase(); return !q || [r.title, r.donor_name, r.committee_member, r.notes, r.description, r.status].some((v) => String(v || '').toLowerCase().includes(q)); };

  // The people who can be responsible: the Charity Dinner Committee segment, plus anyone already named on a basket.
  // An entry that lists several people at once ("Donna, Kris, Amanda") is never offered as a choice.
  const oneName = (n) => !!n && !/[,;&\/]| and /i.test(n);
  function people() { const d = S.data; return [...new Set([...(d.committee || []), ...d.rows.map((r) => r.committee_member)].filter(oneName))].sort((a, b) => a.localeCompare(b)); }
  // A basket keeps showing whoever is on it now, even if that entry is not offered to the others.
  const whoSelect = (r) => `<select class="bk-who${r.committee_member ? '' : ' none'}" data-bk-who="${r.id}" aria-label="Committee member for ${esc(r.title)}"><option value="">Nobody yet</option>${[...new Set([...people(), ...(r.committee_member ? [r.committee_member] : [])])].map((n) => `<option${n === r.committee_member ? ' selected' : ''}>${esc(n)}</option>`).join('')}<option value="__other">Someone else…</option></select>`;

  function page() {
    css();
    const head = `<div class="ph"><div><span class="label">Auction</span><h1>Basket Tracker</h1><p>Every auction basket in one place: who is donating it, who on the committee is responsible, and whether we have it.</p></div>`;
    if (!S.data) { if (!S.err && !S.loading) load(); return `${head}</div><div class="panel" style="padding:16px 18px"><p class="note" style="margin:0">${S.err ? esc(S.err) : 'Gathering the baskets…'}</p></div>`; }
    const edit = canEdit(), all = S.data.rows, rows = all.filter(pass).filter(found);
    const claimed = all.filter((r) => r.claimed), got = all.filter((r) => r.collected), web = all.filter((r) => r.source === 'website');
    const n = (f) => all.filter((r) => { const k = S.f; S.f = f; const v = pass(r); S.f = k; return v; }).length;
    return `${head}${edit ? `<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" type="button" data-bk="formlink">Team Form Link</button><button class="btn" type="button" data-bk="sheet">Google Sheet</button><button class="btn" type="button" data-bk="export">Export</button><button class="btn primary" type="button" data-bk="add">Add a Basket</button></div>` : ''}</div>
    <div class="panel" style="padding:16px 18px"><div class="summary">
      <div><b>${all.length}</b><span>Baskets in all</span></div>
      <div><b>${web.filter((r) => r.claimed).length} of ${web.length}</b><span>Website baskets claimed</span></div>
      <div><b>${all.length - web.length}</b><span>Other baskets committed</span></div>
      <div><b>${claimed.length - got.length}</b><span>Still to collect</span></div>
      <div style="background:var(--navy);border-color:var(--navy)"><b style="color:#fff">${got.length}</b><span style="color:var(--sky)">Collected</span></div>
    </div></div>
    <div class="toolbar"><label class="search" for="bkq">${X.ic('search')}<input id="bkq" placeholder="Search baskets, donors or committee members" value="${esc(S.q)}"></label>
      <div class="seg" role="group" aria-label="Show">${FILTERS.map(([k, l]) => `<button type="button" class="${S.f === k ? 'on' : ''}" data-bk-f="${k}">${l}${k === 'all' ? '' : ' · ' + n(k)}</button>`).join('')}</div></div>
    <div class="panel"><div class="tablewrap"><table class="bk-table"><thead><tr><th>Basket</th><th>Donated by</th><th>Committee member</th><th>Collected</th><th>Notes</th>${edit ? '<th></th>' : ''}</tr></thead><tbody>
    ${rows.length ? rows.map((r) => `<tr>
      <td><b>${esc(r.title)}</b> <span class="bk-src ${r.source === 'website' ? 'web' : 'oth'}">${r.source === 'website' ? 'Website' : 'Other'}</span>${r.via_form ? '<span class="sub">Added through the team form</span>' : ''}${r.value != null ? `<span class="sub">${r.source === 'website' ? 'Cost ' : 'Value '}${money(r.value)}</span>` : ''}${r.description ? `<span class="sub">${esc(r.description.length > 90 ? r.description.slice(0, 90) + '…' : r.description)}</span>` : ''}</td>
      <td>${r.claimed ? (r.donor_name ? `<b>${esc(r.donor_name)}</b>` : '<span class="note">Name not recorded</span>') + (r.donor_contact ? `<span class="sub">${esc(r.donor_contact)}</span>` : '') + (r.source === 'website' ? `<span class="sub">${r.how === 'fill' ? 'Filling it themselves' : 'Paid for it: we fill it'}</span>` : '') : '<span class="pill s-off">Not claimed yet</span>'}</td>
      <td>${edit ? whoSelect(r) : (r.committee_member ? esc(r.committee_member) : '<span class="note">Nobody yet</span>')}</td>
      <td>${r.claimed ? `<button type="button" class="bk-got${r.collected ? ' on' : ''}" data-bk-got="${r.id}" aria-pressed="${r.collected}" ${edit ? '' : 'disabled'}><i>✓</i>${r.collected ? 'Collected' + (r.collected_at ? ' ' + day(r.collected_at) : '') : 'Not yet'}</button>` : '<span class="note">—</span>'}</td>
      <td>${r.notes ? esc(r.notes) : ''}</td>
      ${edit ? `<td><button class="btn" type="button" style="padding:6px 12px;font-size:.82rem" data-bk-edit="${r.id}">${r.source === 'website' ? 'Notes' : 'Edit'}</button></td>` : ''}</tr>`).join('')
      : `<tr><td colspan="${edit ? 6 : 5}"><p class="note" style="margin:10px 0">${all.length ? 'No baskets match.' : 'No baskets yet. Website baskets appear here by themselves; press Add a Basket for any others.'}</p></td></tr>`}
    </tbody></table></div>
    <p class="note" style="margin:0;padding:12px 18px">Website baskets come from Donor Baskets: add, price, or mark one given by hand there, and it shows up here. Baskets that are not on the website are added with Add a Basket.</p></div>`;
  }

  const row = (id) => S.data.rows.find((r) => r.id === id);
  async function track(r, change, done) {
    Object.assign(r, 'collected' in change ? { collected: change.collected, collected_at: change.collected ? new Date().toISOString() : null } : {}, 'committee_member' in change ? { committee_member: change.committee_member } : {}); show();
    try { take(r.source === 'website' ? await fn({ action: 'track', id: r.id, ...change }) : await fn({ action: 'save', id: r.id, title: r.title, description: r.description, donor_name: r.donor_name, donor_contact: r.donor_contact, est_value: r.value == null ? '' : r.value, notes: r.notes, committee_member: r.committee_member, collected: r.collected })); if (done) toast(done); }
    catch (x) { toast(x.message, true); S.data = null; }
    show(); }

  function form(r) {
    const web = r && r.source === 'website', isNew = !r; r = r || { title: '', description: '', donor_name: '', donor_contact: '', value: null, committee_member: '', collected: false, notes: '' };
    const names = people();
    X.layer(`<div class="modal"><button class="scrim" data-close aria-label="Close"></button><form class="box" id="bkForm" role="dialog" aria-modal="true" aria-label="Basket" style="max-width:600px">
      <button class="x" type="button" data-close aria-label="Close">×</button>
      <span class="label" style="color:var(--pink)">${web ? 'Website basket' : 'Other basket'}</span><h3>${isNew ? 'Add a Basket' : esc(r.title)}</h3>
      ${web ? `<p class="note">${r.claimed ? `Donated by <b>${esc(r.donor_name || 'name not recorded')}</b>${r.donor_contact ? ' (' + esc(r.donor_contact) + ')' : ''}. ${r.how === 'fill' ? 'They are filling it themselves.' : 'They paid for it, so we fill it.'}` : 'Nobody has claimed this one yet.'} The basket itself is changed under Donor Baskets.</p>`
      : `<p class="note">For a basket someone has promised that is not on the website list.</p>
        <label class="field" for="bk-title">Basket<input id="bk-title" maxlength="120" required value="${esc(r.title)}" placeholder="Golf Foursome"></label>
        <label class="field" for="bk-desc">What is in it (optional)<textarea id="bk-desc" maxlength="2000" rows="2" style="min-height:64px;height:64px">${esc(r.description)}</textarea></label>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px">
          <label class="field" for="bk-donor">Who is donating it<input id="bk-donor" maxlength="160" value="${esc(r.donor_name)}" placeholder="Person or business"></label>
          <label class="field" for="bk-contact">Their phone or email<input id="bk-contact" maxlength="200" value="${esc(r.donor_contact)}"></label>
        </div>
        <label class="field" for="bk-value" style="max-width:220px">Estimated value (optional)<input id="bk-value" type="number" min="0" step="1" inputmode="decimal" value="${r.value == null ? '' : r.value}"></label>`}
      <label class="field" for="bk-who">Committee member responsible<input id="bk-who" maxlength="120" list="bk-people" value="${esc(r.committee_member)}" placeholder="Start typing a name"><datalist id="bk-people">${names.map((n) => `<option value="${esc(n)}">`).join('')}</datalist></label>
      ${web && !r.claimed ? '' : `<label style="display:flex;gap:8px;align-items:center;font-size:.95rem"><input type="checkbox" id="bk-got"${r.collected ? ' checked' : ''} style="width:18px;height:18px"> We have collected this basket</label>`}
      <label class="field" for="bk-notes">Notes<textarea id="bk-notes" maxlength="1000" rows="2" style="min-height:64px;height:64px" placeholder="Pick-up plans, what is still needed…">${esc(r.notes)}</textarea></label>
      <p class="err" id="bk-err" role="alert"></p>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn primary" type="submit">Save</button><button class="btn" type="button" data-close>Cancel</button>${!web && !isNew ? '<button class="btn" type="button" id="bk-del" style="margin-left:auto">Remove This Basket</button>' : ''}</div></form></div>`);
    const f = $('#bkForm'), v = (id) => { const el = $(id); return el ? el.value : undefined; }, got = () => { const el = $('#bk-got'); return el ? el.checked : undefined; };
    f.addEventListener('submit', async (e) => { e.preventDefault(); const sb = f.querySelector('[type=submit]'); sb.disabled = true;
      try {
        const body = web ? { action: 'track', id: r.id, committee_member: v('#bk-who'), notes: v('#bk-notes'), ...(got() === undefined ? {} : { collected: got() }) }
          : { action: 'save', ...(isNew ? {} : { id: r.id }), title: v('#bk-title'), description: v('#bk-desc'), donor_name: v('#bk-donor'), donor_contact: v('#bk-contact'), est_value: v('#bk-value'), committee_member: v('#bk-who'), notes: v('#bk-notes'), collected: !!got() };
        take(await fn(body)); X.closeLayer(); show(); toast(isNew ? 'Basket added' : 'Saved');
      } catch (x) { $('#bk-err').textContent = x.message; sb.disabled = false; } });
    const del = $('#bk-del'); if (del) del.addEventListener('click', async () => { if (!del.dataset.sure) { del.dataset.sure = '1'; del.textContent = 'Sure? This cannot be undone'; return; } del.disabled = true;
      try { take(await fn({ action: 'delete', id: r.id })); X.closeLayer(); show(); toast('Basket removed'); } catch (x) { $('#bk-err').textContent = x.message; del.disabled = false; } });
  }

  async function sheet(action) { let o; try { o = await fn({ action: action || 'sheet' }); } catch (x) { toast(x.message, true); return; }
    const formula = `=IMPORTDATA("${o.url}")`;
    X.layer(`<div class="modal"><button class="scrim" data-close aria-label="Close"></button><div class="box" role="dialog" aria-modal="true" aria-label="Google Sheet" style="max-width:640px">
      <button class="x" data-close aria-label="Close">×</button>
      <span class="label" style="color:var(--pink)">Basket Tracker</span><h3>A Google Sheet That Updates Itself</h3>
      <p class="note">Make a new Google Sheet, click cell A1, paste this and press Enter. If Google asks, choose Allow access. The sheet fills in with every basket and keeps itself current: it checks about once an hour and every time the sheet is opened.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><input class="input" readonly value="${esc(formula)}" style="flex:1;min-width:220px;font-size:13px" onfocus="this.select()"><button class="btn primary" type="button" id="bk-copy">Copy</button></div>
      <p class="note">Share the sheet with committee members as <b>Viewer</b>. Baskets are entered here in the dashboard, not in the sheet: anything typed over the list in the sheet stops it from loading. The sheet shows donors' names and contact details, so share it only with people who should see them.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:space-between"><button class="btn" data-close>Close</button><button class="btn" type="button" id="bk-newlink">Make a New Private Link</button></div></div></div>`);
    $('#bk-copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(formula); } catch (x) { const i = $('#bk-copy').previousElementSibling; i.focus(); i.select(); try { document.execCommand('copy'); } catch (y) {} } toast('Copied. Paste it into cell A1.'); });
    const nw = $('#bk-newlink'); nw.addEventListener('click', () => { if (!nw.dataset.sure) { nw.dataset.sure = '1'; nw.textContent = 'Sure? Old sheets will stop updating'; return; } sheet('sheet-new').then(() => toast('New link made. Paste the new formula into your sheet.')); });
  }

  // The simple address of the form team members use to add their own baskets, with no dashboard login. Staff can turn it off.
  async function formLink(body) { let o; try { o = await fn(body || { action: 'form-link' }); } catch (x) { toast(x.message, true); return; }
    X.layer(`<div class="modal"><button class="scrim" data-close aria-label="Close"></button><div class="box" role="dialog" aria-modal="true" aria-label="Team form" style="max-width:640px">
      <button class="x" data-close aria-label="Close">×</button>
      <span class="label" style="color:var(--pink)">Basket Tracker</span><h3>A Form for Your Team</h3>
      <p class="note">Send this address to the team members collecting baskets. They fill in a short form for each basket they got donated, and it lands here as an Other basket with their name as the committee member. They do not need a login and cannot see the tracker, the donors or anything else in the dashboard.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><input class="input" readonly value="${esc(o.url.replace(/^https?:\/\//, ''))}" style="flex:1;min-width:220px" onfocus="this.select()"><button class="btn primary" type="button" id="bk-fcopy">Copy</button></div>
      <p class="note" style="margin-bottom:0"><b>The form is ${o.on ? 'open' : 'closed'}.</b> ${o.on ? 'Anyone who knows the address can add a basket, and you get an email each time one is added. Turn it off when the team is done, or if you start seeing baskets you do not recognize.' : 'Nobody can add a basket through it until you turn it back on.'}</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:space-between"><button class="btn" data-close>Close</button><button class="btn" type="button" id="bk-ftoggle">${o.on ? 'Turn the Form Off' : 'Turn the Form On'}</button></div></div></div>`);
    $('#bk-fcopy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(o.url); } catch (x) { const i = $('#bk-fcopy').previousElementSibling; i.focus(); i.select(); try { document.execCommand('copy'); } catch (y) {} } toast('Copied. Paste it into a text or an email.'); });
    $('#bk-ftoggle').addEventListener('click', () => formLink({ action: 'form-toggle', on: !o.on }).then(() => toast(o.on ? 'The team form is off' : 'The team form is on')));
  }

  function exportList() { const q = X.csvq, rows = S.data.rows;
    X.download(`baskets-${S.data.year}.csv`, [['Basket', 'List', 'Status', 'Donated By', 'Donor Contact', 'Committee Member', 'Collected', 'Value', "What's In It", 'Notes'],
      ...rows.map((r) => [r.title, r.source === 'website' ? 'Website list' : 'Other basket', r.status, r.donor_name, r.donor_contact, r.committee_member, r.claimed ? (r.collected ? 'Yes' : 'Not yet') : '', r.value == null ? '' : r.value, r.description, r.notes])].map((r) => r.map(q).join(',')).join('\n')); }

  function init(x) { X = x;
    document.addEventListener('click', (e) => { if (!X || X.VIEW !== 'baskets' || !S.data) return; const t = e.target;
      const f = t.closest('[data-bk-f]'); if (f) { S.f = f.dataset.bkF; return show(); }
      const a = t.closest('[data-bk]'); if (a) { if (a.dataset.bk === 'add') form(null); if (a.dataset.bk === 'sheet') sheet(); if (a.dataset.bk === 'formlink') formLink(); if (a.dataset.bk === 'export') exportList(); return; }
      const ed = t.closest('[data-bk-edit]'); if (ed) { const r = row(ed.dataset.bkEdit); if (r) form(r); return; }
      const g = t.closest('[data-bk-got]'); if (g && !g.disabled) { const r = row(g.dataset.bkGot); if (r) track(r, { collected: !r.collected }, r.collected ? 'Marked not collected' : 'Marked collected'); } });
    document.addEventListener('change', (e) => { if (!X || X.VIEW !== 'baskets' || !S.data) return; const s = e.target.closest('[data-bk-who]'); if (!s) return; const r = row(s.dataset.bkWho); if (!r) return;
      if (s.value === '__other') { s.value = r.committee_member; form(r); setTimeout(() => { const el = $('#bk-who'); if (el) { el.focus(); el.select(); } }, 60); return; }
      track(r, { committee_member: s.value }, s.value ? `${s.value} is on ${r.title}` : 'Committee member cleared'); });
    document.addEventListener('input', (e) => { if (!X || X.VIEW !== 'baskets' || e.target.id !== 'bkq') return; S.q = e.target.value; const at = e.target.selectionStart; show(); const el = $('#bkq'); if (el) { el.focus(); try { el.setSelectionRange(at, at); } catch (x) {} } });
  }
  return { init, page, reload: () => { S.data = null; } };
})();
