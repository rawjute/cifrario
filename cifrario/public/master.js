// Pannello master
const LS = 'cifrario_master';
let token = localStorage.getItem(LS);
let current = localStorage.getItem(LS + '_partita');
let es = null;
let data = null;
let lastStage = null;

const projector = () => $('#projector').checked;

function showLogin(msg) {
  if (es) { es.close(); es = null; }
  $('#app').classList.add('hidden'); $('#login').classList.remove('hidden');
  if (msg) toast(msg, true);
}

function openStream() {
  $('#login').classList.add('hidden'); $('#app').classList.remove('hidden');
  if (es) es.close();
  es = connect(`/events?t=${encodeURIComponent(token)}${current ? '&g=' + current : ''}`, {
    onState: (d) => { data = d; render(); },
    onInvalid: () => { token = null; localStorage.removeItem(LS); showLogin('Sessione master scaduta (forse il server è stato riavviato): rientra.'); },
  });
}

function select(code) {
  current = code;
  if (code) localStorage.setItem(LS + '_partita', code); else localStorage.removeItem(LS + '_partita');
  $('#panel')._built = null;
  openStream();
}

async function act(body, okMsg) {
  try { const r = await api('action', { token, code: current, ...body }); if (okMsg) toast(okMsg); return r; }
  catch (e) { toast(e.message, true); return null; }
}

// In modalità proiezione si mostra solo ciò che è pubblico
function publicView(v) {
  const p = JSON.parse(JSON.stringify(v));
  if (p.phase !== 'ended') p.teams.forEach((tm) => { tm.words = null; });
  if (p.cur) {
    p.cur.codes = [null, null];
    p.cur.drafts = { own: [null, null], intercept: [null, null] };
    if (p.phase === 'clues') p.cur.clues = [null, null];
  }
  if (p.tiebreak && p.phase !== 'ended') p.tiebreak.guesses = [null, null];
  p.chats = [[], []];
  return p;
}

const nameOf = (v, id) => (v.players.find((p) => p.id === id) || {}).name || '—';

function masterTodo(v) {
  const T = (cls, icon, title, desc = '') => `<div class="todo ${cls}"><div class="ico">${icon}</div><div><div class="t">${title}</div><div class="d">${desc}</div></div></div>`;
  const cur = v.cur;
  switch (v.phase) {
    case 'lobby': {
      const n = [0, 1].map((t) => v.players.filter((p) => p.team === t).length);
      const ok = n[0] + n[1] + v.players.filter((p) => p.team === null).length >= 4;
      return ok ? T('go', '▶', 'Quando ci sono tutti, avvia la partita', `Giocatori collegati: ${v.players.filter((p) => p.connected).length}. Servono almeno 2 giocatori per squadra.`)
        : T('wait', '⏳', 'Aspetta che entrino i giocatori', 'Mostra il codice partita e l\'indirizzo qui sotto. Servono almeno 4 giocatori (2 per squadra).');
    }
    case 'clues': {
      const w = [0, 1].filter((t) => !cur.cluesSubmitted[t]).map((t) => `${esc(nameOf(v, cur.encryptors[t]))} (${teamName(v, t)})`);
      return T('wait', '✍️', 'I cifratori stanno scrivendo gli indizi', `Mancano: ${w.join(', ')}. Se un cifratore è assente, scegline un altro dall'elenco dei giocatori.`);
    }
    case 'guess': {
      const w = [];
      for (const t of [0, 1]) {
        if (!cur.locked.own[t]) w.push(`${teamName(v, t)}: proprio codice`);
        if (cur.interceptActive && !cur.locked.intercept[t]) w.push(`${teamName(v, t)}: intercettazione`);
      }
      return T('wait', '🔎', 'Le squadre stanno decifrando', `Manca la conferma di: ${w.join(', ')}.`);
    }
    case 'reveal': return v.gameOver
      ? T('go', '🏁', `Ultimo round giocato: la partita è decisa`, 'Il risultato finale appare quando tutti i giocatori sono pronti, oppure premi «Vai al risultato finale».')
      : T('go', '📋', `Risultati del round ${v.round}`, 'Il round successivo parte quando tutti i giocatori sono pronti, oppure premi «Prossimo round».');
    case 'tiebreak': return T('wait', '⚖️', 'Spareggio in corso', 'Ogni squadra prova a indovinare le 4 parole avversarie.');
    case 'ended': return '';
  }
  return '';
}

