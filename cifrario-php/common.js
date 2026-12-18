// Funzioni condivise tra pagina dei giocatori e pannello master (versione PHP).
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const PHASES = {
  lobby: 'Sala d\'attesa', clues: 'Scrittura degli indizi', guess: 'Decifrazione',
  reveal: 'Risultati del round', tiebreak: 'Spareggio', ended: 'Partita finita',
};

async function api(path, body) {
  const r = await fetch('api.php?r=' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ error: 'Il server non risponde correttamente.' }));
  if (!r.ok || j.error) throw new Error(j.error || 'Errore');
  if (path === 'action' && window.__poll) window.__poll.refresh(); // dopo un'azione aggiorna subito
  return j;
}

function toast(msg, err = false) {
  let box = $('#toast');
  if (!box) { box = document.createElement('div'); box.id = 'toast'; document.body.appendChild(box); }
  const d = document.createElement('div');
  d.textContent = msg; if (err) d.className = 'err';
  box.appendChild(d);
  setTimeout(() => d.remove(), err ? 4500 : 2200);
}

// Aggiornamento periodico: chiede lo stato al server circa ogni secondo
// (più di rado se la scheda non è in primo piano). Il server risponde "uguale" se non è cambiato nulla.
function connect(params, { onState, onInvalid, onKicked }) {
  let stopped = false, busy = false, again = false, timer = null, hash = '', fails = 0, banner = null;
  const showConn = (on) => {
    if (on && !banner) { banner = document.createElement('div'); banner.className = 'conn'; banner.textContent = 'Connessione persa, riprovo…'; document.body.appendChild(banner); }
    if (!on && banner) { banner.remove(); banner = null; }
  };
  const schedule = () => { clearTimeout(timer); if (!stopped) timer = setTimeout(tick, document.hidden ? 4000 : 1200); };
  async function tick() {
    if (stopped) return;
    if (busy) { again = true; return; }
    busy = true; clearTimeout(timer);
    try {
      const r = await fetch('api.php?r=state', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...params, h: hash }) });
      const j = await r.json();
      fails = 0; showConn(false);
      if (j.kicked) { handle.close(); (onKicked || onInvalid)(); return; }
      if (j.invalid) { handle.close(); onInvalid && onInvalid(); return; }
      if (j.error) throw new Error(j.error);
      if (!j.same) { hash = j.h; onState(j.data); }
    } catch (e) {
      if (++fails >= 2) showConn(true);
    } finally {
      busy = false;
      if (again) { again = false; tick(); } else schedule();
    }
  }
  const handle = {
    close() { stopped = true; clearTimeout(timer); showConn(false); if (window.__poll === handle) window.__poll = null; },
    refresh() { tick(); },
  };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) handle.refresh(); });
  window.__poll = handle;
  tick();
  return handle;
}

// Aggiorna un blocco solo se la sua "chiave" è cambiata: i campi di testo non si svuotano
function put(el, key, make) {
  if (!el || el._k === key) return;
  el._k = key;
  el.innerHTML = typeof make === 'function' ? make() : make;
}
const dyn = (el, html) => put(el, html, html);

const codeStr = (a) => (a ? a.map((x) => x || '_').join('·') : '?');
const teamName = (v, t) => esc(v.teams[t].name);
const tag = (v, t) => `<span class="tag t${t}">${teamName(v, t)}</span>`;

// indizi già usati da una squadra, raggruppati per numero (1-4)
function boardCols(v, t) {
  const cols = [[], [], [], []];
  for (const e of v.history) {
    const te = e.teams[t];
    te.code.forEach((d, k) => cols[d - 1].push({ clue: te.clues[k], round: e.round }));
  }
  return cols;
}

function renderSteps(phase) {
  const steps = [['clues', 'Indizi'], ['guess', 'Decifrazione'], ['reveal', 'Risultati']];
  const idx = steps.findIndex((s) => s[0] === phase);
  if (idx < 0) return '';
  return `<div class="steps">${steps.map((s, i) => `${i ? '<span class="step-sep">›</span>' : ''}
    <span class="step ${i === idx ? 'now' : i < idx ? 'past' : ''}"><b>${i < idx ? '✓' : i + 1}</b>${s[1]}</span>`).join('')}</div>`;
}

