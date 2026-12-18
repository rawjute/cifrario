'use strict';
// Cifrario - gioco a squadre di parole e codici segreti.
// Server senza dipendenze: avvia con  node server.js
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const DEFAULT_WORDS = require('./parole');

const PORT = Number(process.env.PORT) || 3000;
const MASTER_PASSWORD = process.env.MASTER_PASSWORD || crypto.randomBytes(3).toString('hex');
const PUBLIC_DIR = path.join(__dirname, 'public');

const games = new Map();          // codice partita -> partita
const playerTokens = new Map();   // token -> { code, pid }
const masterTokens = new Set();
const clients = new Set();        // connessioni SSE aperte
let LAN_URLS = [];                // indirizzi da comunicare ai giocatori

class GameError extends Error {}
const fail = (msg) => { throw new GameError(msg); };

// ---------------------------------------------------------------- utilità
const rid = (n = 16) => crypto.randomBytes(n).toString('hex');
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const randomCode = () => shuffle([1, 2, 3, 4]).slice(0, 3);
const normWord = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
const cleanText = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const sameCode = (a, b) => a.length === 3 && a.every((x, i) => x === b[i]);
const validCode = (a) => Array.isArray(a) && a.length === 3 && a.every((x) => [1, 2, 3, 4].includes(x)) && new Set(a).size === 3;

function newGameCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c;
  do { c = ''; for (let i = 0; i < 5; i++) c += A[crypto.randomInt(A.length)]; } while (games.has(c));
  return c;
}

function parseWords(text) {
  const seen = new Set(); const out = [];
  for (const raw of String(text || '').split(/[\n,;]+/)) {
    const w = cleanText(raw, 30); const k = normWord(w);
    if (!k || seen.has(k)) continue;
    seen.add(k); out.push(w);
    if (out.length >= 1000) break;
  }
  return out;
}

// ---------------------------------------------------------------- partita
function applySettings(s, o) {
  if (o.maxRounds != null) s.maxRounds = Math.min(12, Math.max(3, parseInt(o.maxRounds, 10) || 8));
  if (o.allowTeamChoice != null) s.allowTeamChoice = !!o.allowTeamChoice;
  if (['default', 'custom', 'mixed'].includes(o.wordMode)) s.wordMode = o.wordMode;
  if (o.customWords != null) s.customWords = parseWords(o.customWords);
  return s;
}

function createGame(opts = {}) {
  const g = {
    code: newGameCode(), createdAt: Date.now(), touchedAt: Date.now(),
    settings: applySettings({ maxRounds: 8, allowTeamChoice: true, wordMode: 'default', customWords: [] }, opts),
    phase: 'lobby', round: 0, players: new Map(), seq: 0,
    teams: [newTeam(cleanText(opts.team0, 20) || 'Arancio'), newTeam(cleanText(opts.team1, 20) || 'Blu')],
    cur: null, history: [], ready: new Set(), chat: [[], []], result: null, tiebreak: null,
  };
  games.set(g.code, g);
  return g;
}
function newTeam(name) { return { name, words: [], interceptions: 0, miscomms: 0, encCount: 0 }; }

function renameTeam(g, t, raw) {
  const name = cleanText(raw, 20);
  if (![0, 1].includes(t) || !name) fail('Scrivi un nome per la squadra.');
  if (normWord(name) === normWord(g.teams[1 - t].name)) fail("L'altra squadra ha già questo nome.");
  g.teams[t].name = name;
}

const members = (g, t) => [...g.players.values()].filter((p) => p.team === t).sort((a, b) => a.seq - b.seq);
const isConnected = (pid) => { for (const c of clients) if (c.pid === pid) return true; return false; };

function wordPool(g) {
  const s = g.settings;
  if (s.wordMode === 'custom') return s.customWords;
  if (s.wordMode === 'mixed') return parseWords([...DEFAULT_WORDS, ...s.customWords].join('\n'));
  return DEFAULT_WORDS;
}