// ------------------------------------------------------------------ render
function render() {
  if (!data) return;
  dyn($('#game-list'), data.games.length ? data.games.map((g) => `
    <li class="${g.code === current ? 'active' : ''}" data-open="${g.code}">
      <span><b class="mono">${g.code}</b><br><span class="small">${PHASES[g.phase]}${g.round ? ' · round ' + g.round : ''}</span></span>
      <span class="small" title="giocatori collegati / iscritti">${g.online}/${g.players}</span></li>`).join('')
    : '<li class="muted small">Nessuna partita.</li>');

  const panel = $('#panel');
  const full = data.game;
  if (!full) {
    if (current) { select(null); return; }
    dyn($('#hdr'), '');
    panel._built = null;
    dyn(panel, `<div class="card"><h2>Benvenuto</h2><p class="muted" style="margin:0">Premi <b>+ Nuova partita</b> per crearne una, oppure scegline una dall'elenco.</p></div>`);
    return;
  }
  const secret = !projector();
  const v = secret ? full : publicView(full);

  const stage = v.phase + v.round;
  if (lastStage && lastStage !== stage) window.scrollTo({ top: 0, behavior: 'smooth' });
  lastStage = stage;

  dyn($('#hdr'), `<span class="pill">Partita <b class="mono">${v.code}</b></span><span class="pill">${PHASES[v.phase]}</span>`);

  if (panel._built !== v.code) {
    panel._built = v.code; panel._k = null;
    panel.innerHTML = `<div id="m-top"></div><div id="m-banner"></div><div id="m-todo"></div><div id="m-roundbar"></div>
      <div id="m-controls"></div><div id="m-round"></div><div id="m-settings"></div><div id="m-players"></div>
      <div id="m-words"></div><div id="m-boards" class="boards"></div><div id="m-history"></div><div id="m-chats"></div>`;
  }

  dyn($('#m-top'), `<div class="card row between">
    <div><div class="small muted">Codice partita</div><div class="join-code">${v.code}</div></div>
    <div class="small" style="text-align:right">I giocatori aprono<br>${(data.urls || [location.origin]).map((u) => `<b class="mono">${esc(u)}</b>`).join('<br>')}
      <br>e inseriscono il codice.</div></div>`);

  dyn($('#m-banner'), v.phase === 'ended' ? renderBanner(v, null)
    : v.phase === 'tiebreak' ? `<div class="banner"><h1>Spareggio!</h1><div>${esc(v.tiebreak.reason)}</div></div>` : '');
  dyn($('#m-todo'), masterTodo(v));
  dyn($('#m-roundbar'), ['clues', 'guess', 'reveal'].includes(v.phase)
    ? `<div class="card roundbar"><span class="rn">Round ${v.round} di ${v.maxRounds}</span>${renderSteps(v.phase)}</div>` : '');

  renderControls(v);
  renderRound(v, secret);
  renderSettings(v);
  renderPlayers(v);

  dyn($('#m-words'), v.phase === 'lobby' ? '' : `<div class="two">${[0, 1].map((t) => `<div class="card bt${t}">
    <h3 class="c${t}">Parole di ${teamName(v, t)}</h3>${renderWords(v, t)}</div>`).join('')}</div>`);

  if (v.phase === 'lobby') { dyn($('#m-boards'), ''); dyn($('#m-history'), ''); }
  else {
    dyn($('#m-boards'), [0, 1].map((t) => renderBoard(v, t)).join(''));
    dyn($('#m-history'), renderHistory(v));
  }
  renderChats(v, secret);
}

function renderControls(v) {
  const btns = [];
  if (v.phase === 'lobby') {
    btns.push('<button class="btn ok" data-m="start">▶ Avvia la partita</button>');
    btns.push('<button class="btn ghost" data-m="shuffle">Mescola le squadre</button>');
  }
  if (v.phase === 'reveal') {
    const active = v.players.filter((p) => p.team !== null && p.connected);
    btns.push(`<button class="btn ok" data-m="next">${v.gameOver ? 'Vai al risultato finale ›' : 'Prossimo round ›'}</button>
      <span class="small muted">Pronti: ${active.filter((p) => p.ready).length} su ${active.length}</span>`);
  }
  if (v.phase === 'ended') btns.push('<button class="btn ok" data-m="newGame">Nuova partita con gli stessi giocatori</button>');
  const danger = [];
  if (['clues', 'guess', 'reveal', 'tiebreak'].includes(v.phase)) danger.push('<button class="btn ghost" data-m="end">Termina la partita</button>');
  danger.push('<button class="btn ghost" data-m="delete">Elimina partita</button>');
  dyn($('#m-controls'), `<div class="card row between"><div class="controls">${btns.join('')}</div><div class="controls">${danger.join('')}</div></div>`);
}