// segnalini guadagnati nell'ultimo round (per evidenziarli)
function lastGains(v) {
  const last = v.history[v.history.length - 1];
  if (!last || !['reveal', 'ended', 'tiebreak'].includes(v.phase)) return null;
  return [0, 1].map((t) => ({ mis: !last.teams[t].ownOk, int: !!last.teams[1 - t].intercepted }));
}

function renderScore(v) {
  const gains = lastGains(v);
  const toks = (n, cls, fresh) => [0, 1].map((i) => `<span class="tok ${cls} ${i < n ? 'on' : ''} ${fresh && i === n - 1 ? 'new' : ''}"></span>`).join('');
  return `<div class="score">${v.teams.map((tm, t) => {
    const g = gains ? gains[t] : {};
    return `<div class="team soft-t${t}">
      <div class="tname c${t}">${esc(tm.name)}</div>
      <div class="tokrow"><span class="lbl">Intercettazioni ${g.int ? '<span class="plus int">+1</span>' : ''}</span>${toks(tm.interceptions, 'int', g.int)}</div>
      <div class="tokrow"><span class="lbl">Incomprensioni ${g.mis ? '<span class="plus mis">+1</span>' : ''}</span>${toks(tm.miscomms, 'mis', g.mis)}</div>
    </div>`;
  }).join('')}</div>
  <div class="legend"><span><span class="tok int on"></span> 2 intercettazioni = vittoria</span>
    <span><span class="tok mis on"></span> 2 incomprensioni = sconfitta</span></div>`;
}

function renderWords(v, t, hide = false) {
  const words = !hide && v.teams[t].words;
  return `<div class="words">${[0, 1, 2, 3].map((i) => words
    ? `<div class="word t${t}"><span class="n">${i + 1}</span>${esc(words[i])}</div>`
    : `<div class="word hidden-word"><span class="n">${i + 1}</span>?</div>`).join('')}</div>`;
}

function boardGrid(v, t, hideWords = false) {
  const cols = boardCols(v, t);
  const words = !hideWords && v.teams[t].words;
  return `<div class="board-cols">${cols.map((list, i) => `
      <div class="board-col bc${t}">
        <div class="head"><span class="n">${i + 1}</span><span>${words ? esc(words[i]) : '???'}</span></div>
        ${list.map((x) => `<div class="cl">${esc(x.clue)}<sup>R${x.round}</sup></div>`).join('') || '<div class="cl muted small">—</div>'}
      </div>`).join('')}
    </div>`;
}

function renderBoard(v, t, hideWords = false) {
  return `<div class="card bt${t}">
    <h2 class="c${t}">Indizi già usati da ${teamName(v, t)}</h2>
    <p class="small muted" style="margin-top:0">Sotto ogni numero, gli indizi dati nei round precedenti (R = round).</p>
    ${boardGrid(v, t, hideWords)}</div>`;
}

// versione compatta da mettere dentro i pannelli di gioco
function renderMiniBoard(v, t, title) {
  if (!v.history.length) return '';
  return `<div class="mini-board"><div class="mb-title">${title}</div>${boardGrid(v, t)}</div>`;
}

function renderHistory(v) {
  if (!v.history.length) return '';
  const rows = [];
  for (const e of [...v.history].reverse()) {
    e.teams.forEach((te, t) => {
      rows.push(`<tr>
        ${t === 0 ? `<td rowspan="2"><b>${e.round}</b></td>` : ''}
        <td>${tag(v, t)}<div class="small muted">${esc(te.encryptorName)}</div></td>
        <td>${te.clues.map(esc).join('<br>')}</td>
        <td class="code">${codeStr(te.code)}</td>
        <td><span class="code">${codeStr(te.ownGuess)}</span><br>${te.ownOk ? '<span class="yes">✓ giusto</span>' : '<span class="no">✗ incomprensione</span>'}</td>
        <td>${te.interceptGuess ? `<span class="code">${codeStr(te.interceptGuess)}</span><br>${te.intercepted ? `<span class="no">✓ intercettato da ${teamName(v, 1 - t)}</span>` : '<span class="muted">✗ non intercettato</span>'}` : '<span class="muted small">— (1° round)</span>'}</td>
      </tr>`);
    });
  }
  return `<details class="card"><summary>Storico dei round (${v.history.length})</summary><div class="table-scroll"><table>
    <thead><tr><th>Round</th><th>Squadra</th><th>Indizi</th><th>Codice</th><th>Risposta della squadra</th><th>Tentativo avversario</th></tr></thead>
    <tbody>${rows.join('')}</tbody></table></div></details>`;
}