function resetToLobby(g) {
  g.phase = 'lobby'; g.round = 0; g.cur = null; g.history = []; g.ready.clear();
  g.result = null; g.tiebreak = null; g.pending = null;
  for (const tm of g.teams) Object.assign(tm, { words: [], interceptions: 0, miscomms: 0, encCount: 0 });
}

function startGame(g) {
  if (g.phase !== 'lobby') fail('La partita è già iniziata.');
  // chi non ha scelto una squadra va nella squadra meno numerosa
  for (const p of [...g.players.values()].sort((a, b) => a.seq - b.seq)) {
    if (p.team === null) p.team = members(g, 0).length <= members(g, 1).length ? 0 : 1;
  }
  if (members(g, 0).length < 2 || members(g, 1).length < 2) fail('Servono almeno 2 giocatori per squadra.');
  const pool = wordPool(g);
  if (pool.length < 8) fail('Il banco di parole deve contenere almeno 8 parole.');
  const picked = shuffle([...pool]).slice(0, 8);
  g.teams[0].words = picked.slice(0, 4);
  g.teams[1].words = picked.slice(4, 8);
  for (const tm of g.teams) Object.assign(tm, { interceptions: 0, miscomms: 0, encCount: 0 });
  g.history = []; g.result = null; g.tiebreak = null; g.pending = null; g.round = 0;
  startRound(g);
}

function startRound(g) {
  g.round++;
  g.ready.clear();
  const encryptors = [0, 1].map((t) => {
    const m = members(g, t); const tm = g.teams[t];
    if (!m.length) return null;
    const p = m[tm.encCount % m.length]; tm.encCount++;
    return p.id;
  });
  g.cur = {
    encryptors, codes: [randomCode(), randomCode()], clues: [null, null],
    drafts: { own: [[0, 0, 0], [0, 0, 0]], intercept: [[0, 0, 0], [0, 0, 0]] },
    locked: { own: [false, false], intercept: [false, false] },
    lockedBy: { own: [null, null], intercept: [null, null] },
  };
  g.phase = 'clues';
}

function maybeReveal(g) {
  const L = g.cur.locked;
  if (L.own[0] && L.own[1] && (g.round < 2 || (L.intercept[0] && L.intercept[1]))) reveal(g);
}

function reveal(g) {
  const c = g.cur;
  const entry = { round: g.round, teams: [] };
  for (const t of [0, 1]) {
    const o = 1 - t;
    const ownOk = sameCode(c.drafts.own[t], c.codes[t]);
    const tried = g.round >= 2;
    const intercepted = tried && sameCode(c.drafts.intercept[o], c.codes[t]);
    if (!ownOk) g.teams[t].miscomms++;
    if (intercepted) g.teams[o].interceptions++;
    const enc = g.players.get(c.encryptors[t]);
    entry.teams[t] = {
      encryptorName: enc ? enc.name : '—', clues: c.clues[t], code: c.codes[t],
      ownGuess: [...c.drafts.own[t]], ownOk,
      interceptGuess: tried ? [...c.drafts.intercept[o]] : null, intercepted,
    };
  }
  g.history.push(entry);
  g.cur = null;
  g.phase = 'reveal';
  checkEnd(g);
}

function scoreOf(tm) { return tm.interceptions - tm.miscomms; }

