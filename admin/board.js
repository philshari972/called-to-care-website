/* Board Votes: ask the board a Yes / No question; each member votes once from a private link.
   Only people listed in site.vote_admins can open this section; the database refuses everyone else.
   Loaded by admin/index.html, which hands over its helpers with BOARD.init({...}) (kept here as X).
   Tables: site.board_members, site.votes, site.vote_ballots, site.vote_secret (supabase/board-votes.sql).
   The voting page is netlify/functions/board-vote.mjs; emailing links is board-vote-admin.mjs. */
const BOARD = (() => {
  let X = null;
  const $ = (q) => X.$(q), esc = (v) => X.esc(v), toast = (...a) => X.toast(...a), layer = (h) => X.layer(h), closeLayer = () => X.closeLayer();
  const S = { members: null, votes: [], ballots: [], secret: [], files: [], filesOff: false, loading: false, open: null };
  const MAXMB = 20; const st = () => X.SB.storage.from('board-files');
  const fsize = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  const show = () => { if (X.VIEW === 'boardvote') X.render(); };
  const link = (b) => `https://wearecalledtocare.com/vote?t=${b.token}`;
  const active = () => (S.members || []).filter((m) => m.active);
  const head = (q) => String(q || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean)[0] || '';
  const okEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

  async function load() { S.loading = true;
    const fl = await X.SB.from('vote_files').select('*').order('created_at'); S.filesOff = !!fl.error; S.files = fl.data || [];
    const [m, v, b, s] = await Promise.all([X.SB.from('board_members').select('*').order('name'), X.SB.from('votes').select('*').order('created_at', { ascending: false }), X.SB.from('vote_ballots').select('*').order('member_name'), X.SB.from('vote_secret').select('vote_id,choice')]);
    S.loading = false; S.members = m.data || []; S.votes = v.data || []; S.ballots = b.data || []; S.secret = s.data || [];
    if (S.open === null && S.votes[0]) S.open = S.votes[0].id; show(); }
  async function fn(body) { const { data: { session } } = await X.SB.auth.getSession();
    return fetch('/.netlify/functions/board-vote-admin', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (session && session.access_token) }, body: JSON.stringify(body) }).then((r) => r.json()).catch(() => ({ error: 'That did not go through. Check your connection and try again.' })); }

  function tally(v) { const bs = S.ballots.filter((b) => b.vote_id === v.id); const voted = bs.filter((b) => b.voted_at);
    const src = v.secret ? S.secret.filter((s) => s.vote_id === v.id) : voted; const yes = src.filter((x) => x.choice === 'yes').length, no = src.filter((x) => x.choice === 'no').length;
    return { bs, total: bs.length, voted: voted.length, yes, no }; }

  const CSS = `<style>
  .bv-head h2{font-family:var(--serif);font-weight:400;font-size:2.2rem;line-height:1.05;margin:2px 0 4px}
  .bv-q{background:var(--surface);border:1px solid var(--line);border-radius:14px;overflow:hidden}
  .bv-q>button{display:grid;grid-template-columns:1fr auto;gap:6px 16px;align-items:center;width:100%;text-align:left;background:none;border:0;padding:16px 20px;cursor:pointer;font:inherit;color:inherit}
  .bv-q>button b{font-size:1.08rem}.bv-q>button .sub{grid-column:1;font-size:.85rem;color:var(--muted)}
  .bv-body{border-top:1px solid var(--line);padding:18px 20px 20px;display:grid;gap:16px}
  .bv-res{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.bv-res div{background:var(--surface-2);border-radius:12px;padding:12px 14px}.bv-res b{display:block;font-family:var(--serif);font-weight:400;font-size:2rem;line-height:1}.bv-res span{font-size:.82rem;color:var(--muted)}
  .bv-bar{display:flex;height:12px;border-radius:999px;overflow:hidden;background:var(--line)}.bv-bar i{display:block;height:100%}.bv-bar .y{background:var(--teal)}.bv-bar .n{background:var(--pink)}
  .bv-row{display:grid;grid-template-columns:minmax(140px,1.4fr) minmax(110px,1fr) auto;gap:10px;align-items:center;padding:9px 0;border-bottom:1px solid var(--line)}.bv-row:last-child{border-bottom:0}
  .bv-row .sub{font-size:.82rem;color:var(--muted);overflow-wrap:anywhere;display:block}.bv-yes{color:var(--teal);font-weight:700}.bv-no{color:var(--pink);font-weight:700}.bv-wait{color:var(--muted)}
  .bv-files{display:grid;gap:8px;background:var(--surface-2);border-radius:12px;padding:12px 14px}.bv-file{display:grid;grid-template-columns:1fr auto;gap:10px;align-items:center}.bv-files label:focus-within{outline:3px solid var(--teal);outline-offset:2px}
  .bv-details{white-space:pre-wrap;font-size:.93rem;color:var(--muted);margin:0}
  .bv-m{display:grid;grid-template-columns:1fr auto;gap:10px;align-items:center;padding:10px 18px;border-bottom:1px solid var(--line)}.bv-m:last-child{border-bottom:0}.bv-m .sub{font-size:.82rem;color:var(--muted);display:block}
  @media (max-width:700px){.bv-row{grid-template-columns:1fr auto}.bv-row .st{grid-column:1}.bv-res{grid-template-columns:1fr 1fr 1fr}}
  </style>`;

  function voteCard(v) { const t = tally(v); const open = S.open === v.id; const live = v.status === 'open'; const waiting = t.bs.filter((b) => !b.voted_at);
    const mark = (b) => !b.voted_at ? `<span class="bv-wait">Has not voted${b.sent_at ? '' : ' · link not sent'}</span>` : v.secret ? `<span>Voted</span>` : `<span class="${b.choice === 'yes' ? 'bv-yes' : 'bv-no'}">${b.choice === 'yes' ? 'Yes' : 'No'}</span><span class="sub">${esc(X.fmtDT(X.D(b.voted_at)))}</span>`;
    return `<div class="bv-q"><button type="button" data-bv-open="${v.id}" aria-expanded="${open}"><b>${esc(head(v.question))}</b><span class="chip">${live ? 'Open' : 'Closed'}</span>
      <span class="sub">${t.voted} of ${t.total} voted · Yes ${t.yes}, No ${t.no}${v.secret ? ' · secret ballot' : ''} · asked ${esc(X.fmtD(X.D(v.created_at)))}</span></button>
      ${open ? `<div class="bv-body">${v.question.trim() !== head(v.question) ? `<p class="bv-details" style="color:var(--ink)">${esc(v.question.split(/\r?\n/).map((x) => x.trim()).filter(Boolean).slice(1).join('\n'))}</p>` : ''}${v.details ? `<p class="bv-details">${esc(v.details)}</p>` : ''}
        ${(() => { const fs = S.files.filter((f) => f.vote_id === v.id); return S.filesOff && !fs.length ? '' : `<div class="bv-files"><b style="font-size:.9rem">Attached for the board</b>${fs.map((f) => `<div class="bv-file"><span>${esc(f.name)} <span class="sub" style="display:inline">${fsize(f.size)}</span></span><span style="display:flex;gap:6px"><button class="btn ghost" type="button" data-bv-fopen="${f.id}">Open</button><button class="btn ghost" type="button" data-bv-fdel="${f.id}">Remove</button></span></div>`).join('') || '<span class="note">Nothing attached.</span>'}
          ${live && !S.filesOff ? `<label class="btn ghost" style="justify-self:start;cursor:pointer">Add a File<input type="file" multiple data-bv-fadd="${v.id}" style="position:absolute;width:1px;height:1px;opacity:0"></label>` : ''}</div>`; })()}
        <div class="bv-res"><div><b>${t.yes}</b><span>Yes</span></div><div><b>${t.no}</b><span>No</span></div><div><b>${t.total - t.voted}</b><span>Not voted yet</span></div></div>
        ${t.voted ? `<div class="bv-bar" role="img" aria-label="Yes ${t.yes}, No ${t.no}"><i class="y" style="width:${(t.yes / t.total) * 100}%"></i><i class="n" style="width:${(t.no / t.total) * 100}%"></i></div>` : ''}
        ${v.secret ? `<p class="note" style="margin:0">Secret ballot: you can see who has voted, but not which way.</p>` : ''}
        <div>${t.bs.map((b) => `<div class="bv-row"><span><b>${esc(b.member_name)}</b><span class="sub">${esc(b.member_email || 'No email')}</span></span><span class="st">${mark(b)}</span>
          <span style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">${b.voted_at ? '' : `<button class="btn ghost" type="button" data-bv-copy="${b.id}">Copy Link</button>${live && b.member_email ? `<button class="btn ghost" type="button" data-bv-one="${b.id}">${b.sent_at ? 'Email Again' : 'Email Link'}</button>` : ''}`}</span></div>`).join('') || '<p class="note">No board members were on the list when this question was asked.</p>'}</div>
        <div class="toolbar">${live && waiting.length ? `<button class="btn primary" type="button" data-bv-send="${v.id}">${waiting.some((b) => b.sent_at) ? `Email a Reminder to ${waiting.length}` : `Email the Links to ${waiting.length}`}</button>` : ''}
          ${t.voted === 0 ? `<button class="btn" type="button" data-bv-edit="${v.id}">Edit the Wording</button>` : ''}<button class="btn" type="button" data-bv-status="${v.id}">${live ? 'Close Voting' : 'Reopen Voting'}</button><button class="btn" type="button" data-bv-dl="${v.id}">Download Results</button><button class="btn ghost" type="button" data-bv-del="${v.id}">Delete This Question</button></div></div>` : ''}</div>`; }

  function page() {
    if (S.members === null) { if (!S.loading) load(); return `<div class="panel"><div class="empty">Loading board votes…</div></div>`; }
    const act = active();
    return CSS + `<div style="display:grid;gap:18px">
      <div class="bv-head"><span class="label" style="color:var(--pink)">Private to you</span><h2>Board Votes</h2><p class="note" style="margin:0">Only your sign-in can open this page or see any result. Board members see the question and their own Yes or No, nothing else.</p></div>
      <div class="toolbar"><button class="btn primary" data-bv-new ${act.length ? '' : 'disabled'}>Ask a New Question</button><button class="btn" data-bv-madd>Add a Board Member</button><button class="btn" data-bv-refresh>Refresh Results</button></div>
      ${S.votes.length ? S.votes.map(voteCard).join('') : `<div class="panel"><div class="empty">${act.length ? 'No questions yet. Ask one and each board member gets their own private link.' : 'Start by adding your board members. Then ask your first question.'}</div></div>`}
      <div class="panel"><header><h2>Board members</h2><span class="count">${act.length} voting</span></header>
        ${S.members.length ? S.members.map((m) => `<div class="bv-m"><span><b>${esc(m.name)}</b>${m.active ? '' : ' <span class="chip">Not voting</span>'}<span class="sub">${esc(m.email || 'No email')}</span></span><button class="btn ghost" type="button" data-bv-medit="${m.id}">Edit</button></div>`).join('') : `<div class="empty">Nobody yet. Add each board member's name and email.</div>`}</div></div>`;
  }

  /* ---------- board members ---------- */
  function memberDrawer(id) { const m = id ? S.members.find((x) => x.id === id) : { name: '', email: '', active: true }; if (!m) return;
    layer(`<div class="drawer"><button class="scrim" data-close aria-label="Close"></button><form class="sheet" id="bvMember" data-id="${id || ''}" role="dialog" aria-modal="true" aria-label="Board member" novalidate>
      <button class="x" type="button" data-close aria-label="Close">×</button><h2>${id ? esc(m.name) : 'Add a Board Member'}</h2>
      <label class="field" for="bv-mname">Name<input id="bv-mname" value="${esc(m.name)}" autocomplete="off"></label>
      <label class="field" for="bv-memail">Email<input id="bv-memail" type="email" value="${esc(m.email)}" autocomplete="off"></label>
      <label class="tick"><input type="checkbox" id="bv-mactive" ${m.active ? 'checked' : ''}> Votes on new questions</label>
      <p class="note" style="margin:0">Changes apply to questions you ask from now on. Questions already asked keep the list they started with.</p>
      <p class="err" id="bv-merr" role="alert"></p>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn primary" type="submit">${id ? 'Save' : 'Add Board Member'}</button><button class="btn" type="button" data-close>Cancel</button>${id ? `<button class="btn ghost" type="button" data-bv-mdel="${id}" style="margin-left:auto">Remove</button>` : ''}</div></form></div>`); $('#bv-mname').focus(); }
  async function saveMember(fm) { const err = $('#bv-merr'); err.textContent = ''; const id = fm.dataset.id;
    const row = { name: $('#bv-mname').value.trim(), email: $('#bv-memail').value.trim().toLowerCase(), active: $('#bv-mactive').checked };
    if (!row.name) { err.textContent = 'Add a name.'; return; } if (row.email && !okEmail(row.email)) { err.textContent = 'That email address does not look right.'; return; }
    if (row.email && S.members.some((x) => x.id !== id && x.email === row.email)) { err.textContent = 'Someone on the board list already has that email.'; return; }
    const r = id ? await X.SB.from('board_members').update(row).eq('id', id) : await X.SB.from('board_members').insert(row);
    if (r.error) { err.textContent = r.error.message; return; } closeLayer(); toast(id ? 'Saved' : `${row.name} added`); load(); }

  /* ---------- files ---------- */
  async function addFiles(voteId, list) { let n = 0; const bad = [];
    for (const file of list) { if (file.size > MAXMB * 1048576) { bad.push(`${file.name} is over ${MAXMB} MB`); continue; }
      const safe = file.name.normalize('NFKD').replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '-').slice(-80) || 'file'; const path = `${voteId}/${crypto.randomUUID()}-${safe}`;
      const up = await st().upload(path, file, { contentType: file.type || 'application/octet-stream', upsert: false });
      if (up.error) { bad.push(/bucket|not found/i.test(up.error.message) ? 'File storage is not set up yet. Run board-vote-files.sql in Supabase.' : `${file.name}: ${up.error.message}`); continue; }
      const r = await X.SB.from('vote_files').insert({ vote_id: voteId, name: file.name.slice(0, 120), path, mime: file.type || '', size: file.size });
      if (r.error) { await st().remove([path]); bad.push(`${file.name}: ${r.error.message}`); continue; } n++; }
    return { n, bad }; }
  const pickList = (input) => [...input.files].map((f) => `${f.name} (${fsize(f.size)})`).join(', ');

  /* ---------- a new question ---------- */
  function voteDrawer() { const act = active();
    layer(`<div class="drawer"><button class="scrim" data-close aria-label="Close"></button><form class="sheet" id="bvVote" role="dialog" aria-modal="true" aria-label="New question" novalidate>
      <button class="x" type="button" data-close aria-label="Close">×</button><h2>Ask a New Question</h2>
      <label class="field" for="bv-q">The question, in one sentence<textarea id="bv-q" rows="2" maxlength="600" placeholder="Do you approve the proposed 2026 staff Christmas bonuses?"></textarea></label>
      <p class="note" style="margin:-6px 0 0">This is the headline on the ballot and the subject of the email. Yes and No buttons are added for you, so there is no need to type them.</p>
      <label class="field" for="bv-d">Background for the board (optional)<textarea id="bv-d" rows="5" maxlength="4000" placeholder="Anything they should read before voting."></textarea></label>
      <label class="field" for="bv-files">Images or files for the board (optional)<input id="bv-files" type="file" multiple ${S.filesOff ? 'disabled' : ''}></label>
      <p class="note" id="bv-fnote" style="margin:-6px 0 0">${S.filesOff ? 'To attach files, run board-vote-files.sql in Supabase first.' : `Up to ${MAXMB} MB each. Images show on the voting page; other files open from a link. Only the people voting can open them.`}</p>
      <fieldset style="border:0;padding:0;margin:0;display:grid;gap:8px"><legend class="field" style="padding:0;margin-bottom:6px">Who votes on this</legend>
        <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn ghost" type="button" data-bv-who="all">Everyone</button>${act.some((m) => m.email === (X.ME.email || '').toLowerCase()) ? `<button class="btn ghost" type="button" data-bv-who="me">Only Me (a test)</button>` : ''}</div>
        <div class="cw-list" style="max-height:230px;overflow:auto;border:1.5px solid var(--line);border-radius:10px;padding:8px 12px;display:grid;gap:6px">${act.map((m) => `<label class="tick"><input type="checkbox" data-bv-voter="${m.id}" checked> ${esc(m.name)}</label>`).join('')}</div>
        <p class="note" id="bv-wcount" style="margin:0"></p></fieldset>
      <label class="tick"><input type="checkbox" id="bv-secret"> Secret ballot: I see the totals and who has voted, but not who voted which way</label>
      <p class="note" style="margin:0">A private link is made for each person ticked. Nothing is emailed until you press the send button on the next screen. The wording can be edited until the first vote comes in; the voters and the ballot type cannot be changed.</p>
      <p class="err" id="bv-verr" role="alert"></p>
      <div style="display:flex;gap:8px"><button class="btn primary" type="submit">Create the Question</button><button class="btn" type="button" data-close>Cancel</button></div></form></div>`); $('#bv-q').focus(); whoCount(); }
  const voters = () => [...document.querySelectorAll('[data-bv-voter]:checked')].map((x) => x.dataset.bvVoter);
  function whoCount() { const n = voters().length, c = $('#bv-wcount'); if (c) c.textContent = `${n} of ${active().length} board members will vote.`; }
  function editDrawer(id) { const v = S.votes.find((x) => x.id === id); if (!v) return;
    layer(`<div class="drawer"><button class="scrim" data-close aria-label="Close"></button><form class="sheet" id="bvEdit" data-id="${id}" role="dialog" aria-modal="true" aria-label="Edit the wording" novalidate>
      <button class="x" type="button" data-close aria-label="Close">×</button><h2>Edit the Wording</h2>
      <label class="field" for="bv-eq">The question, in one sentence<textarea id="bv-eq" rows="2" maxlength="600">${esc(v.question)}</textarea></label>
      <label class="field" for="bv-ed">Background for the board (optional)<textarea id="bv-ed" rows="6" maxlength="4000">${esc(v.details)}</textarea></label>
      <p class="note" style="margin:0">You can change the wording until the first vote comes in. Links already sent keep working and show the new wording.</p>
      <p class="err" id="bv-eerr" role="alert"></p>
      <div style="display:flex;gap:8px"><button class="btn primary" type="submit">Save</button><button class="btn" type="button" data-close>Cancel</button></div></form></div>`); $('#bv-eq').focus(); }
  async function saveEdit(fm) { const err = $('#bv-eerr'); const question = $('#bv-eq').value.trim(); if (question.length < 5) { err.textContent = 'Write the question first.'; return; }
    const chk = await X.SB.from('vote_ballots').select('id,voted_at').eq('vote_id', fm.dataset.id); if ((chk.data || []).some((b) => b.voted_at)) { err.textContent = 'A vote has come in, so the wording can no longer be changed.'; return; }
    const r = await X.SB.from('votes').update({ question, details: $('#bv-ed').value.trim() }).eq('id', fm.dataset.id); if (r.error) { err.textContent = r.error.message; return; }
    closeLayer(); toast('Wording saved.'); load(); }
  async function saveVote(fm) { const err = $('#bv-verr'); err.textContent = ''; const question = $('#bv-q').value.trim(); if (question.length < 5) { err.textContent = 'Write the question first.'; return; }
    const ids = voters(); if (!ids.length) { err.textContent = 'Tick at least one person to vote.'; return; }
    const picked = [...($('#bv-files').files || [])]; const big = picked.find((f) => f.size > MAXMB * 1048576); if (big) { err.textContent = `${big.name} is over ${MAXMB} MB. Choose a smaller file.`; return; }
    const b = fm.querySelector('[type=submit]'); b.disabled = true; b.textContent = picked.length ? 'Uploading…' : 'Creating…';
    const r = await X.SB.from('votes').insert({ question, details: $('#bv-d').value.trim(), secret: $('#bv-secret').checked, created_by: X.ME.email || '' }).select().single();
    if (r.error) { b.disabled = false; b.textContent = 'Create the Question'; err.textContent = r.error.message; return; }
    const k = await X.SB.from('vote_ballots').insert(active().filter((m) => ids.includes(m.id)).map((m) => ({ vote_id: r.data.id, member_id: m.id, member_name: m.name, member_email: m.email })));
    if (k.error) { b.disabled = false; err.textContent = 'The question was saved but the links were not: ' + k.error.message; return; }
    const up = picked.length ? await addFiles(r.data.id, picked) : { n: 0, bad: [] };
    S.open = r.data.id; closeLayer(); toast(up.bad.length ? 'Question created, but a file was not attached: ' + up.bad.join('; ') : 'Question created. Send the links when you are ready.', !!up.bad.length); load(); }

  function downloadResults(id) { const v = S.votes.find((x) => x.id === id); const t = tally(v);
    const rows = [['Question', v.question], ['Asked', X.fmtD(X.D(v.created_at))], ['Status', v.status === 'open' ? 'Open' : 'Closed'], ['Yes', t.yes], ['No', t.no], ['Not voted', t.total - t.voted], [], ['Board Member', 'Email', v.secret ? 'Voted' : 'Vote', 'When'],
      ...t.bs.map((b) => [b.member_name, b.member_email, !b.voted_at ? (v.secret ? 'No' : 'Has not voted') : v.secret ? 'Yes' : (b.choice === 'yes' ? 'Yes' : 'No'), b.voted_at ? (v.secret ? X.fmtD(X.D(b.voted_at)) : X.fmtDT(X.D(b.voted_at))) : ''])];
    X.download(`board-vote-${X.D(v.created_at).toISOString().slice(0, 10)}.csv`, rows.map((r) => r.map(X.csvq).join(',')).join('\n')); }
  const twice = (b, text) => { if (b.dataset.sure === '1') return true; const was = b.textContent; b.dataset.sure = '1'; b.textContent = text; setTimeout(() => { if (b.isConnected) { b.dataset.sure = ''; b.textContent = was; } }, 5000); return false; };

  function wire() {
    document.addEventListener('click', async (e) => { if (!X || X.VIEW !== 'boardvote') return; const t = e.target; let b;
      if ((b = t.closest('[data-bv-open]'))) { S.open = S.open === b.dataset.bvOpen ? '' : b.dataset.bvOpen; return show(); }
      if ((b = t.closest('[data-bv-refresh]'))) { await load(); return toast('Results are up to date.'); }
      if ((b = t.closest('[data-bv-who]'))) { const me = (X.ME.email || '').toLowerCase(); const mine = (S.members.find((m) => m.email === me) || {}).id;
        document.querySelectorAll('[data-bv-voter]').forEach((x) => { x.checked = b.dataset.bvWho === 'all' || x.dataset.bvVoter === mine; }); return whoCount(); }
      if ((b = t.closest('[data-bv-fopen]'))) { const f = S.files.find((x) => x.id === b.dataset.bvFopen); const u = await st().createSignedUrl(f.path, 120); if (u.error || !u.data) { toast('That file could not be opened.', true); return; } window.open(u.data.signedUrl, '_blank', 'noopener'); return; }
      if ((b = t.closest('[data-bv-fdel]'))) { if (!twice(b, 'Tap again')) return; const f = S.files.find((x) => x.id === b.dataset.bvFdel); await st().remove([f.path]); const r = await X.SB.from('vote_files').delete().eq('id', f.id); if (r.error) { toast(r.error.message, true); return; } toast('File removed.'); return load(); }
      if ((b = t.closest('[data-bv-edit]'))) return editDrawer(b.dataset.bvEdit);
      if ((b = t.closest('[data-bv-new]'))) return voteDrawer();
      if ((b = t.closest('[data-bv-madd]'))) return memberDrawer();
      if ((b = t.closest('[data-bv-medit]'))) return memberDrawer(b.dataset.bvMedit);
      if ((b = t.closest('[data-bv-dl]'))) return downloadResults(b.dataset.bvDl);
      if ((b = t.closest('[data-bv-copy]'))) { const u = link(S.ballots.find((x) => x.id === b.dataset.bvCopy)); try { await navigator.clipboard.writeText(u); toast('Private link copied. Send it only to that board member.'); } catch { toast(u); } return; }
      if ((b = t.closest('[data-bv-send]')) || (b = t.closest('[data-bv-one]'))) { const one = b.dataset.bvOne; const vote_id = one ? S.ballots.find((x) => x.id === one).vote_id : b.dataset.bvSend;
        if (!one && !twice(b, 'Tap again to send')) return; b.disabled = true; const was = b.textContent; b.textContent = 'Sending…';
        const r = await fn({ action: 'send', vote_id, ...(one ? { ballot_ids: [one] } : {}) }); b.disabled = false; b.textContent = was;
        if (!r.ok) { toast(r.error || 'That could not be sent.', true); return; }
        toast(`Link emailed to ${r.sent} board ${r.sent === 1 ? 'member' : 'members'}.${r.skipped.length ? ' Not sent to: ' + r.skipped.join(', ') + (r.why ? ', because ' + r.why : '') + '. You can still use Copy Link.' : ''}`, !!r.skipped.length); return load(); }
      if ((b = t.closest('[data-bv-status]'))) { const v = S.votes.find((x) => x.id === b.dataset.bvStatus); const close = v.status === 'open'; if (close && !twice(b, 'Tap again to close voting')) return;
        const r = await X.SB.from('votes').update({ status: close ? 'closed' : 'open', closed_at: close ? new Date().toISOString() : null }).eq('id', v.id); if (r.error) { toast(r.error.message, true); return; }
        toast(close ? 'Voting closed. Unused links no longer work.' : 'Voting reopened.'); return load(); }
      if ((b = t.closest('[data-bv-del]'))) { if (!twice(b, 'Tap again to delete the question and its votes')) return; const gone = S.files.filter((f) => f.vote_id === b.dataset.bvDel).map((f) => f.path); if (gone.length) await st().remove(gone); const r = await X.SB.from('votes').delete().eq('id', b.dataset.bvDel); if (r.error) { toast(r.error.message, true); return; } S.open = null; toast('Question deleted.'); return load(); }
      if ((b = t.closest('[data-bv-mdel]'))) { if (!twice(b, 'Tap again to remove')) return; const r = await X.SB.from('board_members').delete().eq('id', b.dataset.bvMdel); if (r.error) { toast(r.error.message, true); return; } closeLayer(); toast('Removed from the board list. Their past votes are kept.'); return load(); }
    });
    document.addEventListener('change', async (e) => { if (!X || X.VIEW !== 'boardvote') return; const t = e.target;
      if (t.dataset.bvVoter) return whoCount();
      if (t.id === 'bv-files') { const n = $('#bv-fnote'); if (n && t.files.length) n.textContent = 'Attaching: ' + pickList(t); return; }
      if (t.dataset.bvFadd) { const list = [...t.files]; if (!list.length) return; toast('Uploading…'); const up = await addFiles(t.dataset.bvFadd, list); toast(up.bad.length ? up.bad.join('; ') : `${up.n} ${up.n === 1 ? 'file' : 'files'} attached.`, !!up.bad.length); return load(); } });
    document.addEventListener('submit', (e) => { const f = e.target; if (f.id === 'bvMember') { e.preventDefault(); saveMember(f); } else if (f.id === 'bvVote') { e.preventDefault(); saveVote(f); } else if (f.id === 'bvEdit') { e.preventDefault(); saveEdit(f); } });
  }
  return { init(ctx) { X = ctx; wire(); }, page, reset() { S.members = null; } };
})();