// ------------------------------------------------------------ esiti del round
const ocHtml = (kind, icon, head, text = '') => `<div class="oc ${kind}"><div class="i">${icon}</div>
  <div><div class="h">${head}</div>${text ? `<div class="x">${text}</div>` : ''}</div></div>`;
const C = (a) => `<span class="code">${codeStr(a)}</span>`;

// segnalini presi da una squadra in questo round
function gainBadges(e, x) {
  const b = [];
  if (e.teams[1 - x].intercepted) b.push('<span class="gain int">+1 intercettazione</span>');
  if (!e.teams[x].ownOk) b.push('<span class="gain mis">+1 incomprensione</span>');
  return b.join('') || '<span class="gain none">nessun segnalino</span>';
}

// indizio per indizio: numero giusto, risposta della squadra, tentativo degli avversari
function clueTable(v, e, x, me) {
  const X = e.teams[x], y = 1 - x, words = v.teams[x].words;
  const lab = (t) => (me === t ? 'Voi' : teamName(v, t));
  const mark = (g, k) => (g ? `${g[k] || '–'} ${g[k] === X.code[k] ? '<span class="yes">✓</span>' : '<span class="no">✗</span>'}` : '<span class="muted">—</span>');
  return `<table class="check-table"><thead><tr><th>Indizio</th><th>Giusto</th><th>${lab(x)}</th><th>${lab(y)}</th></tr></thead><tbody>
    ${X.clues.map((cl, k) => `<tr><td><b>${esc(cl)}</b></td>
      <td><b>${X.code[k]}</b>${words ? ` <span class="small muted">${esc(words[X.code[k] - 1])}</span>` : ''}</td>
      <td>${mark(X.ownGuess, k)}</td><td>${mark(X.interceptGuess, k)}</td></tr>`).join('')}
  </tbody></table>`;
}

// colonna di una squadra: cosa ha fatto in questo round e i suoi indizi.
// I colori sono dal punto di vista di chi guarda (al master: della squadra stessa).
function teamResult(v, e, x, me) {
  const y = 1 - x, X = e.teams[x], Y = e.teams[y];
  const viewer = me === 0 || me === 1, mine = me === x;
  const items = [];
  if (mine) {
    items.push(X.ownOk ? ocHtml('good', '✅', 'Avete indovinato il vostro codice', `Era ${C(X.code)}.`)
      : ocHtml('bad', '❌', 'Incomprensione: avete sbagliato il vostro codice', `Avete risposto ${C(X.ownGuess)}, ma era ${C(X.code)}.`));
  } else if (viewer) {
    items.push(X.ownOk ? ocHtml('neutral', '•', 'Hanno indovinato il loro codice', `Era ${C(X.code)}.`)
      : ocHtml('good', '😅', 'Hanno sbagliato il loro codice', `Hanno risposto ${C(X.ownGuess)}, ma era ${C(X.code)}.`));
  } else {
    items.push(X.ownOk ? ocHtml('good', '✅', 'Ha indovinato il proprio codice', `Era ${C(X.code)}.`)
      : ocHtml('bad', '❌', 'Incomprensione', `Ha risposto ${C(X.ownGuess)}, ma era ${C(X.code)}.`));
  }
  if (!Y.interceptGuess) items.push(ocHtml('neutral', 'ℹ️', 'Al primo round non si intercetta'));
  else if (mine) {
    items.push(Y.intercepted ? ocHtml('good', '🎯', `Avete intercettato il codice di ${teamName(v, y)}!`, `Era ${C(Y.code)}.`)
      : ocHtml('neutral', '✖️', `Intercettazione su ${teamName(v, y)} non riuscita`, `Avete provato ${C(Y.interceptGuess)}, ma era ${C(Y.code)}. Nessuna penalità.`));
  } else if (viewer) {
    items.push(Y.intercepted ? ocHtml('bad', '⚠️', 'Hanno intercettato il vostro codice!', `Hanno indovinato ${C(Y.code)}.`)
      : ocHtml('good', '🛡️', 'Non sono riusciti a intercettarvi', `Hanno provato ${C(Y.interceptGuess)}, ma era ${C(Y.code)}.`));
  } else {
    items.push(Y.intercepted ? ocHtml('good', '🎯', `Ha intercettato ${teamName(v, y)}!`, `Codice ${C(Y.code)}.`)
      : ocHtml('neutral', '✖️', `Non ha intercettato ${teamName(v, y)}`, `Ha provato ${C(Y.interceptGuess)}, ma era ${C(Y.code)}.`));
  }
  return `<div class="res-col bt${x}">
    <div class="res-head"><div><div class="small muted">${mine ? 'La tua squadra' : viewer ? 'Squadra avversaria' : 'Squadra'}</div>
      <h2 class="c${x}">${teamName(v, x)}</h2></div><div class="gains">${gainBadges(e, x)}</div></div>
    <div class="outcomes">${items.join('')}</div>
    <h3 style="margin-top:.9rem">${mine ? 'I vostri indizi' : 'Indizi di ' + teamName(v, x)} · cifratore ${esc(X.encryptorName)}</h3>
    <div class="table-scroll">${clueTable(v, e, x, me)}</div>
  </div>`;
}