function checkEnd(g) {
  const [a, b] = g.teams;
  const w0 = a.interceptions >= 2 || b.miscomms >= 2;
  const w1 = b.interceptions >= 2 || a.miscomms >= 2;
  const last = g.round >= g.settings.maxRounds;
  if (!w0 && !w1 && !last) return;
  const why = (t) => {
    const me = g.teams[t], other = g.teams[1 - t]; const r = [];
    if (me.interceptions >= 2) r.push(`${me.name} ha intercettato 2 codici`);
    if (other.miscomms >= 2) r.push(`${other.name} ha accumulato 2 incomprensioni`);
    return r.join(' e ');
  };
  if (w0 !== w1) { g.pending = { winner: w0 ? 0 : 1, reason: why(w0 ? 0 : 1) + '.' }; return; }
  const s0 = scoreOf(a), s1 = scoreOf(b);
  const prefix = last && !w0 ? `Ultimo round giocato. ` : `Condizioni di fine raggiunte da entrambe le squadre. `;
  const score = `Punteggio (intercettazioni − incomprensioni): ${a.name} ${s0}, ${b.name} ${s1}.`;
  if (s0 !== s1) { g.pending = { winner: s0 > s1 ? 0 : 1, reason: prefix + score }; return; }
  g.pending = { tiebreak: true, reason: prefix + score + ' Parità: si va allo spareggio!' };
}

// dopo i risultati di un round: round successivo oppure fine partita/spareggio
function advance(g) {
  const p = g.pending; g.pending = null;
  if (!p) return startRound(g);
  g.ready.clear();
  if (p.tiebreak) {
    g.phase = 'tiebreak';
    g.tiebreak = { guesses: [null, null], correct: [null, null], reason: p.reason };
  } else finish(g, p.winner, p.reason);
}

function finish(g, winner, reason) {
  g.phase = 'ended';
  g.result = { winner, reason };
}

function evaluateTiebreak(g) {
  const tb = g.tiebreak;
  for (const t of [0, 1]) {
    if (!tb.correct[t]) {
      tb.correct[t] = tb.guesses[t].map((w, i) => !!normWord(w) && normWord(w) === normWord(g.teams[1 - t].words[i]));
    }
  }
  const n = tb.correct.map((arr) => arr.filter(Boolean).length);
  const base = `Spareggio: ${g.teams[0].name} ha indovinato ${n[0]} parole avversarie, ${g.teams[1].name} ${n[1]}.`;
  if (n[0] === n[1]) finish(g, null, base + ' Pareggio!');
  else finish(g, n[0] > n[1] ? 0 : 1, base);
  g.result.tiebreak = true;
}

// ---------------------------------------------------------------- viste
function gameView(g, pid, isMaster) {
  const me = pid ? g.players.get(pid) : null;
  const myTeam = me ? me.team : null;
  const ended = g.phase === 'ended';
  const canSee = (t) => isMaster || ended || myTeam === t;
  const v = {
    code: g.code, phase: g.phase, round: g.round, maxRounds: g.settings.maxRounds,
    settings: isMaster
      ? { ...g.settings, customWords: g.settings.customWords.join('\n'), defaultCount: DEFAULT_WORDS.length }
      : { allowTeamChoice: g.settings.allowTeamChoice },
    me: me ? { id: me.id, name: me.name, team: me.team } : null,
    players: [...g.players.values()].sort((a, b) => a.seq - b.seq)
      .map((p) => ({ id: p.id, name: p.name, team: p.team, connected: isConnected(p.id), ready: g.ready.has(p.id) })),
    teams: g.teams.map((tm, t) => ({
      name: tm.name, words: canSee(t) && tm.words.length ? tm.words : null,
      interceptions: tm.interceptions, miscomms: tm.miscomms,
    })),
    history: g.history,
    result: g.result,
    gameOver: !!g.pending,
    cur: null, tiebreak: null,
  };
  if (isMaster) v.chats = g.chat;
  else v.chat = myTeam === null ? [] : g.chat[myTeam];

  if (g.cur) {
    const c = g.cur; const guessing = g.phase === 'guess';
    const mine = (t) => isMaster || myTeam === t;
    v.cur = {
      encryptors: c.encryptors,
      cluesSubmitted: c.clues.map((x) => !!x),
      clues: c.clues.map((cl, t) => (cl && (guessing || mine(t)) ? cl : null)),
      codes: c.codes.map((code, t) => (isMaster || (pid && c.encryptors[t] === pid) ? code : null)),
      drafts: {
        own: c.drafts.own.map((d, t) => (mine(t) ? d : null)),
        intercept: c.drafts.intercept.map((d, t) => (mine(t) ? d : null)),
      },
      locked: c.locked,
      lockedBy: c.lockedBy,
      interceptActive: g.round >= 2,
    };
  }
  if (g.tiebreak) {
    const tb = g.tiebreak;
    v.tiebreak = {
      reason: tb.reason,
      locked: tb.guesses.map(Boolean),
      guesses: tb.guesses.map((x, t) => (isMaster || ended || myTeam === t ? x : null)),
      correct: tb.correct,
    };
  }
  return v;
}