function renderSettings(v) {
  const el = $('#m-settings');
  if (v.phase !== 'lobby') { put(el, 'none', ''); return; }
  const s = v.settings;
  put(el, `settings-${v.code}-${v.teams[0].name}-${v.teams[1].name}`, () => `<details class="card"><summary>Impostazioni della partita</summary>
    <form id="settings-form">
      <div class="two">
        <label class="field"><span>Nome della squadra 1 (arancio)</span><input type="text" name="team0" maxlength="20" value="${teamName(v, 0)}"></label>
        <label class="field"><span>Nome della squadra 2 (blu)</span><input type="text" name="team1" maxlength="20" value="${teamName(v, 1)}"></label>
        <label class="field"><span>Numero massimo di round (3-12)</span><input type="number" name="maxRounds" min="3" max="12" value="${s.maxRounds}"></label>
        <label class="field"><span>Parole da estrarre</span><select name="wordMode">
          <option value="default" ${s.wordMode === 'default' ? 'selected' : ''}>Banco predefinito (${s.defaultCount} parole)</option>
          <option value="custom" ${s.wordMode === 'custom' ? 'selected' : ''}>Solo le mie parole</option>
          <option value="mixed" ${s.wordMode === 'mixed' ? 'selected' : ''}>Banco predefinito + le mie parole</option>
        </select></label>
      </div>
      <label class="field"><span>Le mie parole: una per riga o separate da virgole (almeno 8 se usi solo queste)</span>
        <textarea name="customWords" placeholder="ad esempio: vulcano, satellite, foresta, …">${esc(s.customWords)}</textarea></label>
      <label class="switch" style="margin-bottom:.9rem"><input type="checkbox" name="allowTeamChoice" ${s.allowTeamChoice ? 'checked' : ''}>
        I giocatori scelgono da soli la squadra e il suo nome</label><br>
      <button class="btn" type="submit">Salva impostazioni</button>
      <span class="small muted">Le 8 parole vengono estratte a caso all'avvio.</span>
    </form></details>`);
}

function renderPlayers(v) {
  const cur = v.cur;
  const row = (p) => {
    const moves = [0, 1].filter((t) => t !== p.team).map((t) => `<button class="btn sm ghost" data-m="move" data-p="${p.id}" data-team="${t}" title="Sposta in ${teamName(v, t)}">→ <span class="c${t}">${teamName(v, t)}</span></button>`);
    const isEnc = cur && p.team !== null && cur.encryptors[p.team] === p.id;
    const canSetEnc = v.phase === 'clues' && p.team !== null && !isEnc && !cur.cluesSubmitted[p.team];
    return `<li><span class="dot ${p.connected ? 'on' : ''}" title="${p.connected ? 'collegato' : 'non collegato'}"></span>
      <span class="name">${esc(p.name)} ${isEnc ? '<span class="chip off-c">cifratore</span>' : ''} ${v.phase === 'reveal' && p.ready ? '<span class="check">✓ pronto</span>' : ''}</span>
      <span class="mini-actions">${canSetEnc ? `<button class="btn sm ghost" data-m="enc" data-p="${p.id}" data-team="${p.team}">fai cifratore</button>` : ''}
      ${moves.join('')}<button class="btn sm ghost" data-m="kick" data-p="${p.id}" title="Espelli dalla partita">✕</button></span></li>`;
  };
  const none = v.players.filter((p) => p.team === null);
  dyn($('#m-players'), `<div class="card"><h3>Giocatori (${v.players.length}) <span class="small" style="text-transform:none;letter-spacing:0">· pallino verde = collegato</span></h3>
    <div class="two">${[0, 1].map((t) => `<div class="card bt${t} soft-t${t}" style="box-shadow:none">
      <div class="team-head"><h2 class="c${t}">${teamName(v, t)}</h2><span class="small muted">${v.players.filter((p) => p.team === t).length}</span></div>
      <ul class="player-list">${v.players.filter((p) => p.team === t).map(row).join('') || '<li class="muted small">Nessuno</li>'}</ul></div>`).join('')}</div>
    ${none.length ? `<h3 style="margin-top:1rem">Senza squadra</h3><ul class="player-list">${none.map(row).join('')}</ul>` : ''}
    ${v.phase === 'lobby' ? '<p class="small muted" style="margin-bottom:0">Chi è senza squadra viene assegnato in automatico all\'avvio.</p>' : ''}
  </div>`);
}

