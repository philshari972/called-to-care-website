/* Board of Directors: votes (each member votes once from a private link), previous votes, meetings and minutes,
   documents and the roster. Meetings, documents and the archive need supabase/board-directors.sql.
   Only people listed in site.vote_admins can open this section; the database refuses everyone else.
   Loaded by admin/index.html, which hands over its helpers with BOARD.init({...}) (kept here as X).
   Tables: site.board_members, site.votes, site.vote_ballots, site.vote_secret (supabase/board-votes.sql).
   The voting page is netlify/functions/board-vote.mjs; emailing links is board-vote-admin.mjs. */
const BOARD = (() => {
  let X = null;
  const $ = (q) => X.$(q), esc = (v) => X.esc(v), toast = (...a) => X.toast(...a), layer = (h) => X.layer(h), closeLayer = () => X.closeLayer();
  const S = { members: null, votes: [], ballots: [], secret: [], files: [], filesOff: false, loading: false, open: null, tab: 'votes', meetings: [], docs: [], dirOff: false, mopen: '', cat: '' };
  const CATS = ['Bylaws & Governance', 'Policies', 'Financial', 'IRS & Legal', 'Insurance', 'Other'];
  const MAXMB = 20; const st = () => X.SB.storage.from('board-files');
  const fsize = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  const show = () => { if (X.VIEW === 'boardvote') X.render(); };
  const link = (b) => `https://wearecalledtocare.com/vote?t=${b.token}`;
  const active = () => (S.members || []).filter((m) => m.active);
  const head = (q) => String(q || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean)[0] || '';
  const okEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

  let lastLoad = 0, timer = null;
  // Fresh numbers without asking: reload whenever the page is opened, and every 20 seconds while it stays open.
  function keepFresh() { if (timer) return; timer = setInterval(() => { if (X && X.VIEW === 'boardvote' && !document.hidden && !S.loading && !document.querySelector('.drawer') && S.votes.some((v) => v.status === 'open')) load(); }, 20000); }
  async function load() { S.loading = true; lastLoad = Date.now();
    const fl = await X.SB.from('vote_files').select('*').order('created_at'); S.filesOff = !!fl.error; S.files = fl.data || [];
    const [m, v, b, s] = await Promise.all([X.SB.from('board_members').select('*').order('name'), X.SB.from('votes').select('*').order('created_at', { ascending: false }), X.SB.from('vote_ballots').select('*').order('member_name'), X.SB.from('vote_secret').select('vote_id,choice')]);
    const [mt, dc] = await Promise.all([X.SB.from('board_meetings').select('*').order('meeting_at', { ascending: false }), X.SB.from('board_docs').select('*').order('created_at', { ascending: false })]);
    S.dirOff = !!(mt.error || dc.error); S.meetings = mt.data || []; S.docs = dc.data || [];
    S.loading = false; S.members = m.data || []; S.votes = v.data || []; S.ballots = b.data || []; S.secret = s.data || [];
    if (S.open === null) { const cur = S.votes.find((v) => !v.archived_at); if (cur) S.open = cur.id; } show(); }
  async function fn(body) { const { data: { session } } = await X.SB.auth.getSession();
    return fetch('/.netlify/functions/board-vote-admin', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (session && session.access_token) }, body: JSON.stringify(body) }).then((r) => r.json()).catch(() => ({ error: 'That did not go through. Check your connection and try again.' })); }

  function tally(v) { const bs = S.ballots.filter((b) => b.vote_id === v.id); const voted = bs.filter((b) => b.voted_at);
    const src = v.secret ? S.secret.filter((s) => s.vote_id === v.id) : voted; const yes = src.filter((x) => x.choice === 'yes').length, no = src.filter((x) => x.choice === 'no').length;
    const sealed = v.secret && v.status === 'open' && voted.length < bs.length;   // a secret ballot's totals stay hidden while votes are still coming in, so no one vote can be worked out
    return { bs, total: bs.length, voted: voted.length, yes: sealed ? '–' : yes, no: sealed ? '–' : no, sealed }; }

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
  .bv-tabs{display:flex;gap:6px;flex-wrap:wrap;border-bottom:1.5px solid var(--line);padding-bottom:10px}.bv-tabs button{font:inherit;font-weight:600;border:0;background:none;color:var(--muted);padding:9px 14px;border-radius:999px;cursor:pointer}.bv-tabs button[aria-selected=true]{background:var(--navy);color:#fff}.bv-tabs button:focus-visible{outline:3px solid var(--teal);outline-offset:2px}
  .bv-mt{background:var(--surface);border:1px solid var(--line);border-radius:14px;overflow:hidden}.bv-mt>button{display:grid;grid-template-columns:auto 1fr auto;gap:4px 16px;align-items:center;width:100%;text-align:left;background:none;border:0;padding:14px 20px;cursor:pointer;font:inherit;color:inherit}
  .bv-date{font-family:var(--serif);font-size:1.5rem;line-height:1;text-align:center;min-width:54px}.bv-date small{display:block;font-family:var(--sans,inherit);font-size:.7rem;font-weight:700;letter-spacing:.06em;color:var(--pink)}
  .bv-mt .sub,.bv-doc .sub,.bv-r .sub{font-size:.84rem;color:var(--muted);display:block;overflow-wrap:anywhere}.bv-min{white-space:pre-wrap;background:var(--surface-2);border-radius:12px;padding:14px 16px;margin:0;font-size:.95rem;max-height:420px;overflow:auto}
  .bv-doc{display:grid;grid-template-columns:1fr auto;gap:10px;align-items:center;padding:11px 18px;border-bottom:1px solid var(--line)}.bv-doc:last-child{border-bottom:0}
  .bv-cat{padding:10px 18px;background:var(--surface-2);font-weight:700;font-size:.9rem;border-bottom:1px solid var(--line);border-top:1px solid var(--line)}.bv-cat:first-of-type{border-top:0}
  .bv-r{display:grid;grid-template-columns:minmax(150px,1.2fr) minmax(170px,1.3fr) minmax(170px,1.4fr) auto;gap:12px;align-items:center;padding:12px 18px;border-bottom:1px solid var(--line)}.bv-r:last-child{border-bottom:0}
  .bv-h3{font-family:var(--serif);font-weight:400;font-size:1.4rem;margin:6px 0 -6px}
  @media (max-width:800px){.bv-r{grid-template-columns:1fr auto}.bv-r .c2,.bv-r .c3{grid-column:1}}
  @media (max-width:700px){.bv-row{grid-template-columns:1fr auto}.bv-row .st{grid-column:1}.bv-res{grid-template-columns:1fr 1fr 1fr}}
  </style>`;

  function voteCard(v) { const t = tally(v); const open = S.open === v.id; const arch = !!v.archived_at; const live = v.status === 'open' && !arch; const canArch = 'archived_at' in v; const waiting = t.bs.filter((b) => !b.voted_at);
    const mark = (b) => !b.voted_at ? `<span class="bv-wait">${arch ? 'Did not vote' : 'Has not voted' + (b.sent_at ? '' : ' · link not sent')}</span>` : v.secret ? `<span>Voted</span>` : `<span class="${b.choice === 'yes' ? 'bv-yes' : 'bv-no'}">${b.choice === 'yes' ? 'Yes' : 'No'}</span><span class="sub">${esc(X.fmtDT(X.D(b.voted_at)))}</span>`;
    return `<div class="bv-q"><button type="button" data-bv-open="${v.id}" aria-expanded="${open}"><b>${esc(head(v.question))}</b><span class="chip">${arch ? 'Archived' : live ? 'Open' : 'Closed'}</span>
      <span class="sub">${t.voted} of ${t.total} voted${t.sealed ? '' : ` · Yes ${t.yes}, No ${t.no}`}${v.secret ? ' · secret ballot' : ''} · asked ${esc(X.fmtD(X.D(v.created_at)))}${v.closed_at ? ' · closed ' + esc(X.fmtD(X.D(v.closed_at))) : ''}</span></button>
      ${open ? `<div class="bv-body">${v.question.trim() !== head(v.question) ? `<p class="bv-details" style="color:var(--ink)">${esc(v.question.split(/\r?\n/).map((x) => x.trim()).filter(Boolean).slice(1).join('\n'))}</p>` : ''}${v.details ? `<p class="bv-details">${esc(v.details)}</p>` : ''}
        ${(() => { const fs = S.files.filter((f) => f.vote_id === v.id); return S.filesOff && !fs.length ? '' : `<div class="bv-files"><b style="font-size:.9rem">Attached for the board</b>${fs.map((f) => `<div class="bv-file"><span>${esc(f.name)} <span class="sub" style="display:inline">${fsize(f.size)}</span></span><span style="display:flex;gap:6px"><button class="btn ghost" type="button" data-bv-fopen="${f.id}">Open</button>${arch ? '' : `<button class="btn ghost" type="button" data-bv-fdel="${f.id}">Remove</button>`}</span></div>`).join('') || '<span class="note">Nothing attached.</span>'}
          ${!arch && live && !S.filesOff ? `<label class="btn ghost" style="justify-self:start;cursor:pointer">Add a File<input type="file" multiple data-bv-fadd="${v.id}" style="position:absolute;width:1px;height:1px;opacity:0"></label>` : ''}</div>`; })()}
        <div class="bv-res"><div><b>${t.yes}</b><span>Yes</span></div><div><b>${t.no}</b><span>No</span></div><div><b>${t.total - t.voted}</b><span>${arch ? 'Did not vote' : 'Not voted yet'}</span></div></div>
        ${t.voted && !t.sealed ? `<div class="bv-bar" role="img" aria-label="Yes ${t.yes}, No ${t.no}"><i class="y" style="width:${(t.yes / t.total) * 100}%"></i><i class="n" style="width:${(t.no / t.total) * 100}%"></i></div>` : ''}
        ${v.secret ? `<p class="note" style="margin:0">Secret ballot: you can see who has voted, but not which way.${t.sealed ? ' The Yes and No totals appear once everyone has voted or you close voting.' : ''}</p>` : ''}
        <div>${t.bs.map((b) => `<div class="bv-row"><span><b>${esc(b.member_name)}</b><span class="sub">${esc(b.member_email || 'No email')}</span></span><span class="st">${mark(b)}</span>
          <span style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">${b.voted_at || arch ? '' : `<button class="btn ghost" type="button" data-bv-copy="${b.id}">Copy Link</button>${live && b.member_email ? `<button class="btn ghost" type="button" data-bv-one="${b.id}">${b.sent_at ? 'Email Again' : 'Email Link'}</button>` : ''}`}</span></div>`).join('') || '<p class="note">No board members were on the list when this question was asked.</p>'}</div>
        <div class="toolbar">${live && waiting.length ? `<button class="btn primary" type="button" data-bv-send="${v.id}">${waiting.some((b) => b.sent_at) ? `Email a Reminder to ${waiting.length}` : `Email the Links to ${waiting.length}`}</button>` : ''}
          ${arch ? `<button class="btn" type="button" data-bv-dl="${v.id}">Download Results</button><button class="btn" type="button" data-bv-unarch="${v.id}">Move Back to Current Votes</button>`
            : `${t.voted === 0 ? `<button class="btn" type="button" data-bv-edit="${v.id}">Edit the Wording</button>` : ''}<button class="btn" type="button" data-bv-status="${v.id}">${live ? 'Close Voting' : 'Reopen Voting'}</button><button class="btn" type="button" data-bv-dl="${v.id}">Download Results</button>${canArch ? `<button class="btn" type="button" data-bv-arch="${v.id}">Archive This Vote</button>` : ''}`}
          <button class="btn ghost" type="button" data-bv-del="${v.id}">Delete This Question</button></div></div>` : ''}</div>`; }

  const TABS = [['votes', 'Votes'], ['past', 'Previous Votes'], ['meetings', 'Meetings & Minutes'], ['docs', 'Documents'], ['roster', 'Roster']];
  const needSql = `<div class="panel"><div class="empty">One setup step first: run <b>board-directors.sql</b> in Supabase, then press Refresh.</div></div>`;
  const dt = (d) => X.D(d); const mon = (d) => dt(d).toLocaleDateString('en-US', { month: 'short' }).toUpperCase();
  const whenLong = (d) => dt(d).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) + ' at ' + dt(d).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const docRow = (d, label) => `<div class="bv-file"><span>${label ? `<b>${label}:</b> ` : ''}${esc(d.title || d.name)} <span class="sub" style="display:inline">${esc(d.name)} · ${fsize(d.size)}</span></span><span style="display:flex;gap:6px"><button class="btn ghost" type="button" data-bv-dopen="${d.id}">Open</button><button class="btn ghost" type="button" data-bv-ddel="${d.id}">Remove</button></span></div>`;

  function votesTab() { const act = active(); const cur = S.votes.filter((v) => !v.archived_at);
    return `<div class="toolbar"><button class="btn primary" data-bv-new ${act.length ? '' : 'disabled'}>Ask a New Question</button><button class="btn" data-bv-refresh>Refresh Results</button></div>
      ${cur.length ? cur.map(voteCard).join('') : `<div class="panel"><div class="empty">${act.length ? 'No current questions. Ask one and each board member gets their own private link.' : 'Start by adding your board members under Roster. Then ask your first question.'}</div></div>`}
      <p class="note" style="margin:0">Results update on their own every 20 seconds while this page is open. When a vote is finished, Archive This Vote moves it to Previous Votes as the permanent record.</p>`; }
  function pastTab() { const old = S.votes.filter((v) => v.archived_at).sort((a, b) => dt(b.archived_at) - dt(a.archived_at));
    return old.length ? old.map(voteCard).join('') : `<div class="panel"><div class="empty">No previous votes yet. When a vote is finished, open it under Votes and choose Archive This Vote.</div></div>`; }
  function meetingCard(m) { const open = S.mopen === m.id; const files = S.docs.filter((d) => d.meeting_id === m.id); const past = dt(m.meeting_at) < new Date();
    const state = m.minutes_approved ? 'Minutes approved' : (m.minutes || files.some((d) => d.kind === 'minutes')) ? 'Minutes not approved yet' : past ? 'No minutes yet' : files.some((d) => d.kind === 'agenda') ? 'Agenda posted' : 'Scheduled';
    return `<div class="bv-mt"><button type="button" data-bv-mopen="${m.id}" aria-expanded="${open}"><span class="bv-date"><small>${mon(m.meeting_at)}</small>${dt(m.meeting_at).getDate()}</span>
      <span><b>${esc(m.title)}</b><span class="sub">${esc(whenLong(m.meeting_at))}${m.location ? ' · ' + esc(m.location) : ''}</span></span><span class="chip">${state}</span></button>
      ${open ? `<div class="bv-body">${m.attendees ? `<p class="bv-details" style="color:var(--ink)"><b>Present:</b> ${esc(m.attendees)}</p>` : ''}${m.notes ? `<p class="bv-details">${esc(m.notes)}</p>` : ''}
        ${m.minutes ? `<div><b style="font-size:.9rem">Minutes</b><pre class="bv-min" style="font-family:inherit;margin-top:6px">${esc(m.minutes)}</pre></div>` : ''}
        <div class="bv-files"><b style="font-size:.9rem">Files for this meeting</b>${files.map((d) => docRow(d, d.kind === 'agenda' ? 'Agenda' : d.kind === 'minutes' ? 'Minutes' : '')).join('') || '<span class="note">No files yet.</span>'}
          <div style="display:flex;gap:8px;flex-wrap:wrap">${[['agenda', 'Add the Agenda'], ['minutes', 'Add a Minutes File'], ['document', 'Add Another File']].map(([k, l]) => `<label class="btn ghost" style="cursor:pointer">${l}<input type="file" data-bv-mfile="${m.id}" data-kind="${k}" style="position:absolute;width:1px;height:1px;opacity:0"></label>`).join('')}</div></div>
        <div class="toolbar"><button class="btn" type="button" data-bv-mtedit="${m.id}">Edit Meeting and Minutes</button>${m.minutes ? `<button class="btn" type="button" data-bv-mtprint="${m.id}">Print the Minutes</button>` : ''}<button class="btn ghost" type="button" data-bv-mtdel="${m.id}">Delete This Meeting</button></div></div>` : ''}</div>`; }
  function meetingsTab() { if (S.dirOff) return needSql; const now = new Date(); const up = S.meetings.filter((m) => dt(m.meeting_at) >= now).sort((a, b) => dt(a.meeting_at) - dt(b.meeting_at)); const past = S.meetings.filter((m) => dt(m.meeting_at) < now);
    return `<div class="toolbar"><button class="btn primary" data-bv-mtadd>Add a Meeting</button></div>
      <h3 class="bv-h3">Upcoming</h3>${up.length ? up.map(meetingCard).join('') : `<div class="panel"><div class="empty">No meetings scheduled. Add the next one with its date, place and agenda.</div></div>`}
      <h3 class="bv-h3">Past meetings and minutes</h3>${past.length ? past.map(meetingCard).join('') : `<div class="panel"><div class="empty">Nothing here yet. You can add past meetings too, to keep their minutes in one place.</div></div>`}`; }
  function docsTab() { if (S.dirOff) return needSql; const lib = S.docs.filter((d) => !d.meeting_id); const cats = [...CATS.filter((c) => lib.some((d) => d.category === c)), ...[...new Set(lib.map((d) => d.category))].filter((c) => !CATS.includes(c)).sort()];
    return `<div class="toolbar"><button class="btn primary" data-bv-dadd>Add a Document</button></div>
      <div class="panel">${lib.length ? cats.map((c) => `<div class="bv-cat">${esc(c)}</div>${lib.filter((d) => d.category === c).map((d) => `<div class="bv-doc"><span><b>${esc(d.title || d.name)}</b><span class="sub">${esc(d.name)} · ${fsize(d.size)} · added ${esc(X.fmtD(dt(d.created_at)))}</span></span><span style="display:flex;gap:6px"><button class="btn ghost" type="button" data-bv-dopen="${d.id}">Open</button><button class="btn ghost" type="button" data-bv-dedit="${d.id}">Edit</button><button class="btn ghost" type="button" data-bv-ddel="${d.id}">Remove</button></span></div>`).join('')}`).join('')
        : `<div class="empty">No documents yet. Add your bylaws, policies, budgets, IRS letters and anything else the board should keep.</div>`}</div>
      <p class="note" style="margin:0">Agendas and minutes attached to a meeting live with that meeting, under Meetings &amp; Minutes.</p>`; }
  const term = (m) => m.term_start || m.term_end ? `Term ${m.term_start ? X.fmtD(dt(m.term_start + 'T12:00:00')) : '?'} to ${m.term_end ? X.fmtD(dt(m.term_end + 'T12:00:00')) : 'open'}` : '';
  const rank = (m) => { const i = ['president', 'vice president', 'secretary', 'treasurer'].indexOf(String(m.office || '').toLowerCase()); return i < 0 ? 9 : i; };
  function rosterTab() { const act = active(); const list = [...S.members].sort((a, b) => (b.active - a.active) || rank(a) - rank(b) || a.name.localeCompare(b.name));
    return `<div class="toolbar"><button class="btn primary" data-bv-madd>Add a Board Member</button><button class="btn" data-bv-rdl ${list.length ? '' : 'disabled'}>Download the Roster</button></div>
      <div class="panel"><header><h2>Board members</h2><span class="count">${act.length} voting</span></header>
        ${list.length ? list.map((m) => `<div class="bv-r"><span><b>${esc(m.name)}</b>${m.active ? '' : ' <span class="chip">Not voting</span>'}<span class="sub">${esc(m.office || 'Director')}</span></span>
          <span class="c2">${esc(m.email || 'No email')}<span class="sub">${esc(m.phone || '')}</span></span><span class="c3 sub">${esc(m.address || '')}${term(m) ? (m.address ? '<br>' : '') + esc(term(m)) : ''}</span>
          <button class="btn ghost" type="button" data-bv-medit="${m.id}">Edit</button></div>`).join('') : `<div class="empty">Nobody yet. Add each board member's name and email.</div>`}</div>`; }

  function page() {
    keepFresh();
    if (S.members === null) { if (!S.loading) load(); return `<div class="panel"><div class="empty">Loading the board section…</div></div>`; }
    if (!S.loading && Date.now() - lastLoad > 5000) load();   // coming back to this page always fetches the latest
    const n = { votes: S.votes.filter((v) => !v.archived_at).length, past: S.votes.filter((v) => v.archived_at).length, meetings: S.meetings.length, docs: S.docs.filter((d) => !d.meeting_id).length, roster: active().length };
    const body = S.tab === 'past' ? pastTab() : S.tab === 'meetings' ? meetingsTab() : S.tab === 'docs' ? docsTab() : S.tab === 'roster' ? rosterTab() : votesTab();
    return CSS + `<div style="display:grid;gap:18px">
      <div class="bv-head"><span class="label" style="color:var(--pink)">Private to you</span><h2>Board of Directors</h2><p class="note" style="margin:0">Only your sign-in can open this section. Board members see only their own ballot when you send them a vote.</p></div>
      <div class="bv-tabs" role="tablist" aria-label="Board of Directors">${TABS.map(([k, l]) => `<button type="button" role="tab" aria-selected="${S.tab === k}" data-bv-tab="${k}">${l}${n[k] ? ` (${n[k]})` : ''}</button>`).join('')}</div>
      ${body}</div>`;
  }

  /* ---------- board members ---------- */
  function memberDrawer(id) { const m = id ? S.members.find((x) => x.id === id) : { name: '', email: '', active: true }; if (!m) return;
    layer(`<div class="drawer"><button class="scrim" data-close aria-label="Close"></button><form class="sheet" id="bvMember" data-id="${id || ''}" role="dialog" aria-modal="true" aria-label="Board member" novalidate>
      <button class="x" type="button" data-close aria-label="Close">×</button><h2>${id ? esc(m.name) : 'Add a Board Member'}</h2>
      <label class="field" for="bv-mname">Name<input id="bv-mname" value="${esc(m.name)}" autocomplete="off"></label>
      <label class="field" for="bv-memail">Email<input id="bv-memail" type="email" value="${esc(m.email)}" autocomplete="off"></label>
      ${S.dirOff ? '' : `<div class="formgrid"><label class="field" for="bv-moffice">Office<input id="bv-moffice" list="bv-offices" value="${esc(m.office || '')}" placeholder="Director" autocomplete="off"><datalist id="bv-offices"><option>President</option><option>Vice President</option><option>Secretary</option><option>Treasurer</option><option>Director</option></datalist></label>
      <label class="field" for="bv-mphone">Phone<input id="bv-mphone" type="tel" value="${esc(m.phone || '')}" autocomplete="off"></label>
      <label class="field full" for="bv-maddr">Mailing Address<input id="bv-maddr" value="${esc(m.address || '')}" autocomplete="off"></label>
      <label class="field" for="bv-mts">Term Began<input id="bv-mts" type="date" value="${esc(m.term_start || '')}"></label><label class="field" for="bv-mte">Term Ends<input id="bv-mte" type="date" value="${esc(m.term_end || '')}"></label>
      <label class="field full" for="bv-mnotes">Notes<textarea id="bv-mnotes" rows="2">${esc(m.notes || '')}</textarea></label></div>`}
      <label class="tick"><input type="checkbox" id="bv-mactive" ${m.active ? 'checked' : ''}> Votes on new questions</label>
      <p class="note" style="margin:0">Changes apply to questions you ask from now on. Questions already asked keep the list they started with.</p>
      <p class="err" id="bv-merr" role="alert"></p>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn primary" type="submit">${id ? 'Save' : 'Add Board Member'}</button><button class="btn" type="button" data-close>Cancel</button>${id ? `<button class="btn ghost" type="button" data-bv-mdel="${id}" style="margin-left:auto">Remove</button>` : ''}</div></form></div>`); $('#bv-mname').focus(); }
  async function saveMember(fm) { const err = $('#bv-merr'); err.textContent = ''; const id = fm.dataset.id;
    const row = { name: $('#bv-mname').value.trim(), email: $('#bv-memail').value.trim().toLowerCase(), active: $('#bv-mactive').checked };
    if ($('#bv-moffice')) Object.assign(row, { office: $('#bv-moffice').value.trim(), phone: $('#bv-mphone').value.trim(), address: $('#bv-maddr').value.trim(), term_start: $('#bv-mts').value || null, term_end: $('#bv-mte').value || null, notes: $('#bv-mnotes').value.trim() });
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
        <div class="cw-list" style="max-height:420px;overflow:auto;border:1.5px solid var(--line);border-radius:10px;padding:8px 12px;display:grid;gap:6px">${act.map((m) => `<label class="tick"><input type="checkbox" data-bv-voter="${m.id}" checked> ${esc(m.name)}</label>`).join('')}</div>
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
    const rows = [['Question', v.question], ['Asked', X.fmtD(X.D(v.created_at))], ['Status', v.archived_at ? 'Archived ' + X.fmtD(X.D(v.archived_at)) : v.status === 'open' ? 'Open' : 'Closed'], ...(v.details ? [['Background', v.details]] : []), ['Yes', t.sealed ? 'Sealed until voting ends' : t.yes], ['No', t.sealed ? 'Sealed until voting ends' : t.no], ['Not voted', t.total - t.voted], [], ['Board Member', 'Email', v.secret ? 'Voted' : 'Vote', 'When'],
      ...t.bs.map((b) => [b.member_name, b.member_email, !b.voted_at ? (v.secret ? 'No' : 'Has not voted') : v.secret ? 'Yes' : (b.choice === 'yes' ? 'Yes' : 'No'), b.voted_at ? (v.secret ? X.fmtD(X.D(b.voted_at)) : X.fmtDT(X.D(b.voted_at))) : ''])];
    X.download(`board-vote-${X.D(v.created_at).toISOString().slice(0, 10)}.csv`, rows.map((r) => r.map(X.csvq).join(',')).join('\n')); }
  const twice = (b, text) => { if (b.dataset.sure === '1') return true; const was = b.textContent; b.dataset.sure = '1'; b.textContent = text; setTimeout(() => { if (b.isConnected) { b.dataset.sure = ''; b.textContent = was; } }, 5000); return false; };

  /* ---------- meetings, minutes and documents ---------- */
  async function putFile(prefix, file) { if (file.size > MAXMB * 1048576) return { error: `${file.name} is over ${MAXMB} MB` };
    const safe = file.name.normalize('NFKD').replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '-').slice(-80) || 'file'; const path = `${prefix}/${crypto.randomUUID()}-${safe}`;
    const up = await st().upload(path, file, { contentType: file.type || 'application/octet-stream', upsert: false });
    return up.error ? { error: /bucket|not found/i.test(up.error.message) ? 'File storage is not set up yet. Run board-vote-files.sql in Supabase.' : `${file.name}: ${up.error.message}` } : { path }; }
  async function addDoc(file, row) { const up = await putFile(row.meeting_id ? `meetings/${row.meeting_id}` : 'docs', file); if (up.error) return up.error;
    const r = await X.SB.from('board_docs').insert({ title: '', category: 'Other', kind: 'document', ...row, name: file.name.slice(0, 120), path: up.path, mime: file.type || '', size: file.size });
    if (r.error) { await st().remove([up.path]); return `${file.name}: ${r.error.message}`; } return ''; }
  const localDT = (d) => { const x = dt(d); const p = (n) => String(n).padStart(2, '0'); return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}T${p(x.getHours())}:${p(x.getMinutes())}`; };
  function meetingDrawer(id) { const m = id ? S.meetings.find((x) => x.id === id) : { title: 'Board Meeting', meeting_at: '', location: '', attendees: '', minutes: '', minutes_approved: false, notes: '' }; if (!m) return;
    layer(`<div class="drawer"><button class="scrim" data-close aria-label="Close"></button><form class="sheet" id="bvMeeting" data-id="${id || ''}" role="dialog" aria-modal="true" aria-label="Meeting" novalidate>
      <button class="x" type="button" data-close aria-label="Close">×</button><h2>${id ? 'Edit Meeting and Minutes' : 'Add a Meeting'}</h2>
      <div class="formgrid"><label class="field full" for="bv-mtt">Name<input id="bv-mtt" value="${esc(m.title)}" autocomplete="off"></label>
      <label class="field" for="bv-mtw">Date and Time<input id="bv-mtw" type="datetime-local" value="${m.meeting_at ? localDT(m.meeting_at) : ''}"></label>
      <label class="field" for="bv-mtl">Place<input id="bv-mtl" value="${esc(m.location)}" placeholder="Called to Care office, or Zoom" autocomplete="off"></label>
      <label class="field full" for="bv-mtn">Notes for the board (optional)<textarea id="bv-mtn" rows="2">${esc(m.notes)}</textarea></label>
      <label class="field full" for="bv-mta">Who was present<textarea id="bv-mta" rows="2" placeholder="Fill this in after the meeting.">${esc(m.attendees)}</textarea></label>
      <label class="field full" for="bv-mtm">Minutes<textarea id="bv-mtm" rows="12" placeholder="Type or paste the minutes here, or attach a file after saving.">${esc(m.minutes)}</textarea></label></div>
      <label class="tick"><input type="checkbox" id="bv-mtok" ${m.minutes_approved ? 'checked' : ''}> The board has approved these minutes</label>
      ${id ? '' : `<label class="field" for="bv-mtag">Agenda file (optional)<input id="bv-mtag" type="file"></label>`}
      ${S.members.length && !m.attendees ? `<div><button class="btn ghost" type="button" data-bv-allhere>Fill In All Board Members as Present</button></div>` : ''}
      <p class="err" id="bv-mterr" role="alert"></p>
      <div style="display:flex;gap:8px"><button class="btn primary" type="submit">${id ? 'Save' : 'Add Meeting'}</button><button class="btn" type="button" data-close>Cancel</button></div></form></div>`); $('#bv-mtt').focus(); }
  async function saveMeeting(fm) { const err = $('#bv-mterr'); err.textContent = ''; const id = fm.dataset.id; const w = $('#bv-mtw').value;
    if (!w || isNaN(new Date(w))) { err.textContent = 'Choose the date and time.'; return; }
    const row = { title: $('#bv-mtt').value.trim() || 'Board Meeting', meeting_at: new Date(w).toISOString(), location: $('#bv-mtl').value.trim(), notes: $('#bv-mtn').value.trim(), attendees: $('#bv-mta').value.trim(), minutes: $('#bv-mtm').value.trim(), minutes_approved: $('#bv-mtok').checked };
    const b = fm.querySelector('[type=submit]'); b.disabled = true;
    const r = id ? await X.SB.from('board_meetings').update(row).eq('id', id).select().single() : await X.SB.from('board_meetings').insert(row).select().single();
    if (r.error) { b.disabled = false; err.textContent = r.error.message; return; }
    const ag = $('#bv-mtag') && $('#bv-mtag').files[0]; const bad = ag ? await addDoc(ag, { meeting_id: r.data.id, kind: 'agenda', title: 'Agenda' }) : '';
    S.mopen = r.data.id; closeLayer(); toast(bad ? 'Meeting saved, but the agenda was not attached: ' + bad : id ? 'Saved' : 'Meeting added', !!bad); load(); }
  function printMinutes(id) { const m = S.meetings.find((x) => x.id === id); const w = window.open('', '_blank'); if (!w) { toast('Allow pop-ups to print the minutes.', true); return; }
    w.document.write(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(m.title)} minutes</title><style>body{font:12pt/1.55 Georgia,'Times New Roman',serif;color:#111;max-width:7in;margin:.6in auto;padding:0 .3in}h1{font-size:18pt;margin:0 0 2pt}p{margin:0 0 10pt}.meta{color:#444}pre{white-space:pre-wrap;font:inherit;margin:14pt 0}.sig{margin-top:40pt;display:grid;grid-template-columns:1fr 1fr;gap:40pt}.sig div{border-top:1px solid #111;padding-top:4pt;font-size:10pt}</style></head><body>
      <p class="meta">We Are Called to Care NFP · Board of Directors</p><h1>${esc(m.title)}: Minutes</h1><p class="meta">${esc(whenLong(m.meeting_at))}${m.location ? ' · ' + esc(m.location) : ''}</p>${m.attendees ? `<p><b>Present:</b> ${esc(m.attendees)}</p>` : ''}<pre>${esc(m.minutes)}</pre>
      <p class="meta">${m.minutes_approved ? 'Approved by the board.' : 'Draft: not yet approved by the board.'}</p><div class="sig"><div>Secretary</div><div>Date</div></div></body></html>`); w.document.close(); w.focus(); setTimeout(() => w.print(), 300); }
  function docDrawer(id) { const d = id ? S.docs.find((x) => x.id === id) : { title: '', category: S.cat || 'Bylaws & Governance' }; if (!d) return;
    layer(`<div class="drawer"><button class="scrim" data-close aria-label="Close"></button><form class="sheet" id="bvDoc" data-id="${id || ''}" role="dialog" aria-modal="true" aria-label="Document" novalidate>
      <button class="x" type="button" data-close aria-label="Close">×</button><h2>${id ? 'Edit Document' : 'Add a Document'}</h2>
      ${id ? `<p class="note" style="margin:0">${esc(d.name)} · ${fsize(d.size)}</p>` : `<label class="field" for="bv-dfile">File<input id="bv-dfile" type="file"></label>`}
      <label class="field" for="bv-dtitle">Title<input id="bv-dtitle" value="${esc(d.title)}" placeholder="Bylaws, amended 2025" autocomplete="off"></label>
      <label class="field" for="bv-dcat">Category<input id="bv-dcat" list="bv-cats" value="${esc(d.category)}" autocomplete="off"><datalist id="bv-cats">${[...new Set([...CATS, ...S.docs.map((x) => x.category)])].map((c) => `<option>${esc(c)}</option>`).join('')}</datalist></label>
      <p class="note" style="margin:-6px 0 0">Pick one from the list or type a new category. Up to ${MAXMB} MB per file.</p>
      <p class="err" id="bv-derr" role="alert"></p>
      <div style="display:flex;gap:8px"><button class="btn primary" type="submit">${id ? 'Save' : 'Add Document'}</button><button class="btn" type="button" data-close>Cancel</button></div></form></div>`); ($('#bv-dfile') || $('#bv-dtitle')).focus(); }
  async function saveDoc(fm) { const err = $('#bv-derr'); err.textContent = ''; const id = fm.dataset.id; const title = $('#bv-dtitle').value.trim(); const category = $('#bv-dcat').value.trim() || 'Other';
    const b = fm.querySelector('[type=submit]');
    if (id) { const r = await X.SB.from('board_docs').update({ title, category }).eq('id', id); if (r.error) { err.textContent = r.error.message; return; } closeLayer(); toast('Saved'); return load(); }
    const file = $('#bv-dfile').files[0]; if (!file) { err.textContent = 'Choose a file.'; return; }
    b.disabled = true; b.textContent = 'Uploading…'; const bad = await addDoc(file, { title: title || file.name.replace(/\.[^.]+$/, ''), category });
    if (bad) { b.disabled = false; b.textContent = 'Add Document'; err.textContent = bad; return; } S.cat = category; closeLayer(); toast('Document added'); load(); }
  function downloadRoster() { X.download('board-roster.csv', [['Name', 'Office', 'Email', 'Phone', 'Mailing Address', 'Term Began', 'Term Ends', 'Voting', 'Notes'], ...[...S.members].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)).map((m) => [m.name, m.office || 'Director', m.email, m.phone || '', m.address || '', m.term_start || '', m.term_end || '', m.active ? 'Yes' : 'No', m.notes || ''])].map((r) => r.map(X.csvq).join(',')).join('\n')); }

  function wire() {
    document.addEventListener('click', async (e) => { if (!X || X.VIEW !== 'boardvote') return; const t = e.target; let b;
      if ((b = t.closest('[data-bv-tab]'))) { S.tab = b.dataset.bvTab; return show(); }
      if ((b = t.closest('[data-bv-mopen]'))) { S.mopen = S.mopen === b.dataset.bvMopen ? '' : b.dataset.bvMopen; return show(); }
      if ((b = t.closest('[data-bv-mtadd]'))) return meetingDrawer();
      if ((b = t.closest('[data-bv-mtedit]'))) return meetingDrawer(b.dataset.bvMtedit);
      if ((b = t.closest('[data-bv-mtprint]'))) return printMinutes(b.dataset.bvMtprint);
      if ((b = t.closest('[data-bv-allhere]'))) { $('#bv-mta').value = active().map((m) => m.name).join(', '); return; }
      if ((b = t.closest('[data-bv-mtdel]'))) { if (!twice(b, 'Tap again to delete the meeting, its minutes and files')) return; const gone = S.docs.filter((d) => d.meeting_id === b.dataset.bvMtdel).map((d) => d.path); if (gone.length) await st().remove(gone);
        const r = await X.SB.from('board_meetings').delete().eq('id', b.dataset.bvMtdel); if (r.error) { toast(r.error.message, true); return; } toast('Meeting deleted.'); return load(); }
      if ((b = t.closest('[data-bv-dadd]'))) return docDrawer();
      if ((b = t.closest('[data-bv-dedit]'))) return docDrawer(b.dataset.bvDedit);
      if ((b = t.closest('[data-bv-dopen]'))) { const d = S.docs.find((x) => x.id === b.dataset.bvDopen); const u = await st().createSignedUrl(d.path, 120); if (u.error || !u.data) { toast('That file could not be opened.', true); return; } window.open(u.data.signedUrl, '_blank', 'noopener'); return; }
      if ((b = t.closest('[data-bv-ddel]'))) { if (!twice(b, 'Tap again')) return; const d = S.docs.find((x) => x.id === b.dataset.bvDdel); await st().remove([d.path]); const r = await X.SB.from('board_docs').delete().eq('id', d.id); if (r.error) { toast(r.error.message, true); return; } toast('File removed.'); return load(); }
      if ((b = t.closest('[data-bv-rdl]'))) return downloadRoster();
      if ((b = t.closest('[data-bv-arch]'))) { const v = S.votes.find((x) => x.id === b.dataset.bvArch); const open = v.status === 'open'; if (!twice(b, open ? 'Tap again: this closes voting and archives it' : 'Tap again to archive')) return; const now = new Date().toISOString();
        const r = await X.SB.from('votes').update({ archived_at: now, status: 'closed', closed_at: v.closed_at || now }).eq('id', v.id); if (r.error) { toast(r.error.message, true); return; } S.open = null; toast('Archived. It is now under Previous Votes.'); return load(); }
      if ((b = t.closest('[data-bv-unarch]'))) { const r = await X.SB.from('votes').update({ archived_at: null }).eq('id', b.dataset.bvUnarch); if (r.error) { toast(r.error.message, true); return; } S.tab = 'votes'; S.open = b.dataset.bvUnarch; toast('Moved back to current votes. Voting stays closed unless you reopen it.'); return load(); }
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
      if (t.dataset.bvMfile) { const file = t.files[0]; if (!file) return; toast('Uploading…'); const k = t.dataset.kind; const bad = await addDoc(file, { meeting_id: t.dataset.bvMfile, kind: k, title: k === 'agenda' ? 'Agenda' : k === 'minutes' ? 'Minutes' : file.name.replace(/\.[^.]+$/, '') }); toast(bad || 'File attached.', !!bad); return load(); }
      if (t.dataset.bvVoter) return whoCount();
      if (t.id === 'bv-files') { const n = $('#bv-fnote'); if (n && t.files.length) n.textContent = 'Attaching: ' + pickList(t); return; }
      if (t.dataset.bvFadd) { const list = [...t.files]; if (!list.length) return; toast('Uploading…'); const up = await addFiles(t.dataset.bvFadd, list); toast(up.bad.length ? up.bad.join('; ') : `${up.n} ${up.n === 1 ? 'file' : 'files'} attached.`, !!up.bad.length); return load(); } });
    document.addEventListener('submit', (e) => { const f = e.target; if (f.id === 'bvMember') { e.preventDefault(); saveMember(f); } else if (f.id === 'bvVote') { e.preventDefault(); saveVote(f); } else if (f.id === 'bvEdit') { e.preventDefault(); saveEdit(f); } else if (f.id === 'bvMeeting') { e.preventDefault(); saveMeeting(f); } else if (f.id === 'bvDoc') { e.preventDefault(); saveDoc(f); } });
  }
  return { init(ctx) { X = ctx; wire(); }, page, reset() { S.members = null; lastLoad = 0; } };
})();