function gamesSummary() {
  return [...games.values()].sort((a, b) => b.createdAt - a.createdAt).map((g) => ({
    code: g.code, phase: g.phase, round: g.round, players: g.players.size,
    online: [...g.players.keys()].filter(isConnected).length, createdAt: g.createdAt,
  }));
}

function viewFor(c) {
  const g = c.code ? games.get(c.code) : null;
  if (c.kind === 'master') return { kind: 'master', urls: LAN_URLS, games: gamesSummary(), game: g ? gameView(g, null, true) : null };
  return { kind: 'player', game: g ? gameView(g, c.pid, false) : null };
}

function send(c) {
  try { c.res.write(`data: ${JSON.stringify(viewFor(c))}\n\n`); } catch { /* connessione chiusa */ }
}
function broadcast(g) {
  g.touchedAt = Date.now();
  for (const c of clients) if (c.code === g.code || c.kind === 'master') send(c);
}
function broadcastMasters() { for (const c of clients) if (c.kind === 'master') send(c); }

function dropClients(pred, event) {
  for (const c of [...clients]) {
    if (!pred(c)) continue;
    try { c.res.write(`event: ${event}\ndata: {}\n\n`); c.res.end(); } catch { /* già chiusa */ }
    clients.delete(c);
  }
}

// ---------------------------------------------------------------- azioni
function playerAction(tok, b) {
  const { code, pid } = tok;
  const g = games.get(code); if (!g) fail('Partita non trovata.');
  const me = g.players.get(pid); if (!me) fail('Non fai più parte della partita.');
  const t = me.team;
  const c = g.cur;

  switch (b.action) {
    case 'chooseTeam': {
      if (g.phase !== 'lobby') fail('La partita è già iniziata.');
      if (!g.settings.allowTeamChoice) fail('Le squadre le decide il master.');
      if (![0, 1].includes(b.team)) fail('Squadra non valida.');
      me.team = b.team; break;
    }
    case 'renameTeam': {
      if (g.phase !== 'lobby') fail('Il nome della squadra si sceglie prima di iniziare.');
      if (t === null) fail('Entra prima in una squadra.');
      renameTeam(g, t, b.name);
      break;
    }
    case 'clues': {
      if (g.phase !== 'clues' || t === null) fail('Non è il momento di scrivere indizi.');
      if (c.encryptors[t] !== pid) fail('Non sei il cifratore di questo round.');
      if (c.clues[t]) fail('Indizi già inviati.');
      const clues = (Array.isArray(b.clues) ? b.clues : []).slice(0, 3).map((x) => cleanText(x, 40));
      if (clues.length !== 3 || clues.some((x) => !x)) fail('Scrivi tutti e tre gli indizi.');
      c.clues[t] = clues;
      if (c.clues[0] && c.clues[1]) g.phase = 'guess';
      break;
    }
    case 'draft': {
      if (g.phase !== 'guess' || t === null) fail('Non è il momento di decifrare.');
      const kind = b.kind === 'intercept' ? 'intercept' : 'own';
      if (kind === 'own' && c.encryptors[t] === pid) fail('Il cifratore non può aiutare la squadra a decifrare.');
      if (kind === 'intercept' && g.round < 2) fail('Si intercetta dal secondo round.');
      if (c.locked[kind][t]) fail('Risposta già confermata.');
      const idx = parseInt(b.idx, 10); const val = parseInt(b.value, 10);
      if (!(idx >= 0 && idx < 3) || !(val >= 0 && val <= 4)) fail('Valore non valido.');
      const d = c.drafts[kind][t];
      if (val) { const j = d.indexOf(val); if (j >= 0 && j !== idx) d[j] = 0; } // ogni numero una sola volta
      d[idx] = d[idx] === val ? 0 : val;
      break;
    }
    case 'lock': {
      if (g.phase !== 'guess' || t === null) fail('Non è il momento di decifrare.');
      const kind = b.kind === 'intercept' ? 'intercept' : 'own';
      if (kind === 'own' && c.encryptors[t] === pid) fail('Il cifratore non può confermare il codice della sua squadra.');
      if (kind === 'intercept' && g.round < 2) fail('Si intercetta dal secondo round.');
      if (c.locked[kind][t]) fail('Già confermato.');
      if (!validCode(c.drafts[kind][t])) fail('Assegna un numero diverso (1-4) a ciascuno dei tre indizi.');
      c.locked[kind][t] = true;
      c.lockedBy[kind][t] = me.name;
      maybeReveal(g);
      break;
    }
    case 'ready': {
      if (g.phase !== 'reveal') fail('Non è il momento.');
      g.ready.add(pid);
      const active = [...g.players.values()].filter((p) => p.team !== null && isConnected(p.id));
      if (active.every((p) => g.ready.has(p.id))) advance(g);
      break;
    }
    case 'tiebreak': {
      if (g.phase !== 'tiebreak' || t === null) fail('Non è il momento dello spareggio.');
      if (g.tiebreak.guesses[t]) fail('La tua squadra ha già risposto.');
      const gs = (Array.isArray(b.guesses) ? b.guesses : []).slice(0, 4).map((x) => cleanText(x, 30));
      while (gs.length < 4) gs.push('');
      g.tiebreak.guesses[t] = gs;
      if (g.tiebreak.guesses[0] && g.tiebreak.guesses[1]) evaluateTiebreak(g);
      break;
    }
    case 'chat': {
      if (t === null) fail('Entra in una squadra per usare la chat.');
      const text = cleanText(b.text, 300); if (!text) return {};
      pushChat(g, t, { from: me.name, text });
      break;
    }
    default: fail('Azione sconosciuta.');
  }
  broadcast(g);
  return {};
}