function renderRound(v, secret) {
  const el = $('#m-round'); const cur = v.cur;
  if (v.phase === 'clues' || v.phase === 'guess') {
    dyn(el, `<div class="two">${[0, 1].map((t) => {
      const o = 1 - t;
      const line = (k, val) => `<dt>${k}</dt><dd>${val}</dd>`;
      const status = (locked, by) => (locked ? `<span class="check">✓ confermato${by ? ' da ' + esc(by) : ''}</span>` : '<span class="wait">in corso…</span>');
      return `<div class="card bt${t}"><h2 class="c${t}">${teamName(v, t)}</h2><dl class="kv">
        ${line('Cifratore', esc(nameOf(v, cur.encryptors[t])))}
        ${secret ? line('Codice', `<span class="code">${codeStr(cur.codes[t])}</span>`) : ''}
        ${line('Indizi', cur.clues[t] ? cur.clues[t].map(esc).join(' · ') : cur.cluesSubmitted[t] ? '<span class="check">✓ inviati</span>' : '<span class="wait">in scrittura…</span>')}
        ${v.phase === 'guess' ? `
          ${line('Decifrazione', `${secret ? `<span class="code">${codeStr(cur.drafts.own[t])}</span> ` : ''}${status(cur.locked.own[t], cur.lockedBy.own[t])}
            ${cur.locked.own[t] && secret ? `<button class="btn sm ghost" data-m="unlock" data-team="${t}" data-kind="own" title="Permette alla squadra di cambiare risposta">sblocca</button>` : ''}`)}
          ${cur.interceptActive ? line(`Intercetta ${teamName(v, o)}`, `${secret ? `<span class="code">${codeStr(cur.drafts.intercept[t])}</span> ` : ''}${status(cur.locked.intercept[t], cur.lockedBy.intercept[t])}
            ${cur.locked.intercept[t] && secret ? `<button class="btn sm ghost" data-m="unlock" data-team="${t}" data-kind="intercept">sblocca</button>` : ''}`) : ''}` : ''}
      </dl></div>`;
    }).join('')}</div>`);
    return;
  }
  if (v.phase === 'reveal') {
    const last = v.history[v.history.length - 1];
    dyn(el, `<div class="card"><h2>Com'è andato il round ${last.round}</h2>${renderRoundResult(v, last, null, true)}</div>`);
    return;
  }
  if (v.phase === 'tiebreak') {
    const tb = v.tiebreak;
    dyn(el, `<div class="card"><ul class="status-list">${[0, 1].map((t) => `<li>${tag(v, t)}
      ${tb.locked[t] ? `<span class="check">✓ risposte inviate</span> ${tb.guesses[t] ? '· ' + tb.guesses[t].map(esc).join(', ') : ''}` : '<span class="wait">sta pensando…</span>'}</li>`).join('')}</ul></div>`);
    return;
  }
  if (v.phase === 'ended') {
    const tb = v.tiebreak; const last = v.history[v.history.length - 1];
    let html = last ? `<div class="card"><h2>Ultimo round (${last.round})</h2>${renderRoundResult(v, last, null)}</div>` : '';
    if (tb && tb.correct[0]) {
      html += `<div class="card"><h2>Spareggio</h2><p class="small muted">Il confronto è automatico (maiuscole e accenti non contano). Clicca su giusta/sbagliata per correggerlo.</p>
      <div class="two">${[0, 1].map((t) => `<div><b class="c${t}">${teamName(v, t)}</b> sulle parole di ${teamName(v, 1 - t)}:
        ${tb.guesses[t].map((w, i) => `<div class="tb-word"><span class="g">${i + 1}. ${esc(w || '—')} <span class="small muted">(era: ${esc(v.teams[1 - t].words[i])})</span></span>
          <button class="btn sm ${tb.correct[t][i] ? 'ok' : 'bad'}" data-m="tb" data-team="${t}" data-idx="${i}">${tb.correct[t][i] ? '✓ giusta' : '✗ sbagliata'}</button></div>`).join('')}
      </div>`).join('')}</div></div>`;
    }
    dyn(el, html);
    return;
  }
  dyn(el, '');
}

