/* Support Night Volunteers: who is serving each night, where they are assigned, and messages to the team.
   Loaded by admin/index.html, which hands over its helpers and live data with CREW.init({...}) (kept here as X).
   Tables: site.night_volunteers, site.night_areas, site.night_messages (supabase/night-volunteers.sql).
   Sending email and text happens on the server (netlify/functions/night-crew.mjs). */
const CREW = (() => {
  let X = null;
  const $ = (q) => X.$(q), esc = (v) => X.esc(v), toast = (...a) => X.toast(...a), layer = (h) => X.layer(h), closeLayer = () => X.closeLayer();
  const STATUSES = ['Signed up', 'Confirmed', "Can't make it"];
  const S = { ev: null, vols: null, areas: null, msgs: [], sum: null, loading: false, missing: false, q: '' };
  const canEdit = () => X.PERMS.volunteers === 'edit';
  const nights = () => X.EVENTS.filter((e) => e.kind === 'support_night').sort((a, b) => X.D(a.starts_at) - X.D(b.starts_at));
  const nextNight = () => nights().find((e) => X.D(e.starts_at) > new Date(Date.now() - 6 * 36e5)) || nights().slice(-1)[0];
  const night = () => nights().find((e) => e.id === S.ev);
  const name = (v) => [v.first_name, v.last_name].filter(Boolean).join(' ') || '(no name)';
  const digits = (p) => String(p || '').replace(/\D/g, '').slice(-10);
  const fmtPhone = (p) => { const d = digits(p); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : String(p || '').trim(); };
  const nightName = (e) => `${X.D(e.starts_at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })} · ${e.title}`;
  const show = () => { if (X.VIEW === 'nightcrew') X.render(); };
  const active = () => (S.vols || []).filter((v) => v.status !== "Can't make it");

  async function fn(body) { const { data: { session } } = await X.SB.auth.getSession();
    return fetch('/.netlify/functions/night-crew', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (session && session.access_token) }, body: JSON.stringify(body) }).then((r) => r.json()).catch(() => ({ error: 'That did not go through. Check your connection and try again.' })); }

  async function load(evId) {
    S.loading = true; S.ev = evId; S.sum = null;
    const [a, v, m] = await Promise.all([X.SB.from('night_areas').select('*').order('sort'), X.SB.from('night_volunteers').select('*').eq('event_id', evId).order('last_name'), X.SB.from('night_messages').select('*').eq('event_id', evId).order('created_at', { ascending: false })]);
    S.loading = false;
    if (a.error || v.error) { S.missing = true; S.vols = []; S.areas = []; show(); return; }
    S.missing = false; S.areas = a.data || []; S.vols = v.data || []; S.msgs = m.data || []; show();
    fn({ action: 'summary', event_id: evId }).then((r) => { if (r && r.ok && S.ev === evId) { S.sum = r; show(); } });
  }

  const CSS = `<style>
  .cw-head{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end;justify-content:space-between}
  .cw-head h2{font-family:var(--serif);font-weight:400;font-size:2.2rem;line-height:1.05;margin:2px 0 0}
  .cw-fam{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:14px 18px;display:grid;gap:8px}
  .cw-fam ul{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:6px 22px;font-size:.9rem}
  .cw-area{display:flex;align-items:baseline;gap:10px;padding:12px 18px;background:var(--surface-2);border-bottom:1px solid var(--line);border-top:1px solid var(--line)}
  .cw-area:first-child{border-top:0}.cw-area h3{margin:0;font-size:1rem;font-weight:700}.cw-area .need{font-size:.82rem;color:var(--muted)}.cw-area .short{color:var(--pink);font-weight:700}
  .cw-row{display:grid;grid-template-columns:minmax(150px,1.3fr) minmax(170px,1.5fr) minmax(130px,1fr) minmax(130px,1fr) auto;gap:10px;align-items:center;padding:10px 18px;border-bottom:1px solid var(--line)}
  .cw-row:last-child{border-bottom:0}.cw-row .who{background:none;border:0;padding:0;text-align:left;cursor:pointer;font:inherit;color:inherit}.cw-row .who b{display:block}.cw-row .who:hover b{color:var(--teal)}
  .cw-row .sub{font-size:.82rem;color:var(--muted);overflow-wrap:anywhere}.cw-row select{width:100%}.cw-row .gone{opacity:.55}
  .cw-open{padding:10px 18px;border-bottom:1px solid var(--line);font-size:.88rem;color:var(--muted);font-style:italic}
  .cw-to{display:flex;flex-wrap:wrap;gap:8px 16px}.cw-list{max-height:210px;overflow:auto;border:1.5px solid var(--line);border-radius:10px;padding:8px 12px;display:grid;gap:6px}
  .cw-list .off{color:var(--muted)}.cw-msg{padding:12px 18px;border-bottom:1px solid var(--line);display:grid;gap:2px}.cw-msg:last-child{border-bottom:0}.cw-msg p{margin:0;font-size:.88rem;color:var(--muted);white-space:pre-wrap}
  .cw-arow{display:grid;grid-template-columns:1fr 90px auto;gap:8px;align-items:center}
  @media (max-width:900px){.cw-row{grid-template-columns:1fr 1fr}.cw-row .who{grid-column:1/-1}}
  </style>`;

  function page() {
    const list = nights();
    if (!list.length) return `<div class="panel"><div class="empty">There are no Support Nights on the calendar yet. Add one under Events and it will show up here.</div></div>`;
    if (!S.ev || !night()) { const n = nextNight(); load(n.id); return `<div class="panel"><div class="empty">Loading the volunteer list…</div></div>`; }
    if (S.vols === null || S.loading) return `<div class="panel"><div class="empty">Loading the volunteer list…</div></div>`;
    if (S.missing) return `<div class="panel"><div class="empty">One setup step first: run <b>night-volunteers.sql</b> in Supabase, then reload this page.</div></div>`;
    const ev = night(); const edit = canEdit(); const act = active(); const conf = act.filter((v) => v.status === 'Confirmed').length; const sum = S.sum;
    const q = S.q.toLowerCase(); const hit = (v) => !q || (name(v) + ' ' + v.email + ' ' + v.phone).toLowerCase().includes(q);
    const groups = [...S.areas.map((a) => a.name), ''];
    S.vols.forEach((v) => { if (v.area && !groups.includes(v.area)) groups.splice(groups.length - 1, 0, v.area); });
    const row = (v) => `<div class="cw-row"><button class="who ${v.status === "Can't make it" ? 'gone' : ''}" type="button" data-cw-edit="${v.id}" title="Open ${esc(name(v))}"><b>${esc(name(v))}</b>${v.notes ? `<span class="sub">${esc(v.notes)}</span>` : ''}</button>
      <span class="sub">${v.phone ? esc(fmtPhone(v.phone)) + (v.text_ok ? ' · texts OK' : '') : 'No phone'}<br>${v.email ? esc(v.email) : 'No email'}</span>
      <select class="sel" data-cw-area="${v.id}" aria-label="Area for ${esc(name(v))}" ${edit ? '' : 'disabled'}><option value="">Not assigned</option>${S.areas.map((a) => `<option ${a.name === v.area ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}${v.area && !S.areas.some((a) => a.name === v.area) ? `<option selected>${esc(v.area)}</option>` : ''}</select>
      <select class="sel" data-cw-status="${v.id}" aria-label="Status for ${esc(name(v))}" ${edit ? '' : 'disabled'}>${STATUSES.map((s) => `<option ${s === v.status ? 'selected' : ''}>${s}</option>`).join('')}</select>
      ${edit ? `<button class="btn ghost" type="button" data-cw-edit="${v.id}">Edit</button>` : '<span></span>'}</div>`;
    const block = (g) => { const mine = S.vols.filter((v) => (v.area || '') === g && hit(v)); const a = S.areas.find((x) => x.name === g); const have = S.vols.filter((v) => (v.area || '') === g && v.status !== "Can't make it").length;
      if (!g && !mine.length) return ''; if (q && !mine.length) return '';
      const open = a && a.needed > have ? a.needed - have : 0;
      return `<div class="cw-area"><h3>${g ? esc(g) : 'Not assigned yet'}</h3><span class="need">${have} ${have === 1 ? 'volunteer' : 'volunteers'}${a && a.needed ? ` of ${a.needed} needed` : ''}${open ? ` · <span class="short">${open} still open</span>` : ''}</span></div>
        ${mine.map(row).join('')}${!mine.length ? `<div class="cw-open">Nobody here yet.</div>` : ''}`; };
    return CSS + `<div style="display:grid;gap:18px">
    <div class="cw-head"><div><span class="label" style="color:var(--pink)">Support Night Volunteers</span><h2>${esc(X.D(ev.starts_at).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }))}</h2><p class="note" style="margin:4px 0 0">${esc(ev.title)}${ev.location ? ' · ' + esc(ev.location) : ''}</p></div>
      <label class="field" for="cw-night" style="min-width:260px">Which night<select id="cw-night">${list.map((e) => `<option value="${e.id}" ${e.id === S.ev ? 'selected' : ''}>${esc(nightName(e))}</option>`).join('')}</select></label></div>
    <div class="summary"><div><b>${act.length}</b><span>Volunteers serving</span></div><div><b>${conf}</b><span>Confirmed</span></div><div><b>${act.filter((v) => v.status === 'Signed up').length}</b><span>Signed up, not confirmed</span></div><div><b>${act.filter((v) => !v.area).length}</b><span>Not assigned yet</span></div>${sum ? `<div><b>${sum.volunteers_needed}</b><span>Childcare volunteers needed</span></div>` : ''}</div>
    ${sum ? `<div class="cw-fam"><b>${sum.families} ${sum.families === 1 ? 'family' : 'families'} registered, ${sum.kids} ${sum.kids === 1 ? 'child' : 'children'} in childcare</b><ul>${sum.groups.map((g) => `<li>${esc(g.label)}: <b>${g.kids}</b> ${g.kids === 1 ? 'child' : 'children'}, ${g.volunteers} ${g.volunteers === 1 ? 'volunteer' : 'volunteers'} needed</li>`).join('')}</ul></div>` : ''}
    <div class="toolbar">${edit ? `<button class="btn primary" data-cw-add>Add a Volunteer</button><button class="btn" data-cw-msg="email">Email the Team</button><button class="btn" data-cw-msg="text">Text the Team</button>` : ''}<button class="btn" data-cw-link>Copy the Sign-Up Link</button><button class="btn" data-cw-dl ${S.vols.length ? '' : 'disabled'}>Download the List</button>${edit ? `<button class="btn" data-cw-copy>Copy Last Night's Team</button><button class="btn" data-cw-areas>Edit Areas</button>` : ''}</div>
    <div class="panel"><header><h2>The team</h2><input type="search" id="cw-q" class="sel" style="font-weight:400;min-width:220px" value="${esc(S.q)}" placeholder="Find a volunteer" aria-label="Find a volunteer"></header>
      ${S.vols.length ? groups.map(block).join('') : `<div class="empty">Nobody is on the list for this night yet. Add a volunteer, copy last night's team, or share the sign-up link.</div>`}</div>
    <div class="panel"><header><h2>Sent to the team</h2></header>${S.msgs.length ? S.msgs.map((m) => `<div class="cw-msg"><b>${m.channel === 'text' ? 'Text' : 'Email'}${m.subject ? ': ' + esc(m.subject) : ''}</b><span class="note">${esc(X.fmtDT(X.D(m.created_at)))} · by ${esc(m.sent_by)} · sent to ${m.sent}${m.failed ? `, ${m.failed} failed` : ''}</span><p>${esc(m.body.length > 280 ? m.body.slice(0, 280) + '…' : m.body)}</p></div>`).join('') : `<div class="empty">Nothing has been sent for this night yet.</div>`}</div></div>`;
  }

  /* ---------- add / edit one volunteer ---------- */
  function volDrawer(id) { const v = id ? S.vols.find((x) => x.id === id) : { first_name: '', last_name: '', phone: '', email: '', area: '', status: 'Confirmed', text_ok: false, notes: '' }; if (!v) return;
    layer(`<div class="drawer"><button class="scrim" data-close aria-label="Close"></button><form class="sheet" id="cwForm" data-id="${id || ''}" role="dialog" aria-modal="true" aria-label="Volunteer" novalidate>
      <button class="x" type="button" data-close aria-label="Close">×</button><span class="label" style="color:var(--pink)">${esc(nightName(night()))}</span><h2>${id ? esc(name(v)) : 'Add a Volunteer'}</h2>
      <div class="formgrid"><label class="field" for="cw-first">First Name<input id="cw-first" value="${esc(v.first_name)}" autocomplete="off"></label><label class="field" for="cw-last">Last Name<input id="cw-last" value="${esc(v.last_name)}" autocomplete="off"></label>
      <label class="field" for="cw-phone">Phone<input id="cw-phone" type="tel" value="${esc(fmtPhone(v.phone))}" autocomplete="off"></label><label class="field" for="cw-email">Email<input id="cw-email" type="email" value="${esc(v.email)}" autocomplete="off"></label>
      <label class="field" for="cw-area">Area<select id="cw-area"><option value="">Not assigned</option>${S.areas.map((a) => `<option ${a.name === v.area ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
      <label class="field" for="cw-status">Status<select id="cw-status">${STATUSES.map((s) => `<option ${s === v.status ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
      <label class="field full" for="cw-notes">Notes<textarea id="cw-notes" rows="3">${esc(v.notes)}</textarea></label></div>
      <label class="tick"><input type="checkbox" id="cw-textok" ${v.text_ok ? 'checked' : ''}> They said yes to text messages</label>
      <p class="err" id="cw-err" role="alert"></p>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn primary" type="submit">${id ? 'Save' : 'Add Volunteer'}</button><button class="btn" type="button" data-close>Cancel</button>${id ? `<button class="btn ghost" type="button" data-cw-remove="${id}" style="margin-left:auto">Take Off This Night</button>` : ''}</div>
    </form></div>`); $('#cw-first').focus(); }
  async function saveVol(fm) { const err = $('#cw-err'); err.textContent = ''; const id = fm.dataset.id;
    const row = { first_name: $('#cw-first').value.trim(), last_name: $('#cw-last').value.trim(), phone: fmtPhone($('#cw-phone').value), email: $('#cw-email').value.trim().toLowerCase(), area: $('#cw-area').value, status: $('#cw-status').value, notes: $('#cw-notes').value.trim(), text_ok: $('#cw-textok').checked, updated_at: new Date().toISOString() };
    if (!row.first_name && !row.last_name) { err.textContent = 'Add a name.'; return; }
    if (row.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(row.email)) { err.textContent = 'That email address does not look right.'; return; }
    if (row.text_ok && digits(row.phone).length !== 10) { err.textContent = 'Texts need a 10-digit phone number.'; return; }
    if (!id && row.email && S.vols.some((x) => x.email === row.email && x.first_name.toLowerCase() === row.first_name.toLowerCase())) { err.textContent = `${row.first_name} is already on the list for this night.`; return; }
    const b = fm.querySelector('[type=submit]'); b.disabled = true;
    const r = id ? await X.SB.from('night_volunteers').update(row).eq('id', id).select().single() : await X.SB.from('night_volunteers').insert({ ...row, event_id: S.ev }).select().single();
    b.disabled = false; if (r.error) { err.textContent = r.error.message; return; }
    if (id) Object.assign(S.vols.find((x) => x.id === id), r.data); else S.vols.push(r.data);
    fn({ action: 'link', id: r.data.id }).then((k) => { if (k && k.contact_id) r.data.contact_id = k.contact_id; });   // files them under Contacts, quietly
    closeLayer(); show(); toast(id ? 'Saved' : `${name(r.data)} added`); }
  async function patch(id, change, done) { const v = S.vols.find((x) => x.id === id); const old = { ...v }; Object.assign(v, change);
    const r = await X.SB.from('night_volunteers').update({ ...change, updated_at: new Date().toISOString() }).eq('id', id);
    if (r.error) { Object.assign(v, old); toast('Not saved: ' + r.error.message, true); } else toast(done); show(); }

  /* ---------- email or text the team ---------- */
  function msgDrawer(channel) { const text = channel === 'text'; const texting = !!(S.sum && S.sum.texting);
    const can = (v) => text ? (v.text_ok && digits(v.phone).length === 10) : !!v.email; const list = active(); const ev = night();
    const rank = (a) => { const i = S.areas.findIndex((x) => x.name === a); return a === '' ? 999 : i < 0 ? 998 : i; }; const areas = [...new Set(list.map((v) => v.area || ''))].sort((a, b) => rank(a) - rank(b));
    layer(`<div class="drawer"><button class="scrim" data-close aria-label="Close"></button><form class="sheet" id="cwMsg" data-channel="${channel}" role="dialog" aria-modal="true" aria-label="${text ? 'Text' : 'Email'} the team" novalidate>
      <button class="x" type="button" data-close aria-label="Close">×</button><span class="label" style="color:var(--pink)">${esc(nightName(ev))}</span><h2>${text ? 'Text the Team' : 'Email the Team'}</h2>
      ${text && !texting ? `<p class="note" style="background:var(--pink-pale);border-radius:12px;padding:12px 14px;margin:0;color:var(--ink)"><b>Texting is not switched on yet.</b> It needs a texting account connected to the website. You can write the message now, but it cannot be sent until that is done. Email works today.</p>` : ''}
      <fieldset style="border:0;padding:0;margin:0;display:grid;gap:8px"><legend class="field" style="padding:0;margin-bottom:6px">Who gets it</legend>
        <div class="cw-to"><label class="tick"><input type="checkbox" id="cw-all" checked> Everyone serving</label>${areas.map((a) => `<label class="tick"><input type="checkbox" data-cw-ar="${esc(a)}" checked> ${a ? esc(a) : 'Not assigned'}</label>`).join('')}</div>
        <div class="cw-list">${list.map((v) => `<label class="tick ${can(v) ? '' : 'off'}"><input type="checkbox" data-cw-to="${v.id}" data-area="${esc(v.area || '')}" ${can(v) ? 'checked' : 'disabled'}> ${esc(name(v))}${v.area ? ' · ' + esc(v.area) : ''}${can(v) ? '' : ` <span class="note">(${text ? (digits(v.phone).length === 10 ? 'has not said yes to texts' : 'no mobile number') : 'no email on file'})</span>`}</label>`).join('') || '<span class="note">Nobody is on the list yet.</span>'}</div>
        <p class="note" id="cw-count" style="margin:0"></p></fieldset>
      ${text ? '' : `<label class="field" for="cw-subj">Subject<input id="cw-subj" value="${esc('Support Night this ' + X.D(ev.starts_at).toLocaleDateString('en-US', { weekday: 'long' }))}" maxlength="150"></label>`}
      <label class="field" for="cw-body">Message<textarea id="cw-body" rows="${text ? 5 : 10}" maxlength="${text ? 600 : 6000}" placeholder="${text ? 'A short reminder…' : 'Hi {first_name},'}">${text ? '' : 'Hi {first_name},\n\n'}</textarea></label>
      <p class="note" style="margin:-4px 0 0">Type {first_name} and each person sees their own name. ${text ? 'Each text ends with “Called to Care. Reply STOP to opt out.” <span id="cw-len"></span>' : 'Their night, the location and their area are added at the bottom. Replies come to you.'}</p>
      <p class="err" id="cw-merr" role="alert"></p>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn primary" type="submit" ${text && !texting ? 'disabled' : ''}>${text ? 'Send Text' : 'Send Email'}</button><button class="btn" type="button" data-close>Cancel</button></div>
    </form></div>`); count(); }
  const picked = () => [...document.querySelectorAll('[data-cw-to]:checked')].map((x) => x.dataset.cwTo);
  function count() { const n = picked().length; const c = $('#cw-count'); if (c) c.textContent = `${n} ${n === 1 ? 'person' : 'people'} will get this.`;
    const l = $('#cw-len'); if (l) { const k = $('#cw-body').value.length; l.textContent = k ? `${k} characters${k > 160 ? ' (sends as more than one text)' : ''}.` : ''; } }
  async function send(fm) { const err = $('#cw-merr'); err.textContent = ''; const channel = fm.dataset.channel; const ids = picked(); const body = $('#cw-body').value.trim(); const subject = channel === 'email' ? $('#cw-subj').value.trim() : '';
    if (!ids.length) { err.textContent = 'Choose at least one person.'; return; } if (channel === 'email' && !subject) { err.textContent = 'Add a subject line.'; return; }
    if (!body || /^hi \{first_name\},?$/i.test(body)) { err.textContent = 'Write your message first.'; return; }
    const b = fm.querySelector('[type=submit]'); if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = `Tap again to send to ${ids.length}`; return; }
    b.disabled = true; b.textContent = 'Sending…';
    const r = await fn({ action: 'send', event_id: S.ev, channel, subject, body, ids });
    if (!r.ok) { b.disabled = false; b.dataset.sure = ''; b.textContent = channel === 'text' ? 'Send Text' : 'Send Email'; err.textContent = r.error || 'That could not be sent.'; return; }
    S.msgs.unshift({ channel, subject, body, sent: r.sent, failed: r.failed, sent_by: X.ME.name || X.ME.email || '', created_at: new Date().toISOString() });
    closeLayer(); show(); toast(`${channel === 'text' ? 'Text' : 'Email'} sent to ${r.sent} ${r.sent === 1 ? 'person' : 'people'}.${r.failed ? ` ${r.failed} could not be sent.` : ''}`, !!r.failed); }

  /* ---------- areas ---------- */
  function areasDrawer() { layer(`<div class="drawer"><button class="scrim" data-close aria-label="Close"></button><form class="sheet" id="cwAreas" role="dialog" aria-modal="true" aria-label="Areas" novalidate>
      <button class="x" type="button" data-close aria-label="Close">×</button><h2>Areas</h2><p class="note" style="margin:0">The places a volunteer can be assigned. “Needed” is how many you want there each night; leave it at 0 for no target. These are the same for every night.</p>
      <div id="cw-arows" style="display:grid;gap:8px">${S.areas.map((a) => arow(a.name, a.needed)).join('')}</div>
      <div><button class="btn" type="button" data-cw-aadd>Add an Area</button></div><p class="err" id="cw-aerr" role="alert"></p>
      <div style="display:flex;gap:8px"><button class="btn primary" type="submit">Save Areas</button><button class="btn" type="button" data-close>Cancel</button></div></form></div>`); }
  const arow = (n, need) => `<div class="cw-arow"><input class="sel" style="border-radius:10px;font-weight:400" data-cw-an data-was="${esc(n)}" value="${esc(n)}" placeholder="Area name" aria-label="Area name"><input class="sel" style="border-radius:10px;font-weight:400" data-cw-nd type="number" min="0" max="50" value="${Number(need) || 0}" aria-label="Needed"><button class="btn ghost" type="button" data-cw-adel aria-label="Remove this area">Remove</button></div>`;
  async function saveAreas(fm) { const err = $('#cw-aerr'); err.textContent = '';
    const rows = [...fm.querySelectorAll('.cw-arow')].map((r, i) => ({ name: r.querySelector('[data-cw-an]').value.trim(), was: r.querySelector('[data-cw-an]').dataset.was, needed: Math.max(0, Math.min(50, Number(r.querySelector('[data-cw-nd]').value) || 0)), sort: i + 1 })).filter((r) => r.name);
    if (new Set(rows.map((r) => r.name.toLowerCase())).size !== rows.length) { err.textContent = 'Two areas have the same name.'; return; }
    const b = fm.querySelector('[type=submit]'); b.disabled = true;
    const gone = S.areas.filter((a) => !rows.some((r) => r.was === a.name || r.name === a.name)).map((a) => a.name); const renamed = rows.filter((r) => r.was && r.was !== r.name);
    let e = null;
    for (const r of renamed) { const x = await X.SB.from('night_areas').delete().eq('name', r.was); e = e || x.error; const y = await X.SB.from('night_volunteers').update({ area: r.name }).eq('area', r.was); e = e || y.error; }
    if (gone.length) { const x = await X.SB.from('night_areas').delete().in('name', gone); e = e || x.error; }
    if (rows.length) { const x = await X.SB.from('night_areas').upsert(rows.map(({ name, needed, sort }) => ({ name, needed, sort }))); e = e || x.error; }
    b.disabled = false; if (e) { err.textContent = e.message; return; }
    closeLayer(); toast('Areas saved'); load(S.ev); }

  /* ---------- copy last night's team, download, link ---------- */
  async function copyLast(btn) { const list = nights(); const i = list.findIndex((e) => e.id === S.ev); const prev = list.slice(0, i).reverse();
    if (!prev.length) { toast('There is no earlier Support Night to copy from.', true); return; }
    if (btn.dataset.sure !== '1') { btn.dataset.sure = '1'; btn.textContent = 'Tap again to copy the last team'; setTimeout(() => { btn.dataset.sure = ''; btn.textContent = "Copy Last Night's Team"; }, 5000); return; }
    btn.disabled = true; let src = null, from = null;
    for (const e of prev) { const r = await X.SB.from('night_volunteers').select('*').eq('event_id', e.id).neq('status', "Can't make it"); if (r.data && r.data.length) { src = r.data; from = e; break; } }
    if (!src) { btn.disabled = false; toast('No earlier night has a volunteer list yet.', true); return; }
    const key = (v) => (v.email || '') + '|' + name(v).toLowerCase(); const have = new Set(S.vols.map(key));
    const add = src.filter((v) => !have.has(key(v))).map((v) => ({ event_id: S.ev, contact_id: v.contact_id, first_name: v.first_name, last_name: v.last_name, phone: v.phone, email: v.email, area: v.area, text_ok: v.text_ok, status: 'Signed up', source: 'Copied from an earlier night' }));
    if (!add.length) { btn.disabled = false; toast('Everyone from the last team is already on this list.'); return; }
    const r = await X.SB.from('night_volunteers').insert(add); if (r.error) { btn.disabled = false; toast(r.error.message, true); return; }
    toast(`${add.length} ${add.length === 1 ? 'person' : 'people'} copied from ${X.D(from.starts_at).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}, marked “Signed up” until they confirm.`); load(S.ev); }
  function downloadList() { const ev = night(); const order = (v) => { const i = S.areas.findIndex((a) => a.name === v.area); return i < 0 ? 999 : i; };
    const rows = [...S.vols].sort((a, b) => order(a) - order(b) || name(a).localeCompare(name(b)));
    X.download(`support-night-volunteers-${X.D(ev.starts_at).toISOString().slice(0, 10)}.csv`, [['Area', 'First Name', 'Last Name', 'Phone', 'Email', 'Status', 'Texts OK', 'Notes'], ...rows.map((v) => [v.area || 'Not assigned', v.first_name, v.last_name, fmtPhone(v.phone), v.email, v.status, v.text_ok ? 'Yes' : 'No', v.notes])].map((r) => r.map(X.csvq).join(',')).join('\n')); }

  function wire() {
    document.addEventListener('click', async (e) => { if (!X || X.VIEW !== 'nightcrew') return; const t = e.target;
      let b;
      if ((b = t.closest('[data-cw-add]'))) return volDrawer();
      if ((b = t.closest('[data-cw-edit]'))) return volDrawer(b.dataset.cwEdit);
      if ((b = t.closest('[data-cw-msg]'))) return msgDrawer(b.dataset.cwMsg);
      if ((b = t.closest('[data-cw-areas]'))) return areasDrawer();
      if ((b = t.closest('[data-cw-dl]'))) return downloadList();
      if ((b = t.closest('[data-cw-copy]'))) return copyLast(b);
      if ((b = t.closest('[data-cw-link]'))) { const u = 'https://wearecalledtocare.com/serve'; try { await navigator.clipboard.writeText(u); toast('Copied: ' + u); } catch { toast(u); } return; }
      if ((b = t.closest('[data-cw-aadd]'))) { $('#cw-arows').insertAdjacentHTML('beforeend', arow('', 0)); const all = document.querySelectorAll('[data-cw-an]'); all[all.length - 1].focus(); return; }
      if ((b = t.closest('[data-cw-adel]'))) { b.closest('.cw-arow').remove(); return; }
      if ((b = t.closest('[data-cw-remove]'))) { if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Tap again to take them off'; return; }
        const id = b.dataset.cwRemove; const r = await X.SB.from('night_volunteers').delete().eq('id', id); if (r.error) { toast(r.error.message, true); return; }
        S.vols = S.vols.filter((x) => x.id !== id); closeLayer(); show(); toast('Taken off this night.'); return; }
    });
    document.addEventListener('change', (e) => { if (!X || X.VIEW !== 'nightcrew') return; const t = e.target;
      if (t.id === 'cw-night') { S.q = ''; S.vols = null; load(t.value); show(); return; }
      if (t.dataset.cwArea) return patch(t.dataset.cwArea, { area: t.value }, t.value ? `Moved to ${t.value}` : 'Marked not assigned');
      if (t.dataset.cwStatus) return patch(t.dataset.cwStatus, { status: t.value }, `Marked ${t.value}`);
      if (t.id === 'cw-all') { document.querySelectorAll('[data-cw-to]:not(:disabled)').forEach((x) => { x.checked = t.checked; }); document.querySelectorAll('[data-cw-ar]').forEach((x) => { x.checked = t.checked; }); return count(); }
      if (t.dataset.cwAr !== undefined) { document.querySelectorAll('[data-cw-to]:not(:disabled)').forEach((x) => { if (x.dataset.area === t.dataset.cwAr) x.checked = t.checked; }); return count(); }
      if (t.dataset.cwTo) return count();
    });
    document.addEventListener('input', (e) => { if (!X || X.VIEW !== 'nightcrew') return; const t = e.target;
      if (t.id === 'cw-q') { S.q = t.value; const pos = t.selectionStart; show(); const n = $('#cw-q'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } return; }
      if (t.id === 'cw-body' || t.id === 'cw-subj') { const me = $('#cw-merr'); if (me) me.textContent = ''; }
      if (t.id === 'cw-body') { count(); const b = document.querySelector('#cwMsg [type=submit]'); if (b && b.dataset.sure === '1') { b.dataset.sure = ''; b.textContent = $('#cwMsg').dataset.channel === 'text' ? 'Send Text' : 'Send Email'; } } });
    document.addEventListener('submit', (e) => { const f = e.target; if (f.id === 'cwForm') { e.preventDefault(); saveVol(f); } else if (f.id === 'cwMsg') { e.preventDefault(); send(f); } else if (f.id === 'cwAreas') { e.preventDefault(); saveAreas(f); } });
  }

  return { init(ctx) { X = ctx; wire(); }, reset() { S.vols = null; S.ev = night() ? S.ev : null; }, page, count: () => active().filter((v) => v.status === 'Signed up').length };
})();