function pushChat(g, t, msg) {
  const list = g.chat[t];
  list.push({ ...msg, at: Date.now() });
  if (list.length > 200) list.splice(0, list.length - 200);
}

function masterAction(b) {
  if (b.action === 'create') {
    const g = createGame(b);
    broadcastMasters();
    return { code: g.code };
  }
  const g = games.get(String(b.code || '').toUpperCase()); if (!g) fail('Partita non trovata.');
  const player = b.playerId ? g.players.get(b.playerId) : null;

  switch (b.action) {
    case 'settings': {
      if (g.phase !== 'lobby') fail('Le impostazioni si cambiano prima di avviare.');
      applySettings(g.settings, b);
      break;
    }
    case 'renameTeam': renameTeam(g, b.team, b.name); break;
    case 'moveTeam': {
      if (!player) fail('Giocatore non trovato.');
      if (![0, 1, null].includes(b.team)) fail('Squadra non valida.');
      if (g.cur && g.cur.encryptors.includes(player.id) && player.team !== b.team) {
        fail('Non puoi spostare il cifratore durante il round: cambia prima il cifratore.');
      }
      player.team = b.team; break;
    }
    case 'shuffle': {
      if (g.phase !== 'lobby') fail('Si mescola solo prima di iniziare.');
      shuffle([...g.players.values()]).forEach((p, i) => { p.team = i % 2; });
      break;
    }
    case 'kick': {
      if (!player) fail('Giocatore non trovato.');
      if (g.cur && g.cur.encryptors.includes(player.id)) {
        const t = player.team; const others = members(g, t).filter((p) => p.id !== player.id);
        if (g.phase === 'clues' && !g.cur.clues[t] && others.length) g.cur.encryptors[t] = others[0].id;
      }
      g.players.delete(player.id); g.ready.delete(player.id);
      for (const [k, v] of playerTokens) if (v.pid === player.id) playerTokens.delete(k);
      dropClients((c) => c.pid === player.id, 'kicked');
      break;
    }
    case 'start': startGame(g); break;
    case 'setEncryptor': {
      if (g.phase !== 'clues') fail('Il cifratore si cambia durante la scrittura degli indizi.');
      const t = b.team;
      if (![0, 1].includes(t) || !player || player.team !== t) fail('Scegli un giocatore di quella squadra.');
      if (g.cur.clues[t]) fail('Questa squadra ha già inviato gli indizi.');
      g.cur.encryptors[t] = player.id; break;
    }
    case 'unlock': {
      if (g.phase !== 'guess') fail('Si può sbloccare solo durante la decifrazione.');
      const kind = b.kind === 'intercept' ? 'intercept' : 'own';
      if (![0, 1].includes(b.team)) fail('Squadra non valida.');
      g.cur.locked[kind][b.team] = false; g.cur.lockedBy[kind][b.team] = null; break;
    }
    case 'next': {
      if (g.phase !== 'reveal') fail('Si passa al round successivo dopo i risultati.');
      advance(g); break;
    }
    case 'tbToggle': {
      const tb = g.tiebreak;
      if (g.phase !== 'ended' || !tb || !tb.correct[b.team] || !(b.idx >= 0 && b.idx < 4)) fail('Niente da correggere.');
      tb.correct[b.team][b.idx] = !tb.correct[b.team][b.idx];
      evaluateTiebreak(g); break;
    }
    case 'end': {
      if (g.phase === 'lobby' || g.phase === 'ended') fail('Nessuna partita in corso.');
      g.cur = null; g.pending = null; finish(g, null, 'Partita interrotta dal master.'); break;
    }
    case 'newGame': resetToLobby(g); break;
    case 'chat': {
      if (![0, 1].includes(b.team)) fail('Squadra non valida.');
      const text = cleanText(b.text, 300); if (!text) return {};
      pushChat(g, b.team, { from: 'Master', text, master: true });
      break;
    }
    case 'delete': {
      games.delete(g.code);
      for (const [k, v] of playerTokens) if (v.code === g.code) playerTokens.delete(k);
      dropClients((c) => c.kind === 'player' && c.code === g.code, 'invalid');
      for (const c of clients) if (c.code === g.code) send(c);
      broadcastMasters();
      return {};
    }
    default: fail('Azione sconosciuta.');
  }
  broadcast(g);
  return {};
}

