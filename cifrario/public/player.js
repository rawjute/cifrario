// Pagina dei giocatori
const LS_KEY = 'cifrario_giocatore';
let session = null;
try { session = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch { session = null; }
let es = null;
let view = null;
let lastStage = null;

function showJoin(msg) {
  if (es) { es.close(); es = null; }
  $('#game').classList.add('hidden');
  $('#join').classList.remove('hidden');
  const params = new URLSearchParams(location.search);
  if (params.get('g') && !$('#join-code').value) $('#join-code').value = params.get('g').toUpperCase();
  if (session && session.name && !$('#join-name').value) $('#join-name').value = session.name;
  if (msg) toast(msg, true);
}

function startSession() {
  $('#join').classList.add('hidden');
  $('#game').classList.remove('hidden');
  if (es) es.close();
  es = connect('/events?t=' + encodeURIComponent(session.token), {
    onState: (d) => { if (!d.game) return expire('La partita non esiste più.'); view = d.game; render(view); },
    onInvalid: () => expire('La sessione non è più valida: rientra nella partita.'),
    onKicked: () => expire('Sei stato rimosso dalla partita.'),
  });
}
function expire(msg) {
  if (session) { session = { name: session.name }; localStorage.setItem(LS_KEY, JSON.stringify(session)); }
  showJoin(msg);
}

async function act(body, okMsg) {
  try { await api('action', { token: session.token, ...body }); if (okMsg) toast(okMsg); return true; }
  catch (e) { toast(e.message, true); return false; }
}

const nameOf = (v, id) => (v.players.find((p) => p.id === id) || {}).name || '—';

// ------------------------------------------------------------------ "cosa fare ora"
function todo(v, me) {
  const t = me.team, o = t === null ? null : 1 - t, cur = v.cur;
  const T = (cls, icon, title, desc = '') => ({ cls, icon, title, desc });
  if (v.phase === 'lobby') {
    if (t === null) return T('go', '👉', 'Scegli la tua squadra', 'Premi «Entra» sotto la squadra che preferisci.');
    return T('wait', '⏳', `Sei nella squadra ${teamName(v, t)}`, 'Potete scegliere il nome della squadra. La partita inizia quando il master la avvia.');
  }
  if (t === null) return T('wait', '👀', 'Stai guardando la partita', 'Il master può inserirti in una squadra.');
  if (v.phase === 'clues') {
    const isEnc = cur.encryptors[t] === me.id;
    if (isEnc && !cur.cluesSubmitted[t]) return T('go', '✍️', 'Tocca a te: sei il cifratore!', 'Scrivi tre indizi seguendo il codice segreto qui sotto.');
    if (isEnc) return T('done', '✅', 'Indizi inviati', `Aspetta che finisca anche il cifratore di ${teamName(v, o)}.`);
    return T('wait', '⏳', `${esc(nameOf(v, cur.encryptors[t]))} sta scrivendo gli indizi per voi`,
      'Intanto ripassate gli indizi già usati dagli avversari, più in basso: vi serviranno per intercettarli.');
  }
  if (v.phase === 'guess') {
    const isEnc = cur.encryptors[t] === me.id;
    const ownDone = cur.locked.own[t];
    const intDone = !cur.interceptActive || cur.locked.intercept[t];
    if (ownDone && intDone) return T('done', '✅', 'Fatto! Risposte confermate', `Aspettate che ${teamName(v, o)} confermi le sue.`);
    if (isEnc) {
      return T('go', '🤐', 'La tua squadra sta decifrando i tuoi indizi',
        cur.interceptActive && !intDone ? `Non suggerire! Intanto aiuta a intercettare ${teamName(v, o)}.` : 'Non suggerire: guarda e basta!');
    }
    const parts = [];
    if (!ownDone) parts.push('indovinate il vostro codice');
    if (!intDone) parts.push(`intercettate quello di ${teamName(v, o)}`);
    return T('go', '🔎', parts[0][0].toUpperCase() + parts.join(' e ').slice(1),
      'Scegliete un numero per ogni indizio. Tutta la squadra vede le stesse scelte; chiunque può confermare.');
  }
  if (v.phase === 'reveal') {
    const ready = v.players.find((p) => p.id === me.id)?.ready;
    if (v.gameOver) {
      return ready ? T('done', '🏁', 'Sei pronto', 'Il risultato finale appare quando sono pronti tutti (o quando lo decide il master).')
        : T('go', '🏁', `Ultimo round: la partita è finita!`, 'Leggi com\'è andato il round, poi premi «Vedi il risultato finale».');
    }
    return ready ? T('done', '✅', 'Sei pronto', 'Il round successivo parte quando sono pronti tutti (o quando lo decide il master).')
      : T('go', '📋', `Ecco com'è andato il round ${v.round}`, 'Leggi i risultati, poi premi «Pronto per il prossimo round».');
  }
  if (v.phase === 'tiebreak') {
    return v.tiebreak.locked[t] ? T('done', '✅', 'Risposte dello spareggio inviate', `Aspettate ${teamName(v, o)}.`)
      : T('go', '⚖️', `Spareggio: indovinate le 4 parole di ${teamName(v, o)}`, 'Usate gli indizi che hanno dato durante la partita.');
  }
  if (v.phase === 'ended') {
    const w = v.result && v.result.winner;
    if (w === t) return T('win', '🏆', 'Avete vinto!', esc(v.result.reason));
    if (w === o) return T('lose', '🙁', `Ha vinto ${teamName(v, o)}`, esc(v.result.reason));
    return T('wait', '🤝', 'Partita finita', esc(v.result ? v.result.reason : ''));
  }
  return T('wait', '', '', '');
}

// ------------------------------------------------------------------ render
function render(v) {
  const me = v.me; const t = me.team; const opp = t === null ? null : 1 - t;
  document.title = `Cifrario · ${v.code}`;

  // all'inizio di una nuova fase torna in cima, dove c'è cosa fare
  const stage = v.phase + v.round;
  if (lastStage && lastStage !== stage) window.scrollTo({ top: 0, behavior: 'smooth' });
  lastStage = stage;

  dyn($('#hdr'), `<span class="pill">Partita <b class="mono">${esc(v.code)}</b></span>
    <span class="pill">${esc(me.name)} ${t !== null ? tag(v, t) : ''}</span>`);

  dyn($('#banner'), v.phase === 'ended' ? renderBanner(v, t)
    : v.phase === 'tiebreak' ? `<div class="banner"><h1>Spareggio!</h1><div>${esc(v.tiebreak.reason)}</div></div>` : '');

  const td = todo(v, me);
  dyn($('#todo'), v.phase === 'ended' ? '' : `<div class="todo ${td.cls}"><div class="ico">${td.icon}</div><div><div class="t">${td.title}</div><div class="d">${td.desc}</div></div></div>`);

  dyn($('#roundbar'), ['clues', 'guess', 'reveal'].includes(v.phase)
    ? `<div class="card roundbar"><span class="rn">Round ${v.round} di ${v.maxRounds}</span>${renderSteps(v.phase)}</div>` : '');

  renderAction(v, me, t, opp);

  if (v.phase === 'lobby' || v.phase === 'guess' || t === null) dyn($('#words-card'), '');
  else dyn($('#words-card'), `<div class="card bt${t}"><h3>Le parole segrete della tua squadra</h3>${renderWords(v, t)}
    <p class="small muted" style="margin:.6rem 0 0">Le vedete solo voi e restano le stesse per tutta la partita.</p></div>`);

  dyn($('#score'), renderScore(v));

  $('#chat-card').classList.toggle('hidden', t === null);
  const log = $('#chat-log'); const bottom = atBottom(log);
  dyn(log, renderChatLog(v.chat)); scrollBottom(log, bottom);

  if (v.phase === 'lobby') { dyn($('#boards'), ''); dyn($('#history'), ''); }
  else if (v.phase === 'guess') { dyn($('#boards'), ''); dyn($('#history'), renderHistory(v)); }
  else {
    const order = t === 1 ? [0, 1] : [1, 0]; // prima il tabellone avversario
    dyn($('#boards'), order.map((x) => renderBoard(v, x)).join(''));
    dyn($('#history'), renderHistory(v));
  }
}

function renderAction(v, me, t, opp) {
  const A = $('#act-a'), B = $('#act-b'), C = $('#act-c');
  const cur = v.cur;

  if (v.phase === 'lobby') {
    dyn(A, renderLobbyTeams(v, me));
    if (t === null) dyn(B, '');
    else put(B, `rename-${t}-${v.teams[t].name}`, () => `<div class="card bt${t}">
      <h2>Il nome della vostra squadra</h2>
      <form id="rename-form" class="inline-form">
        <input type="text" name="name" maxlength="20" value="${teamName(v, t)}" autocomplete="off" aria-label="Nome della squadra">
        <button class="btn t${t}" type="submit">Salva</button>
      </form>
      <p class="small muted" style="margin-bottom:0">Chiunque della squadra può cambiarlo, finché la partita non inizia.</p></div>`);
    dyn(C, RULES);
    return;
  }
  if (t === null) { dyn(A, ''); dyn(B, ''); dyn(C, ''); return; }

  if (v.phase === 'clues') {
    const isEnc = cur.encryptors[t] === me.id;
    if (isEnc && !cur.cluesSubmitted[t]) {
      const words = v.teams[t].words || [];
      put(A, `clueform-${v.round}-${t}`, () => `<div class="card bt${t}">
        <h2>Il tuo codice segreto</h2>
        <div class="code-big">${cur.codes[t].map((d) => `<span>${d}</span>`).join('')}</div>
        <p class="small">Scrivi un indizio per ciascuna parola, <b>nell'ordine del codice</b>. La tua squadra dovrà capire a quali parole ti riferisci.
          Attenzione: anche gli avversari leggono gli indizi, quindi evita quelli troppo ovvi. Non usare le parole segrete.</p>
        ${renderMiniBoard(v, t, 'I tuoi indizi già usati: gli avversari li conoscono, cerca di variare')}
        <form id="clue-form">
          ${cur.codes[t].map((d, i) => `<div class="clue-input">
            <div class="for"><span class="d">${d}</span>${esc(words[d - 1] || '')}</div>
            <input type="text" name="c${i}" maxlength="40" autocomplete="off" required placeholder="Indizio ${i + 1}" aria-label="Indizio per ${esc(words[d - 1] || '')}">
          </div>`).join('')}
          <button class="btn big ok" type="submit">Invia gli indizi</button>
        </form></div>`);
    } else if (isEnc) {
      dyn(A, `<div class="card bt${t}"><h2>I tuoi indizi</h2>
        <div class="code-big">${cur.codes[t].map((d) => `<span>${d}</span>`).join('')}</div>
        <p style="text-align:center;font-weight:700">${cur.clues[t].map(esc).join(' · ')}</p></div>`);
    } else dyn(A, '');
    dyn(B, `<div class="card"><h3>A che punto sono i cifratori</h3><ul class="status-list">${[0, 1].map((x) => `<li>
      ${tag(v, x)} <b>${esc(nameOf(v, cur.encryptors[x]))}</b>
      ${cur.cluesSubmitted[x] ? '<span class="check">✓ indizi pronti</span>' : '<span class="wait">sta scrivendo…</span>'}</li>`).join('')}</ul></div>`);
    dyn(C, '');
    return;
  }

  if (v.phase === 'guess') {
    const isEnc = cur.encryptors[t] === me.id;
    const ownLocked = cur.locked.own[t]; const intLocked = cur.locked.intercept[t];
    const ownDraft = cur.drafts.own[t]; const intDraft = cur.drafts.intercept[t];
    const full = (d) => d.every(Boolean);
    const missing = (d) => d.filter((x) => !x).length;
    const chip = (done, off) => (off ? '<span class="chip off-c">dal 2° round</span>' : done ? '<span class="chip done-c">✓ confermato</span>' : '<span class="chip todo-c">da fare</span>');

    const own = `<div class="card bt${t}">
      <div class="task-head"><h2>1 · Il vostro codice</h2>${chip(ownLocked)}</div>
      <p class="small muted" style="margin-top:0">Indizi di <b>${esc(nameOf(v, cur.encryptors[t]))}</b>. A quale delle vostre parole si riferisce ciascuno?</p>
      ${renderMiniBoard(v, t, 'I vostri indizi dei round precedenti')}
      ${renderCodePicker(cur.clues[t], ownDraft, { kind: 'own', disabled: ownLocked || isEnc, labels: v.teams[t].words })}
      <div class="task-foot">${ownLocked ? `<div class="note ok">Confermato da ${esc(cur.lockedBy.own[t] || '')}: <span class="code">${codeStr(ownDraft)}</span></div>`
        : isEnc ? '<div class="note warn">Sei tu il cifratore: guarda la tua squadra senza suggerire.</div>'
          : `<button class="btn ok" data-act="lock" data-kind="own" ${full(ownDraft) ? '' : 'disabled'}>Conferma il codice</button>
             <span class="small muted">${full(ownDraft) ? 'Sicuri? Dopo non si può cambiare.' : `Manca${missing(ownDraft) > 1 ? 'no' : ''} ${missing(ownDraft)} numer${missing(ownDraft) > 1 ? 'i' : 'o'}`}</span>`}</div>
      </div>`;

    let inter;
    if (!cur.interceptActive) {
      inter = `<div class="card bt${opp}">
        <div class="task-head"><h2>2 · Intercetta ${teamName(v, opp)}</h2>${chip(false, true)}</div>
        <p class="small muted" style="margin-top:0">Questi sono gli indizi di ${teamName(v, opp)}. Al primo round non si intercetta: ricordateli, vi serviranno.</p>
        ${cur.clues[opp].map((c, i) => `<div class="pick"><div class="q">Indizio ${i + 1}</div><div class="clue">«${esc(c)}»</div></div>`).join('')}
      </div>`;
    } else {
      inter = `<div class="card bt${opp}">
        <div class="task-head"><h2>2 · Intercetta ${teamName(v, opp)}</h2>${chip(intLocked)}</div>
        <p class="small muted" style="margin-top:0">Confronta i nuovi indizi con quelli che ${teamName(v, opp)} ha già usato per ogni numero.</p>
        ${renderMiniBoard(v, opp, `Indizi già usati da ${teamName(v, opp)}`)}
        ${renderCodePicker(cur.clues[opp], intDraft, { kind: 'intercept', disabled: intLocked })}
        <div class="task-foot">${intLocked ? `<div class="note ok">Confermato da ${esc(cur.lockedBy.intercept[t] || '')}: <span class="code">${codeStr(intDraft)}</span></div>`
          : `<button class="btn t${opp}" data-act="lock" data-kind="intercept" ${full(intDraft) ? '' : 'disabled'}>Conferma l'intercettazione</button>
             <span class="small muted">${full(intDraft) ? 'Se indovinate, guadagnate un segnalino.' : `Manca${missing(intDraft) > 1 ? 'no' : ''} ${missing(intDraft)} numer${missing(intDraft) > 1 ? 'i' : 'o'}`}</span>`}</div>
      </div>`;
    }
    dyn(A, `<div class="two">${own}${inter}</div>`);
    dyn(B, `<div class="card"><h3>Chi ha già confermato</h3><ul class="status-list">${[0, 1].map((x) => `<li>
      ${tag(v, x)} proprio codice ${cur.locked.own[x] ? '<span class="check">✓</span>' : '<span class="wait">…</span>'}
      ${cur.interceptActive ? ` · intercettazione ${cur.locked.intercept[x] ? '<span class="check">✓</span>' : '<span class="wait">…</span>'}` : ''}
      </li>`).join('')}</ul></div>`);
    dyn(C, '');
    return;
  }

  if (v.phase === 'reveal') {
    const last = v.history[v.history.length - 1];
    const active = v.players.filter((p) => p.team !== null && p.connected);
    const nReady = active.filter((p) => p.ready).length;
    const meReady = v.players.find((p) => p.id === me.id)?.ready;
    dyn(A, `<div class="card"><h2>Risultati del round ${last.round}</h2>${renderRoundResult(v, last, t)}</div>`);
    dyn(B, `<div class="card row between">
      <span class="muted">Pronti: <b>${nReady}</b> su ${active.length}</span>
      ${meReady ? '<span class="check">✓ Sei pronto</span>' : `<button class="btn ok" data-act="ready">${v.gameOver ? 'Vedi il risultato finale ›' : 'Pronto per il prossimo round ›'}</button>`}
      </div>`);
    dyn(C, '');
    return;
  }

  if (v.phase === 'tiebreak') {
    const tb = v.tiebreak;
    if (!tb.locked[t]) {
      const hints = boardCols(v, opp).map((list) => list.map((x) => x.clue).join(', ') || 'nessun indizio');
      put(A, `tb-${t}`, () => `<div class="card bt${opp}">
        <h2>Le parole di ${teamName(v, opp)}</h2>
        <p class="small muted">Mettetevi d'accordo in chat: chi invia risponde per tutta la squadra. Maiuscole e accenti non contano.</p>
        <form id="tb-form">${[0, 1, 2, 3].map((i) => `<label class="field"><span><b>Parola ${i + 1}</b> · indizi usati: ${esc(hints[i])}</span>
          <input type="text" name="w${i}" maxlength="30" autocomplete="off"></label>`).join('')}
          <button class="btn big" type="submit">Invia le risposte della squadra</button></form></div>`);
    } else {
      dyn(A, `<div class="card"><h2>Le vostre risposte</h2><p>${tb.guesses[t].map((w, i) => `${i + 1}. ${esc(w || '—')}`).join('<br>')}</p></div>`);
    }
    dyn(B, ''); dyn(C, '');
    return;
  }

  if (v.phase === 'ended') {
    const last = v.history[v.history.length - 1];
    dyn(A, `<div class="card"><h2>Le parole segrete erano</h2>
      ${[0, 1].map((x) => `<h3 class="c${x}" style="margin-top:.8rem">${teamName(v, x)}</h3>${renderWords(v, x)}`).join('')}
      ${renderTiebreakResult(v)}</div>`);
    dyn(B, last ? `<div class="card"><h2>Ultimo round (${last.round})</h2>${renderRoundResult(v, last, t)}</div>` : '');
    dyn(C, '');
  }
}

function renderTiebreakResult(v) {
  const tb = v.tiebreak; if (!tb || !tb.correct[0]) return '';
  return `<h3 style="margin-top:1rem">Spareggio</h3><div class="two">${[0, 1].map((t) => `<div>
    <b class="c${t}">${teamName(v, t)}</b> ha provato:
    ${tb.guesses[t].map((w, i) => `<div class="tb-word"><span class="g">${i + 1}. ${esc(w || '—')}</span>
      ${tb.correct[t][i] ? '<span class="yes">✓ giusta</span>' : '<span class="no">✗</span>'}</div>`).join('')}
    </div>`).join('')}</div>`;
}

function renderLobbyTeams(v, me) {
  const allow = v.settings.allowTeamChoice;
  const li = (p) => `<li><span class="dot ${p.connected ? 'on' : ''}"></span><span class="name">${esc(p.name)}</span>${p.id === me.id ? '<span class="you">tu</span>' : ''}</li>`;
  const none = v.players.filter((p) => p.team === null);
  return `<div class="card">
    <h2>Le squadre</h2>
    <p class="muted" style="margin-top:0">${allow ? 'Scegli in quale squadra giocare.' : 'Le squadre le forma il master.'}</p>
    <div class="two">${[0, 1].map((t) => {
      const list = v.players.filter((p) => p.team === t);
      return `<div class="card bt${t} soft-t${t}" style="box-shadow:none">
        <div class="team-head"><h2 class="c${t}">${teamName(v, t)}</h2><span class="small muted">${list.length} giocator${list.length === 1 ? 'e' : 'i'}</span></div>
        <ul class="player-list">${list.map(li).join('') || '<li class="muted small">Ancora nessuno</li>'}</ul>
        ${allow && me.team !== t ? `<button class="btn t${t}" style="margin-top:.6rem;width:100%" data-act="team" data-team="${t}">Entra in ${teamName(v, t)}</button>` : ''}
      </div>`;
    }).join('')}</div>
    ${none.length ? `<p class="small muted" style="margin-bottom:0">Senza squadra: ${none.map((p) => esc(p.name)).join(', ')}. All'avvio verranno assegnati in automatico.</p>` : ''}
  </div>`;
}

const RULES = `<details class="card" open><summary>Come si gioca</summary>
  <ol class="small" style="margin:0;padding-left:1.2rem;display:grid;gap:.35rem">
    <li>Ogni squadra riceve <b>4 parole segrete</b>, numerate da 1 a 4. Le vede solo lei.</li>
    <li>A ogni round, a turno, un giocatore fa il <b>cifratore</b>: riceve un codice di tre cifre (ad esempio 3·1·4) e scrive un indizio per ciascuna di quelle parole.</li>
    <li>La sua squadra deve ricostruire il codice. Se sbaglia prende un'<b>incomprensione</b> 🔴.</li>
    <li>Dal 2° round anche gli avversari provano a indovinare il vostro codice, aiutandosi con gli indizi dei round precedenti. Se ci riescono prendono un'<b>intercettazione</b> 🟢.</li>
    <li>Con 2 intercettazioni si vince, con 2 incomprensioni si perde.</li>
  </ol></details>`;

// ------------------------------------------------------------------ eventi
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'); if (!b || b.disabled) return;
  const d = b.dataset;
  if (d.act === 'team') act({ action: 'chooseTeam', team: Number(d.team) });
  if (d.act === 'draft') act({ action: 'draft', kind: d.kind, idx: Number(d.idx), value: Number(d.value) });
  if (d.act === 'lock') act({ action: 'lock', kind: d.kind }, d.kind === 'own' ? 'Codice confermato' : 'Intercettazione confermata');
  if (d.act === 'ready') act({ action: 'ready' });
});

document.addEventListener('submit', async (e) => {
  const f = e.target;
  if (f.id === 'clue-form') {
    e.preventDefault();
    const clues = [0, 1, 2].map((i) => f.elements['c' + i].value);
    const btn = f.querySelector('button'); btn.disabled = true;
    await act({ action: 'clues', clues }, 'Indizi inviati'); btn.disabled = false;
  }
  if (f.id === 'tb-form') {
    e.preventDefault();
    if (!confirm('Inviare le risposte per tutta la squadra?')) return;
    await act({ action: 'tiebreak', guesses: [0, 1, 2, 3].map((i) => f.elements['w' + i].value) });
  }
  if (f.id === 'rename-form') {
    e.preventDefault();
    await act({ action: 'renameTeam', name: f.elements.name.value }, 'Nome della squadra salvato');
  }
});

$('#chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const inp = $('#chat-input'); const text = inp.value.trim(); if (!text) return;
  inp.value = ''; act({ action: 'chat', text });
});

$('#join-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const code = $('#join-code').value.trim().toUpperCase(); const name = $('#join-name').value.trim();
  try {
    const r = await api('join', { code, name });
    session = { token: r.token, code: r.code, name };
    localStorage.setItem(LS_KEY, JSON.stringify(session));
    history.replaceState(null, '', '/');
    lastStage = null;
    startSession();
  } catch (err) { toast(err.message, true); }
});

$('#leave').addEventListener('click', () => {
  if (!confirm('Vuoi uscire da questa partita? Potrai rientrare con lo stesso nome.')) return;
  session = { name: session.name }; localStorage.setItem(LS_KEY, JSON.stringify(session));
  showJoin();
});

// avvio
const urlCode = new URLSearchParams(location.search).get('g');
if (session && session.token && (!urlCode || urlCode.toUpperCase() === session.code)) startSession();
else showJoin();