function renderChats(v, secret) {
  const el = $('#m-chats');
  if (!secret || v.phase === 'lobby') { put(el, 'hidden', ''); return; }
  put(el, `chats-${v.code}-${v.teams[0].name}-${v.teams[1].name}`, () => `<div class="two">${[0, 1].map((t) => `<div class="card bt${t}">
    <h3 class="c${t}">Chat di ${teamName(v, t)}</h3><div class="chat-log" id="mchat-${t}"></div>
    <form class="chat-form" data-chat="${t}"><input type="text" maxlength="300" placeholder="Scrivi come master a ${teamName(v, t)}…" autocomplete="off">
    <button class="btn sm" type="submit">Invia</button></form></div>`).join('')}</div>`);
  for (const t of [0, 1]) {
    const log = $('#mchat-' + t); const b = atBottom(log);
    dyn(log, renderChatLog(v.chats[t])); scrollBottom(log, b);
  }
}

// ------------------------------------------------------------------ eventi
document.addEventListener('click', async (e) => {
  const open = e.target.closest('[data-open]');
  if (open) { select(open.dataset.open); return; }
  const b = e.target.closest('[data-m]'); if (!b || b.disabled) return;
  const d = b.dataset; const v = data && data.game;
  switch (d.m) {
    case 'start': act({ action: 'start' }); break;
    case 'shuffle': act({ action: 'shuffle' }, 'Squadre mescolate'); break;
    case 'next': act({ action: 'next' }); break;
    case 'end': if (confirm('Terminare la partita adesso, senza vincitori?')) act({ action: 'end' }); break;
    case 'newGame': act({ action: 'newGame' }); break;
    case 'delete': if (confirm(`Eliminare la partita ${current}? I giocatori verranno disconnessi.`)) { await act({ action: 'delete' }); select(null); } break;
    case 'move': act({ action: 'moveTeam', playerId: d.p, team: Number(d.team) }); break;
    case 'enc': act({ action: 'setEncryptor', playerId: d.p, team: Number(d.team) }, 'Cifratore cambiato'); break;
    case 'kick': {
      const p = v && v.players.find((x) => x.id === d.p);
      if (confirm(`Espellere ${p ? p.name : 'questo giocatore'} dalla partita?`)) act({ action: 'kick', playerId: d.p });
      break;
    }
    case 'unlock': act({ action: 'unlock', team: Number(d.team), kind: d.kind }, 'Risposta sbloccata'); break;
    case 'tb': act({ action: 'tbToggle', team: Number(d.team), idx: Number(d.idx) }); break;
  }
});

document.addEventListener('submit', async (e) => {
  const f = e.target;
  if (f.id === 'settings-form') {
    e.preventDefault();
    const el = f.elements; const v = data.game;
    const ok = await act({ action: 'settings', maxRounds: el.maxRounds.value, wordMode: el.wordMode.value, customWords: el.customWords.value, allowTeamChoice: el.allowTeamChoice.checked });
    if (!ok) return;
    for (const t of [0, 1]) {
      const name = el['team' + t].value.trim();
      if (name && v && name !== v.teams[t].name) await act({ action: 'renameTeam', team: t, name });
    }
    toast('Impostazioni salvate');
  }
  if (f.dataset.chat !== undefined) {
    e.preventDefault();
    const inp = f.querySelector('input'); const text = inp.value.trim(); if (!text) return;
    inp.value = ''; act({ action: 'chat', team: Number(f.dataset.chat), text });
  }
});

$('#create').addEventListener('click', async () => {
  try { const r = await api('action', { token, action: 'create' }); select(r.code); }
  catch (err) { toast(err.message, true); }
});

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const r = await api('login', { password: $('#login-pw').value });
    token = r.token; localStorage.setItem(LS, token); $('#login-pw').value = '';
    openStream();
  } catch (err) { toast(err.message, true); }
});

$('#logout').addEventListener('click', () => { token = null; localStorage.removeItem(LS); showLogin(); });
$('#projector').addEventListener('change', () => { if (data) { $('#panel')._built = null; render(); } });

if (token) openStream(); else showLogin();