function handleApi(route, b) {
  if (route === 'login') {
    if (String(b.password || '') !== MASTER_PASSWORD) fail('Password errata.');
    const token = rid(); masterTokens.add(token); return { token };
  }
  if (route === 'join') {
    const code = String(b.code || '').toUpperCase().trim();
    const g = games.get(code); if (!g) fail('Codice partita inesistente.');
    const name = cleanText(b.name, 20); if (!name) fail('Scrivi il tuo nome.');
    let p = [...g.players.values()].find((x) => normWord(x.name) === normWord(name) && normWord(name));
    if (p && isConnected(p.id)) fail('Questo nome è già usato da un giocatore collegato.');
    if (p) {
      // rientro di un giocatore disconnesso (ad esempio da un altro dispositivo)
      for (const [k, v] of playerTokens) if (v.pid === p.id) playerTokens.delete(k);
    } else {
      if (g.players.size >= 40) fail('La partita è piena.');
      p = { id: rid(6), name, team: null, seq: g.seq++ };
      g.players.set(p.id, p);
    }
    const token = rid(); playerTokens.set(token, { code, pid: p.id });
    broadcast(g);
    return { token, code };
  }
  if (route === 'action') {
    const token = String(b.token || '');
    if (masterTokens.has(token)) return masterAction(b);
    const tok = playerTokens.get(token); if (!tok) fail('Sessione scaduta: rientra nella partita.');
    return playerAction(tok, b);
  }
  fail('Richiesta sconosciuta.');
}