function renderRoundResult(v, e, me) {
  if (!e) return '';
  const order = me === 1 ? [1, 0] : [0, 1];
  return `<div class="res-grid">${order.map((x) => teamResult(v, e, x, me)).join('')}</div>`;
}

function renderBanner(v, me) {
  const r = v.result; if (!r) return '';
  const w = r.winner;
  let title;
  if (w === 0 || w === 1) title = me === w ? 'Avete vinto! 🎉' : me === 1 - w ? `Ha vinto ${teamName(v, w)}` : `Vince ${teamName(v, w)}!`;
  else title = r.reason.includes('interrotta') ? 'Partita interrotta' : 'Pareggio!';
  return `<div class="banner ${w === 0 || w === 1 ? 't' + w : ''}"><h1>${title}</h1><div>${esc(r.reason)}</div></div>`;
}

// Tre indizi, ognuno con i pulsanti 1-4 (con la parola o gli indizi passati sotto il numero)
function renderCodePicker(clues, draft, { kind, disabled, labels }) {
  return clues.map((cl, i) => `<div class="pick">
    <div class="q">Indizio ${i + 1}</div>
    <div class="clue">«${esc(cl)}»</div>
    <div class="nums">${[1, 2, 3, 4].map((n) => {
      const sel = draft && draft[i] === n; const used = draft && !sel && draft.includes(n);
      const lab = labels ? labels[n - 1] : '';
      return `<button class="num ${sel ? 'sel' : ''} ${used ? 'used' : ''}" ${disabled ? 'disabled' : ''} title="${esc(lab)}"
        data-act="draft" data-kind="${kind}" data-idx="${i}" data-value="${n}"><span class="d">${n}</span>${lab ? `<span class="w">${esc(lab)}</span>` : ''}</button>`;
    }).join('')}</div>
  </div>`).join('');
}

function renderChatLog(list) {
  if (!list || !list.length) return '<div class="muted small">Nessun messaggio. Usate la chat per mettervi d\'accordo senza farvi sentire dagli avversari.</div>';
  return list.map((m) => `<div class="msg ${m.master ? 'master' : ''}"><b>${esc(m.from)}</b>${esc(m.text)}</div>`).join('');
}
function scrollBottom(el, wasAtBottom) { if (el && wasAtBottom) el.scrollTop = el.scrollHeight; }
const atBottom = (el) => !el || el.scrollHeight - el.scrollTop - el.clientHeight < 40;