// ---------------------------------------------------------------- HTTP
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

function serveStatic(pathname, res) {
  if (pathname === '/') pathname = '/index.html';
  if (pathname === '/master') pathname = '/master.html';
  const file = path.normalize(path.join(PUBLIC_DIR, pathname));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Non trovato'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 200000) { reject(new GameError('Richiesta troppo grande.')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new GameError('Richiesta non valida.')); } });
    req.on('error', reject);
  });
}

function json(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function handleEvents(req, res, url) {
  const t = url.searchParams.get('t') || '';
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 2000\n\n');
  let client;
  if (masterTokens.has(t)) client = { res, kind: 'master', code: (url.searchParams.get('g') || '').toUpperCase() || null };
  else if (playerTokens.has(t)) { const { code, pid } = playerTokens.get(t); client = { res, kind: 'player', code, pid }; }
  else { res.write('event: invalid\ndata: {}\n\n'); return res.end(); }
  clients.add(client);
  const g = client.code ? games.get(client.code) : null;
  if (g && client.kind === 'player') broadcast(g); else send(client);
  req.on('close', () => {
    if (!clients.delete(client)) return;
    const gg = client.code ? games.get(client.code) : null;
    if (gg && client.kind === 'player') broadcast(gg);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/events') return handleEvents(req, res, url);
    if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
      const body = await readBody(req);
      return json(res, 200, handleApi(url.pathname.slice(5), body) || {});
    }
    if (req.method === 'GET') return serveStatic(decodeURIComponent(url.pathname), res);
    res.writeHead(405); res.end();
  } catch (e) {
    if (e instanceof GameError) json(res, 400, { error: e.message });
    else { console.error(e); json(res, 500, { error: 'Errore interno del server.' }); }
  }
});

// battito per tenere vive le connessioni e pulizia delle partite abbandonate
setInterval(() => { for (const c of clients) { try { c.res.write(': ping\n\n'); } catch { /* ignora */ } } }, 20000);
setInterval(() => {
  const limit = Date.now() - 24 * 3600 * 1000;
  for (const g of games.values()) {
    const active = [...clients].some((c) => c.code === g.code);
    if (!active && g.touchedAt < limit) {
      games.delete(g.code);
      for (const [k, v] of playerTokens) if (v.code === g.code) playerTokens.delete(k);
    }
  }
}, 10 * 60 * 1000);

server.listen(PORT, '0.0.0.0', () => {
  const ips = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) ips.push(a.address);
  }
  LAN_URLS = ips.map((ip) => `http://${ip}:${PORT}`);
  if (!LAN_URLS.length) LAN_URLS = [`http://localhost:${PORT}`];
  console.log('\n  CIFRARIO è in esecuzione\n');
  console.log(`  Su questo computer:   http://localhost:${PORT}`);
  for (const ip of ips) console.log(`  Per i giocatori:      http://${ip}:${PORT}`);
  console.log(`\n  Pannello master:      http://localhost:${PORT}/master`);
  console.log(`  Password master:      ${MASTER_PASSWORD}${process.env.MASTER_PASSWORD ? '' : '   (generata a caso: impostala con MASTER_PASSWORD)'}`);
  console.log('\n  Per fermare il server premi Ctrl+C.\n');
});

module.exports = { server, games };
