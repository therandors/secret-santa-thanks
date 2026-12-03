// Secret Santa Thanks — game server.
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import QRCode from 'qrcode';
import { QUESTIONS, STATIONS, COLORS, makeCodename, BOT_NAMES, botDossier, DEFAULT_OPTIONS, YESNO } from './game-data.js';
import { generateConversation, clueCardText, answerQuestion, llmStats } from './llm.js';
import { attachMarket } from './market.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const HOST_KEY = process.env.HOST_KEY || crypto.randomBytes(4).toString('hex');
const PUBLIC_URL = process.env.PUBLIC_URL || '';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const MAX_CONVOS = Number(process.env.MAX_CONVOS || 10);  // simultaneous agent conversations
// How often the same two elves may chat, and how hard elves look for company, both scale with
// the number of players: big games mix naturally, small games need help or the village goes quiet.
const PAIR_GAP_MS = 40000;                                    // same pair can't chat again for 40 s
const activeAgents = () => Object.values(sim).filter(s => game.players[s.pid]).length;
const maxMeetsPerPair = () => Math.max(2, Math.ceil(24 / Math.max(1, activeAgents())));   // 3 players → 8, 12 → 2
const seekChance = () => Math.min(0.9, Math.max(0.25, 1.2 - activeAgents() / 20));        // 3 → 0.9, 20+ → 0.25
const pairFree = (a, b, t) => { const f = game.friendships[pairKey(a, b)]; return !f || (f.meets < maxMeetsPerPair() && t - (f.lastAt || 0) > PAIR_GAP_MS); };
const LINE_MS = 3200;                                       // how long each speech bubble stays up
const W = 1600, H = 900;
const SCORE = { correct: 10, wrong: -3, early: 3, stealth: 1, thanks: 2 };   // thanks = per delivered thank-you note
const ASKS_PER_LEVEL = Number(process.env.ASKS_PER_LEVEL || 3); // questions a player may ask each agent, per clue level
const THANKS_MAX = Number(process.env.THANKS_MAX || 5);          // thank-you notes each player can send

const rid = (n = 8) => crypto.randomBytes(n).toString('hex');
const now = () => Date.now();
const rand = (a, b) => a + Math.random() * (b - a);
const shuffle = arr => { for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; };
const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);

// ======================================================================
// State (persisted)
// ======================================================================
// Every game lives in its own session folder:
//   data/current.json                       → which session is active
//   data/sessions/<id>/session.json         → name, start/end time, summary
//   data/sessions/<id>/state.json           → full game state (autosaved every 3 s)
//   data/sessions/<id>/conversations.jsonl  → append-only log of every agent chat, human chat & game event
//   data/sessions/<id>/transcript.md        → readable transcript (written when the session ends)
//   data/sessions/<id>/results.json         → final leaderboard & awards (written when the session ends)
function freshGame(session = null) {
  return {
    session,                 // { id, name, startedAt } or null when no session is running
    phase: session ? 'lobby' : 'closed', // closed | lobby | village | interrogation | finalcall | reveal | results
    clueLevel: 1,
    phaseEndsAt: null,
    round: null,             // { n, endsAt, rooms: { roomId: { members:[pid], messages:[] } } }
    roundsPlayed: 0,
    roster: [],              // optional pre-loaded attendee names
    players: {},             // pid -> player
    encounters: [],          // agent chats + interrogation transcripts
    friendships: {},         // pairKey(pidA,pidB) -> { score, meets }
    reveal: { order: [], index: -1, auto: false },
    options: structuredClone(DEFAULT_OPTIONS),   // dropdown lists (departments, VIP modules), editable by the host
    autopilot: null,         // { on, step, stepEndsAt, paused } when the host runs the timed show
    schedule: { resultsAt: null, endAt: null },   // host can schedule "show results" and "end game" for a clock time
    revealToResults: false,  // after the unmasking finishes, go straight to the leaderboard
    sleighs: 0,
    results: null,
  };
}

const SESS_ROOT = path.join(DATA_DIR, 'sessions');
const CURRENT_FILE = path.join(DATA_DIR, 'current.json');
const sessDir = id => path.join(SESS_ROOT, id);
const readJSON = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
function writeJSON(file, obj, pretty = false) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, pretty ? 2 : 0));
  fs.renameSync(tmp, file);
}

function loadSession(id) {
  const g = readJSON(path.join(sessDir(id), 'state.json'));
  if (!g?.session) return null;
  console.log(`[session] loaded "${g.session.name}" (${id}): ${Object.keys(g.players).length} players, phase=${g.phase}`);
  return { ...freshGame(g.session), ...g };
}

let game = (() => { const cur = readJSON(CURRENT_FILE); return (cur && loadSession(cur.sessionId)) || freshGame(); })();
let dirty = false;
function save() {
  if (!dirty) return;
  dirty = false;
  if (!game.session) return;
  writeJSON(path.join(sessDir(game.session.id), 'state.json'), game);
}
setInterval(save, 3000);

// ---------- conversation / event log (JSON lines, append-only) ----------
let logStream = null;
function openLog() {
  logStream?.end();
  logStream = null;
  if (!game.session) return;
  fs.mkdirSync(sessDir(game.session.id), { recursive: true });
  logStream = fs.createWriteStream(path.join(sessDir(game.session.id), 'conversations.jsonl'), { flags: 'a' });
}
function logEvent(type, data = {}) {
  logStream?.write(JSON.stringify({ t: new Date().toISOString(), type, ...data }) + '\n');
}
const who = p => p ? { codename: p.codename, name: p.realName } : null;
openLog();

// ---------- session list for the host panel ----------
let sessionsCache = [];
function refreshSessions() {
  try {
    sessionsCache = fs.readdirSync(SESS_ROOT).map(id => readJSON(path.join(sessDir(id), 'session.json'))).filter(Boolean)
      .sort((a, b) => b.startedAt - a.startedAt).slice(0, 30);
  } catch { sessionsCache = []; }
}
refreshSessions();

const players = () => Object.values(game.players);
const ready = () => players().filter(p => p.dossierDone);
const byAgent = agentId => players().find(p => p.agentId === agentId);
const byName = nameId => players().find(p => p.nameId === nameId);

// ======================================================================
// Name filter — real names never appear in agent chat or human chat
// ======================================================================
const COMMON_WORDS = new Set(['will', 'may', 'joy', 'hope', 'grace', 'rose', 'sunny', 'max', 'mark', 'bill', 'art',
  'ray', 'dawn', 'faith', 'june', 'april', 'august', 'sky', 'rich', 'pat', 'sue', 'jack', 'frank', 'chase', 'lily', 'rain']);
let nameReAny = null, nameReCap = null;
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function rebuildNameFilter() {
  const any = new Set(), cap = new Set();
  for (const p of players()) {
    for (let t of p.realName.split(/\s+/)) {
      t = t.replace(/[^\p{L}\p{N}]/gu, '');
      if (t.length < 3) continue;
      if (COMMON_WORDS.has(t.toLowerCase())) cap.add(t[0].toUpperCase() + t.slice(1).toLowerCase());
      else any.add(t.toLowerCase());
    }
  }
  const mk = (set, flags) => set.size ? new RegExp(`(?<![\\p{L}\\p{N}])(${[...set].map(esc).join('|')})(?![\\p{L}\\p{N}])`, flags) : null;
  nameReAny = mk(any, 'giu');
  nameReCap = mk(cap, 'gu');
}
function scrub(text) {
  let t = String(text);
  if (nameReAny) t = t.replace(nameReAny, m => '▒'.repeat(Math.min(m.length, 6)));
  if (nameReCap) t = t.replace(nameReCap, m => '▒'.repeat(Math.min(m.length, 6)));
  return t;
}
rebuildNameFilter();

// ======================================================================
// Players
// ======================================================================
function createPlayer(realName, bot = false) {
  const taken = new Set(players().map(p => p.codename));
  const pid = rid(6);
  const p = {
    pid, token: rid(16), nameId: rid(5), agentId: rid(5),
    realName, codename: makeCodename(taken),
    color: COLORS[Math.floor(Math.random() * COLORS.length)],
    dossier: {}, dossierDone: false, bot, joinedAt: now(),
    revealed: {}, met: {}, guesses: {}, whisper: '', roomId: null, cluesUsed: 0,
  };
  game.players[pid] = p;
  rebuildNameFilter();
  dirty = true;
  return p;
}

function removePlayer(pid) {
  const p = game.players[pid];
  if (!p) return;
  delete game.players[pid];
  delete sim[pid];
  for (const q of players()) { delete q.met[pid]; delete q.guesses[pid]; for (const g of Object.values(q.guesses)) if (g.suspectPid === pid) g.suspectPid = null; }
  rebuildNameFilter();
  dirty = true;
  touchAll();
}

function markMet(a, b, kind) {
  const pa = game.players[a], pb = game.players[b];
  if (!pa || !pb) return;
  pa.met[b] ??= { agent: 0, chat: 0 }; pa.met[b][kind]++;
  pb.met[a] ??= { agent: 0, chat: 0 }; pb.met[a][kind]++;
}

// ======================================================================
// Village simulation (not persisted — agents respawn on restart)
// ======================================================================
const sim = {};                 // pid -> { x, y, tx, ty, state, st, until, convo, cooldown }
const activeConvos = new Map(); // cid -> { a, b }

function ensureSim(p) {
  if (sim[p.pid] || !p.dossierDone) return;
  const edge = Math.random() < 0.5;
  // enter from the bottom or the sides, always on the snowy ground (never the sky)
  sim[p.pid] = { pid: p.pid, x: edge ? rand(60, W - 60) : (Math.random() < 0.5 ? 20 : W - 20), y: edge ? H - 20 : rand(400, H - 50),
    tx: 0, ty: 0, state: 'idle', st: -1, until: 0, convo: null, cooldown: 0 };
}

function sendToStation(s, t) {
  let st = -1;
  // seek company: head to the station of a free elf we can still chat with (strongest in small games)
  if (Math.random() < seekChance()) {
    const mates = Object.values(sim).filter(o => o !== s && game.players[o.pid] && o.st >= 0 && ['work', 'walk'].includes(o.state) && pairFree(s.pid, o.pid, t));
    if (mates.length) {
      mates.sort((a, b) => (game.friendships[pairKey(s.pid, a.pid)]?.meets || 0) - (game.friendships[pairKey(s.pid, b.pid)]?.meets || 0) || Math.random() - 0.5);
      st = mates[0].st;
      // the friend lingers at its station a little longer so we arrive before it leaves
      if (mates[0].state === 'work') mates[0].until = Math.max(mates[0].until, t + 14000);
    }
  }
  if (st < 0) do { st = Math.floor(Math.random() * STATIONS.length); } while (st === s.st && STATIONS.length > 1);
  const ang = rand(0, Math.PI * 2), r = rand(45, 115);
  s.st = st;
  s.tx = STATIONS[st].x + Math.cos(ang) * r * 1.3;
  s.ty = STATIONS[st].y + Math.sin(ang) * r * 0.7 + 20;
  s.state = 'walk';
  s.until = t;
}

const villageActive = () => ['village', 'interrogation', 'finalcall'].includes(game.phase);

// ---------- 💌 letter delivery: the sender's elf walks to the recipient's elf and hands over a letter ----------
// Deliberately silent on screen (no names), so only the recipient — who knows their own elf — can spot who it was.
function startCourier(fromPid, toPid) {
  const s = sim[fromPid], r = sim[toPid];
  if (!s || !r || !villageActive()) return;
  if (['wait', 'talk', 'courier', 'handoff'].includes(s.state)) { (s.courierQueue ??= []).push(toPid); return; }
  s.state = 'courier'; s.courierTo = toPid; s.until = now() + 45000; s.convo = null;
}
function courierStep(s, t) {
  const r = sim[s.courierTo];
  if (!r || !villageActive() || t > s.until) {           // recipient gone or taking too long: give up quietly
    if (r && r.heldBy === s.pid) { r.state = 'work'; r.until = t + 1000; r.heldBy = null; }
    s.state = 'work'; s.until = t + 1000; s.courierTo = null; return;
  }
  const side = s.x < r.x ? -52 : 52;
  s.tx = r.x + side; s.ty = r.y;
  const d = Math.hypot(s.tx - s.x, s.ty - s.y);
  const rBusy = ['wait', 'talk', 'handoff', 'courier'].includes(r.state) || (r.heldBy && r.heldBy !== s.pid);
  // getting close: ask the recipient to stand still (unless they're mid-conversation)
  if (d < 170 && !rBusy && r.state !== 'receive') { r.state = 'receive'; r.heldBy = s.pid; r.tx = r.x; r.ty = r.y; r.until = t + 20000; }
  if (d <= 3 && r.heldBy === s.pid) {
    s.state = 'handoff'; s.until = t + 4200;
    r.until = t + 4200;
    io.to('screen').emit('letter', { from: game.players[s.pid]?.agentId, to: game.players[r.pid]?.agentId });
  }
}
function finishHandoff(s, t) {
  const r = sim[s.courierTo];
  if (r && r.heldBy === s.pid) { r.state = 'work'; r.until = t + 2500; r.heldBy = null; r.cooldown = t + 3000; }
  s.state = 'work'; s.until = t + 1500; s.cooldown = t + 5000; s.courierTo = null;
  const next = s.courierQueue?.shift();
  if (next) setTimeout(() => startCourier(s.pid, next), 2500);
}

function simTick(dt) {
  const t = now();
  for (const s of Object.values(sim)) {
    if (s.state === 'courier') courierStep(s, t);
    // movement (walking, or B stepping next to A for a chat)
    const dx = s.tx - s.x, dy = s.ty - s.y, d = Math.hypot(dx, dy);
    const speed = s.state === 'courier' ? 125 : s.state === 'walk' ? 85 : 60;
    if (d > 2) { const step = Math.min(d, speed * dt); s.x += dx / d * step; s.y += dy / d * step; }
    if (s.state === 'handoff' && t > s.until) finishHandoff(s, t);

    if (s.state === 'idle') { if (villageActive()) sendToStation(s, t); }
    else if (s.state === 'walk' && d <= 2) { s.state = 'work'; s.until = t + rand(4000, 10000); }
    else if (s.state === 'work' && t > s.until && villageActive()) sendToStation(s, t);
    else if (s.state === 'talk' && t > s.until) {
      s.state = 'work'; s.until = t + 1500; s.convo = null; s.cooldown = t + 6000;
      const next = s.courierQueue?.shift(); if (next) setTimeout(() => startCourier(s.pid, next), 1500);
    }
    else if (s.state === 'receive' && t > s.until) { s.state = 'work'; s.heldBy = null; } // safety valve
    else if (s.state === 'wait' && t - s.until > 60000) { s.state = 'work'; s.convo = null; } // safety valve
  }
  if (villageActive()) tryMeetings(t);
}

function tryMeetings(t) {
  if (activeConvos.size >= MAX_CONVOS) return;
  STATIONS.forEach((station, idx) => {
    if (activeConvos.size >= MAX_CONVOS || Math.random() > (activeAgents() < 20 ? 0.6 : 0.12)) return;
    const cands = Object.values(sim).filter(s => s.state === 'work' && s.st === idx && t > s.cooldown && game.players[s.pid]);
    if (cands.length < 2) return;
    let best = null, bestScore = Infinity;
    for (let i = 0; i < cands.length; i++) for (let j = i + 1; j < cands.length; j++) {
      if (!pairFree(cands[i].pid, cands[j].pid, t)) continue;
      const meets = game.friendships[pairKey(cands[i].pid, cands[j].pid)]?.meets || 0;
      const score = meets + Math.random() * 0.5;
      if (score < bestScore) { bestScore = score; best = [cands[i], cands[j]]; }
    }
    if (best) startConvo(best[0], best[1], station);
  });
}

async function startConvo(sa, sb, station) {
  const cid = rid(4), t = now();
  for (const s of [sa, sb]) { s.state = 'wait'; s.convo = cid; s.until = t; }
  sb.tx = sa.x + (sb.x < sa.x ? -42 : 42); sb.ty = sa.y;
  activeConvos.set(cid, { a: sa.pid, b: sb.pid });
  const pa = game.players[sa.pid], pb = game.players[sb.pid];
  io.to('screen').emit('convoStart', { cid, a: pa.agentId, b: pb.agentId });

  let res;
  try { res = await generateConversation(pa, pb, station, game.clueLevel); }
  finally { activeConvos.delete(cid); }

  // players may have been removed or the game reset while we waited
  if (game.players[sa.pid] !== pa || game.players[sb.pid] !== pb || !villageActive()) {
    for (const s of [sa, sb]) if (s.convo === cid) { s.state = 'work'; s.convo = null; }
    return;
  }
  const lines = res.lines.map(l => ({ speaker: l.speaker, text: scrub(l.text) }));
  res.revealed_a.forEach(id => { pa.revealed[id] = true; });
  res.revealed_b.forEach(id => { pb.revealed[id] = true; });
  pa.whisper = ''; pb.whisper = '';
  markMet(pa.pid, pb.pid, 'agent');
  const fk = pairKey(pa.pid, pb.pid);
  game.friendships[fk] ??= { score: 0, meets: 0 };
  game.friendships[fk].score += res.compatibility;
  game.friendships[fk].meets++;
  game.friendships[fk].lastAt = now();
  game.encounters.push({ eid: rid(4), kind: 'agent', a: pa.pid, b: pb.pid, station: station.id, lines, compat: res.compatibility, at: now(), level: game.clueLevel });
  logEvent('agent_conversation', { station: station.name, clueLevel: game.clueLevel, source: res.source, compatibility: res.compatibility,
    a: who(pa), b: who(pb), revealed: { a: res.revealed_a, b: res.revealed_b },
    lines: lines.map(l => ({ agent: (l.speaker === 'A' ? pa : pb).codename, text: l.text })) });
  dirty = true;

  const end = now() + lines.length * LINE_MS + 800;
  for (const s of [sa, sb]) if (s.convo === cid) { s.state = 'talk'; s.until = end; }
  io.to('screen').emit('convo', { cid, a: pa.agentId, b: pb.agentId, compat: res.compatibility, lineMs: LINE_MS,
    lines: lines.map(l => ({ who: l.speaker === 'A' ? pa.agentId : pb.agentId, text: l.text })) });
  touch(pa.pid); touch(pb.pid); touchScreen();
}

let lastTick = now();
setInterval(() => { const t = now(); simTick((t - lastTick) / 1000); lastTick = t; }, 100);
setInterval(() => {
  const list = [];
  for (const s of Object.values(sim)) {
    const p = game.players[s.pid]; if (!p) continue;
    list.push([p.agentId, Math.round(s.x), Math.round(s.y), { walk: 0, work: 1, wait: 2, talk: 3, idle: 0, courier: 0, handoff: 3, receive: 3 }[s.state], s.st]);
  }
  io.to('screen').emit('tick', list);
}, 150);

// ======================================================================
// Interrogation rounds (anonymous human chat)
// ======================================================================
function startRound(minutes) {
  if (game.round) endRound();
  const eligible = shuffle(ready().filter(p => p.bot || online(p.pid)));
  if (eligible.length < 2) return 'Need at least 2 online players';
  const rooms = {};
  const pool = [...eligible];
  const groups = [];
  while (pool.length >= 2) {
    const a = pool.shift();
    let idx = pool.findIndex(b => !(a.met[b.pid]?.chat));
    if (idx < 0) idx = 0;
    groups.push([a, pool.splice(idx, 1)[0]]);
  }
  if (pool.length) groups[groups.length - 1].push(pool[0]); // odd player → trio
  const endsAt = now() + minutes * 60000;
  for (const g of groups) {
    const roomId = rid(4);
    rooms[roomId] = { members: g.map(p => p.pid), messages: [] };
    for (const p of g) { p.roomId = roomId; p.cluesUsed = 0; }
    for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) markMet(g[i].pid, g[j].pid, 'chat');
  }
  game.round = { n: game.roundsPlayed + 1, endsAt, rooms };
  game.phase = 'interrogation';
  logEvent('round_start', { round: game.round.n, minutes, rooms: Object.entries(rooms).map(([room, r]) => ({ room, members: r.members.map(pid => who(game.players[pid])) })) });
  dirty = true;
  scheduleBotChat();
  touchAll();
  return null;
}

function endRound() {
  if (!game.round) return;
  for (const room of Object.values(game.round.rooms)) {
    game.encounters.push({ eid: rid(4), kind: 'chat', members: room.members, messages: room.messages, at: now(), round: game.round.n });
    for (const pid of room.members) if (game.players[pid]) game.players[pid].roomId = null;
  }
  logEvent('round_end', { round: game.round.n });
  game.roundsPlayed++;
  game.round = null;
  if (game.phase === 'interrogation') game.phase = 'village';
  dirty = true;
  touchAll();
}

function roomOf(p) { return p.roomId && game.round?.rooms[p.roomId]; }

function postChat(p, text) {
  const room = roomOf(p);
  if (!room) return;
  room.messages.push({ from: p.pid, text: scrub(text), t: now() });
  logEvent('human_chat', { round: game.round.n, room: p.roomId, from: who(p), text, shown: scrub(text) });
  if (room.messages.length > 300) room.messages.shift();
  dirty = true;
  room.members.forEach(touch);
}

function scheduleBotChat() {
  if (!game.round) return;
  const n = game.round.n;
  for (const room of Object.values(game.round.rooms)) {
    for (const pid of room.members) {
      const p = game.players[pid];
      if (!p?.bot) continue;
      const facts = QUESTIONS.filter(q => q.level <= Math.max(2, game.clueLevel));
      for (let k = 0; k < 3; k++) {
        setTimeout(() => {
          if (game.round?.n !== n || !game.players[pid]) return;
          const q = facts[Math.floor(Math.random() * facts.length)];
          const lines = [`Hmm, I'll give you one: I ${q.clue(p.dossier[q.id])}.`, 'Who do YOU think I am? 😏', 'You first — what do you do on weekends?', 'I sit closer to you than you think…'];
          postChat(p, k === 0 ? lines[0] : lines[Math.floor(Math.random() * lines.length)]);
        }, rand(4000, 50000));
      }
    }
  }
}

// ======================================================================
// Guessing & scoring
// ======================================================================
function botGuesses() {
  for (const p of ready().filter(x => x.bot)) {
    const names = ready().filter(q => q.pid !== p.pid);
    for (const target of Object.keys(p.met)) {
      if (p.guesses[target] || Math.random() < 0.3 || !game.players[target]) continue;
      const suspect = Math.random() < 0.45 ? target : names[Math.floor(Math.random() * names.length)]?.pid;
      // like real players, bots lock some guesses (feeds the Rudolph award in rehearsals)
      const lock = Math.random() < 0.35;
      if (suspect) p.guesses[target] = { suspectPid: suspect, locked: lock, early: false, lockedAt: lock ? now() - Math.random() * 600000 : undefined };
    }
  }
}

function computeResults() {
  const rows = {};
  for (const p of ready()) rows[p.pid] = { pid: p.pid, score: 0, correct: 0, wrong: 0, stealth: 0, identifiedBy: 0, metBy: 0, thanks: 0 };
  for (const p of ready()) {
    for (const [target, g] of Object.entries(p.guesses)) {
      if (!g.suspectPid || !rows[target]) continue;
      if (g.suspectPid === target) {
        rows[p.pid].correct++; rows[p.pid].score += SCORE.correct + (g.early ? SCORE.early : 0);
        rows[target].identifiedBy++;
      } else { rows[p.pid].wrong++; rows[p.pid].score += SCORE.wrong; }
    }
    for (const target of Object.keys(p.met)) if (rows[target]) rows[target].metBy++;
  }
  for (const r of Object.values(rows)) { r.stealth = r.metBy - r.identifiedBy; r.score += r.stealth * SCORE.stealth; }
  // 💌 thankfulness bonus: points for every thank-you note that reached its person
  for (const e of game.encounters) if (e.kind === 'thanks' && e.delivered && rows[e.from] && game.players[e.to]) { rows[e.from].thanks++; rows[e.from].score += SCORE.thanks; }

  const named = r => { const p = game.players[r.pid]; return { ...r, realName: p.realName, codename: p.codename, color: p.color, agentId: p.agentId }; };
  const leaderboard = Object.values(rows).sort((a, b) => b.score - a.score || b.correct - a.correct).map(named);
  leaderboard.forEach((r, i) => { r.rank = i + 1; });

  // 🥇🥈🥉 the top 3 scores are the winners
  const medals = ['🥇', '🥈', '🥉'];
  const awards = leaderboard.slice(0, 3).filter(r => r.score > 0 || r.correct > 0)
    .map((r, i) => ({ emoji: medals[i], title: ['Santa’s #1 Elf', 'Santa’s #2 Elf', 'Santa’s #3 Elf'][i], who: [r.realName], text: `${r.score} points · ${r.correct} unmasked`, winner: i + 1 }));
  const det = [...leaderboard].sort((a, b) => b.correct - a.correct || b.score - a.score)[0];
  if (det?.correct) awards.push({ emoji: '🕵️', title: 'Sherlock Claus', who: [det.realName], text: `most agents unmasked: ${det.correct}` });
  let first = null;   // 🦌 Rudolph: first correct locked guess
  for (const p of ready()) for (const [target, g] of Object.entries(p.guesses))
    if (g.locked && g.suspectPid === target && g.lockedAt && (!first || g.lockedAt < first.at)) first = { at: g.lockedAt, name: p.realName };
  if (first) awards.push({ emoji: '🦌', title: 'Rudolph Award', who: [first.name], text: 'first to lock in a correct guess, leading the sleigh' });
  const disg = leaderboard.filter(r => r.metBy >= 3).sort((a, b) => a.identifiedBy / a.metBy - b.identifiedBy / b.metBy || b.metBy - a.metBy)[0];
  if (disg) awards.push({ emoji: '🥷', title: 'Master of Disguise', who: [disg.realName], text: `met ${disg.metBy} agents, only ${disg.identifiedBy} figured it out` });
  const naughty = [...leaderboard].sort((a, b) => b.wrong - a.wrong)[0];
  if (naughty?.wrong >= 3) awards.push({ emoji: '📜', title: 'Naughty List', who: [naughty.realName], text: `${naughty.wrong} wrong guesses. Santa is watching 👀` });
  const thanked = {};
  for (const e of game.encounters) if (e.kind === 'thanks' && game.players[e.to]) thanked[e.to] = (thanked[e.to] || 0) + 1;
  const most = Object.entries(thanked).sort((a, b) => b[1] - a[1])[0];
  if (most) awards.push({ emoji: '💌', title: 'Most Thanked', who: [game.players[most[0]].realName], text: `received ${most[1]} thank-you note${most[1] > 1 ? 's' : ''} from secret agents` });
  const bf = Object.entries(game.friendships).filter(([k]) => k.split('|').every(pid => game.players[pid])).sort((a, b) => b[1].score - a[1].score)[0];
  if (bf) awards.push({ emoji: '🤝', title: 'Best Friends Forever', who: bf[0].split('|').map(pid => game.players[pid].realName), text: 'their agents got along best in the village' });

  game.results = { leaderboard, awards, at: now() };
}

// ======================================================================
// Ask the agent: players question agents they have met
// ======================================================================
function asksLeft(p, targetPid) {
  const used = p.asks?.[targetPid]?.[game.clueLevel] || 0;
  return Math.max(0, ASKS_PER_LEVEL - used);
}

async function askAgent(p, target, question) {
  p.asks ??= {};
  p.asks[target.pid] ??= {};
  p.asks[target.pid][game.clueLevel] = (p.asks[target.pid][game.clueLevel] || 0) + 1;
  const e = { eid: rid(4), kind: 'ask', from: p.pid, to: target.pid, q: scrub(question), a: null, at: now(), level: game.clueLevel };
  game.encounters.push(e);
  dirty = true; touch(p.pid);
  const res = await answerQuestion(target, question, game.clueLevel);
  if (!game.encounters.includes(e)) return;            // session changed meanwhile
  e.a = scrub(res.text); e.answeredAt = now();
  logEvent('ask_agent', { from: who(p), agent: who(target), clueLevel: e.level, question, answer: res.text, source: res.source });
  dirty = true; touch(p.pid);
}

// ======================================================================
// 💌 Thank-you notes: thank a coworker by name; they get the note from your (anonymous) agent
// ======================================================================
function sendThanks(p, recipient, text) {
  const e = { eid: rid(4), kind: 'thanks', from: p.pid, to: recipient.pid, text: scrub(text), raw: text, at: now(), delivered: false };
  game.encounters.push(e);
  logEvent('thank_you_written', { from: who(p), to: who(recipient), text });
  dirty = true; touch(p.pid);
  if (villageActive()) deliverThanks(e);
}
function deliverThanks(e) {
  const from = game.players[e.from], to = game.players[e.to];
  if (!from || !to || e.delivered) return;
  e.delivered = true; e.deliveredAt = now();
  // only the recipient learns about the sender's agent: it becomes their suspect
  to.met[from.pid] ??= { agent: 0, chat: 0 };
  to.met[from.pid].thanks = (to.met[from.pid].thanks || 0) + 1;
  startCourier(from.pid, to.pid);
  logEvent('thank_you_delivered', { from: who(from), to: who(to) });
  dirty = true; touch(to.pid); touch(from.pid);
}
// notes written before the game are held, then delivered a few seconds apart once the village opens
setInterval(() => {
  if (!villageActive()) return;
  const queue = game.encounters.filter(e => e.kind === 'thanks' && !e.delivered);
  // big backlog (everyone wrote notes before the party) → deliver several per tick so it clears in ~1 minute
  for (const e of queue.slice(0, Math.max(1, Math.ceil(queue.length / 40)))) deliverThanks(e);
}, 1500);

// ======================================================================
// 🛷 Santa's sleigh flyby: everyone gets one golden clue about an agent they've met
// ======================================================================
function sleighFlyby() {
  let delivered = 0;
  for (const p of ready()) {
    const met = Object.keys(p.met).filter(pid => game.players[pid] && !(p.guesses[pid]?.locked));
    if (!met.length) continue;
    // prefer an agent they haven't guessed yet
    const pool = met.filter(pid => !p.guesses[pid]?.suspectPid);
    const target = game.players[(pool.length ? pool : met)[Math.floor(Math.random() * (pool.length ? pool : met).length)]];
    const clue = clueCardText(target, Math.min(3, game.clueLevel + 1));
    const text = scrub(`🛷 Santa dropped a GOLDEN CLUE about ${target.codename}: ${clue.text.replace(/^🕵️ Intel: /, '')}`);
    game.encounters.push({ eid: rid(4), kind: 'gift', to: p.pid, about: target.pid, text, at: now() });
    logEvent('golden_clue', { to: who(p), about: who(target), fact: clue.id, text: clue.text });
    delivered++;
    touch(p.pid);
  }
  game.sleighs++;
  io.to('screen').emit('sleigh', { delivered });
  dirty = true;
  return delivered;
}

// ======================================================================
// Auto-pilot: the whole show on timers (host can pause / skip)
// ======================================================================
const SHOW = [
  { id: 'village1', label: 'Village · clue level 1', min: 8, run: () => { if (game.round) endRound(); game.clueLevel = 1; game.phase = 'village'; game.phaseEndsAt = null; ready().forEach(ensureSim); } },
  { id: 'village2', label: 'Village · clue level 2 (work clues)', min: 8, run: () => { game.clueLevel = 2; } },
  { id: 'round', label: 'Live human chat round', min: 3, optional: true, run: s => { const e = startRound(s.min); if (e) logEvent('autopilot_skip', { step: 'round', reason: e }); } },
  { id: 'village3', label: 'Clue level 3 + 🛷 Santa’s sleigh', min: 6, run: () => { if (game.round) endRound(); game.clueLevel = 3; game.phase = 'village'; setTimeout(sleighFlyby, 20000); } },
  { id: 'finalcall', label: 'Final call', min: 2, run: s => { if (game.round) endRound(); game.phase = 'finalcall'; game.phaseEndsAt = now() + s.min * 60000; } },
  { id: 'reveal', label: 'The Unmasking → leaderboard (auto)', min: 0, run: () => { if (game.phase !== 'reveal') startReveal(); setRevealAuto(true); } },
];

function autopilotStart(opts = {}) {
  const steps = SHOW.filter(s => !(s.optional && opts.skipRound)).map(s => ({ id: s.id, label: s.label, min: Number(opts.minutes?.[s.id] ?? s.min) }));
  game.autopilot = { on: true, paused: false, steps, step: -1, stepEndsAt: 0 };
  autopilotNext();
}
function autopilotNext() {
  const ap = game.autopilot; if (!ap?.on) return;
  ap.step++;
  const s = ap.steps[ap.step];
  if (!s) { ap.on = false; return; }
  const before = { phase: game.phase, clueLevel: game.clueLevel };
  SHOW.find(x => x.id === s.id).run(s);
  ap.stepEndsAt = s.min ? now() + s.min * 60000 : 0;
  logEvent('autopilot_step', { step: s.id, minutes: s.min });
  if (before.phase !== game.phase) logEvent('phase', { from: before.phase, to: game.phase });
  if (before.clueLevel !== game.clueLevel) logEvent('clue_level', { level: game.clueLevel });
  dirty = true; touchAll();
}
function autopilotTick(t) {
  const ap = game.autopilot;
  if (!ap?.on || ap.paused || !ap.stepEndsAt) return;
  const s = ap.steps[ap.step];
  // the final-call step hands over to the reveal itself (phase timer), everything else advances on its own clock
  if (s?.id === 'finalcall') { if (game.phase === 'reveal') autopilotNext(); return; }
  if (t > ap.stepEndsAt) autopilotNext();
}

// ======================================================================
// 🏁 Finishing the game: results now / at a set time, end the game now / at a set time
// ======================================================================
function showResultsNow(skipUnmasking) {
  if (game.phase === 'results') return null;
  if (!ready().length) return 'Nobody has played yet';
  if (game.autopilot) game.autopilot.on = false;
  if (game.phase !== 'reveal') { startReveal(); logEvent('phase', { from: 'game', to: 'reveal' }); }
  if (skipUnmasking) {
    setRevealAuto(false);
    game.phase = 'results';
    logEvent('phase', { from: 'reveal', to: 'results' });
  } else {
    game.revealToResults = true;                 // unmask everyone automatically, then the leaderboard
    setRevealAuto(true);
  }
  dirty = true; touchAll();
  return null;
}
function scheduleTick(t) {
  const sc = game.schedule;
  if (!game.session || !sc) return;
  if (sc.resultsAt && t >= sc.resultsAt) {
    sc.resultsAt = null;
    logEvent('scheduled', { what: 'results' });
    showResultsNow(false);
  }
  if (sc.endAt && t >= sc.endAt) {
    sc.endAt = null;
    logEvent('scheduled', { what: 'end' });
    sessionCommand('session:end', {});
    io.to('host').emit('host:state', hostSnapshot());
  }
}

// ======================================================================
// Snapshots sent to clients
// ======================================================================
function agentCard(p) { return { agentId: p.agentId, codename: p.codename, color: p.color }; }

function meSnapshot(p) {
  const revealed = ['reveal', 'results'].includes(game.phase);
  const suspects = Object.entries(p.met).map(([opid, m]) => {
    const q = game.players[opid]; if (!q) return null;
    const g = p.guesses[opid];
    return { ...agentCard(q), meetings: m.agent + m.chat + (m.thanks || 0), thankedYou: !!m.thanks, asksLeft: asksLeft(p, opid), guess: g?.suspectPid ? game.players[g.suspectPid]?.nameId ?? null : null,
      locked: !!g?.locked, truth: revealed && game.phase === 'results' ? q.realName : undefined,
      correct: game.phase === 'results' && g?.suspectPid ? g.suspectPid === opid : undefined };
  }).filter(Boolean);

  const caseFiles = [];
  for (const e of game.encounters) {
    if (e.kind === 'agent' && (e.a === p.pid || e.b === p.pid)) {
      const mine = e.a === p.pid ? 'A' : 'B';
      const other = game.players[mine === 'A' ? e.b : e.a]; if (!other) continue;
      caseFiles.push({ eid: e.eid, kind: 'agent', at: e.at, partners: [agentCard(other)], station: e.station,
        lines: e.lines.map(l => ({ me: l.speaker === mine, text: l.text })) });
    } else if (e.kind === 'chat' && e.members.includes(p.pid)) {
      const partners = e.members.filter(x => x !== p.pid).map(x => game.players[x]).filter(Boolean);
      caseFiles.push({ eid: e.eid, kind: 'chat', at: e.at, partners: partners.map(agentCard),
        lines: e.messages.map(m => ({ me: m.from === p.pid, sys: !m.from, who: m.from && game.players[m.from]?.codename, text: m.text, t: m.t })) });
    } else if (e.kind === 'ask' && e.from === p.pid) {
      const other = game.players[e.to]; if (!other) continue;
      caseFiles.push({ eid: e.eid, kind: 'ask', at: e.at, partners: [agentCard(other)], level: e.level,
        lines: [{ me: true, text: e.q, t: e.at }, ...(e.a ? [{ me: false, who: other.codename, text: e.a, t: e.answeredAt }] : [])], pending: !e.a });
    } else if (e.kind === 'thanks' && e.to === p.pid && e.delivered) {
      const other = game.players[e.from]; if (!other) continue;
      caseFiles.push({ eid: e.eid, kind: 'thanks', at: e.deliveredAt, partners: [agentCard(other)], lines: [{ sys: true, thanks: true, text: e.text, t: e.deliveredAt }] });
    } else if (e.kind === 'gift' && e.to === p.pid) {
      const other = game.players[e.about]; if (!other) continue;
      caseFiles.push({ eid: e.eid, kind: 'gift', at: e.at, partners: [agentCard(other)], lines: [{ sys: true, gift: true, text: e.text, t: e.at }] });
    }
  }

  let round = null;
  const room = roomOf(p);
  if (room) {
    round = { n: game.round.n, endsAt: game.round.endsAt, cluesLeft: 2 - p.cluesUsed,
      partners: room.members.filter(x => x !== p.pid).map(x => game.players[x]).filter(Boolean).map(agentCard),
      messages: room.messages.map(m => ({ me: m.from === p.pid, sys: !m.from, who: m.from && game.players[m.from]?.codename, text: m.text, t: m.t })) };
  }

  let mine = null;
  if (game.phase === 'results' && game.results) mine = game.results.leaderboard.find(r => r.pid === p.pid) || null;

  return {
    realName: p.realName, codename: p.codename, color: p.color, agentId: p.agentId,
    dossierDone: p.dossierDone, dossier: p.dossier, whisper: p.whisper,
    questions: QUESTIONS.map(q => ({ id: q.id, q: q.q, ph: q.ph, level: q.level, type: q.type, own: !!q.own, required: !!q.required,
      options: q.type === 'yesno' ? YESNO : q.options ? game.options[q.options] : undefined })),
    asksPerLevel: ASKS_PER_LEVEL, sleighs: game.sleighs, resultsAt: game.schedule?.resultsAt || null,
    thanks: { max: THANKS_MAX, points: SCORE.thanks, sent: game.encounters.filter(e => e.kind === 'thanks' && e.from === p.pid)
      .map(e => ({ toName: game.players[e.to]?.realName || '(left the game)', text: e.text, delivered: e.delivered })) },
    phase: game.phase, clueLevel: game.clueLevel, phaseEndsAt: game.phaseEndsAt, now: now(),
    names: ready().filter(q => q.pid !== p.pid).map(q => ({ nameId: q.nameId, name: q.realName })).sort((a, b) => a.name.localeCompare(b.name)),
    suspects, caseFiles: caseFiles.slice(-80), round,
    results: mine && { ...mine, pid: undefined, total: game.results.leaderboard.length, awards: game.results.awards },
  };
}

function revealCard(i) {
  const pid = game.reveal.order[i]; const p = game.players[pid]; if (!p) return null;
  const r = game.results?.leaderboard.find(x => x.pid === pid);
  return { ...agentCard(p), realName: p.realName, identifiedBy: r?.identifiedBy ?? 0, metBy: r?.metBy ?? 0 };
}

function screenSnapshot() {
  const fr = Object.entries(game.friendships)
    .filter(([k, v]) => v.score >= 7 && k.split('|').every(pid => game.players[pid]))
    .sort((a, b) => b[1].score - a[1].score).slice(0, 40)
    .map(([k, v]) => [...k.split('|').map(pid => game.players[pid].agentId), v.score]);
  const out = {
    phase: game.phase, clueLevel: game.clueLevel, now: now(),
    phaseEndsAt: game.phaseEndsAt || (game.autopilot?.on && !game.autopilot.paused && game.phase === 'village' ? game.autopilot.stepEndsAt || null : null),
    round: game.round && { n: game.round.n, endsAt: game.round.endsAt, rooms: Object.keys(game.round.rooms).length },
    agents: ready().map(agentCard), joined: players().length, ready: ready().length,
    stations: STATIONS, friendships: fr, conversations: game.encounters.filter(e => e.kind === 'agent').length,
    publicUrl: PUBLIC_URL, session: game.session && { name: game.session.name }, resultsAt: game.schedule?.resultsAt || null,
  };
  if (game.phase === 'reveal') {
    out.reveal = { index: game.reveal.index, total: game.reveal.order.length, auto: game.reveal.auto,
      card: game.reveal.index >= 0 ? revealCard(game.reveal.index) : null };
  }
  if (game.phase === 'results' && game.results) {
    out.results = { leaderboard: game.results.leaderboard.slice(0, 12).map(r => ({ ...r, pid: undefined })), awards: game.results.awards };
  }
  if (!game.session && screenReplay) {
    out.phase = 'results';
    out.session = { name: screenReplay.name };
    out.joined = out.ready = screenReplay.results.leaderboard.length;
    out.agents = screenReplay.results.leaderboard.map(r => ({ agentId: r.agentId, codename: r.codename, color: r.color }));
    out.conversations = screenReplay.meta?.agentConversations || 0;
    out.results = { leaderboard: screenReplay.results.leaderboard.slice(0, 12).map(r => ({ ...r, pid: undefined })), awards: screenReplay.results.awards || [] };
  }
  return out;
}
let screenReplay = null;
let hostReply = null;      // set while a host command runs, so session commands can answer that host   // { id, name, results } — a past session's results shown on the big screen

function hostSnapshot() {
  return {
    session: game.session, sessions: sessionsCache, dataDir: DATA_DIR, replaying: screenReplay?.id || null,
    options: game.options, sleighs: game.sleighs,
    schedule: game.schedule,
    autopilot: game.autopilot && { on: game.autopilot.on, paused: game.autopilot.paused, step: game.autopilot.step,
      stepEndsAt: game.autopilot.paused ? now() + (game.autopilot.left || 0) : game.autopilot.stepEndsAt,
      steps: game.autopilot.steps.map(s => ({ label: s.label, min: s.min })) },
    asks: game.encounters.filter(e => e.kind === 'ask').length,
    phase: game.phase, clueLevel: game.clueLevel, phaseEndsAt: game.phaseEndsAt, now: now(),
    round: game.round && { n: game.round.n, endsAt: game.round.endsAt, rooms: Object.keys(game.round.rooms).length },
    roundsPlayed: game.roundsPlayed, roster: game.roster,
    players: players().map(p => ({ nameId: p.nameId, name: p.realName, ready: p.dossierDone, bot: p.bot, online: p.bot || online(p.pid),
      met: Object.keys(p.met).length, guesses: Object.values(p.guesses).filter(g => g.suspectPid).length }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    llm: llmStats, activeConvos: activeConvos.size,
    encounters: game.encounters.length,
    reveal: { index: game.reveal.index, total: game.reveal.order.length, auto: game.reveal.auto },
  };
}

// debounced pushes
const dirtyMe = new Set();
let screenDirty = false, flushScheduled = false;
function scheduleFlush() {
  if (flushScheduled) return;
  flushScheduled = true;
  setTimeout(() => {
    flushScheduled = false;
    for (const pid of dirtyMe) { const p = game.players[pid]; if (p && online(pid)) io.to(`p:${pid}`).emit('me', meSnapshot(p)); }
    dirtyMe.clear();
    if (screenDirty) { screenDirty = false; io.to('screen').emit('state', screenSnapshot()); }
  }, 60);
}
function touch(pid) { dirtyMe.add(pid); scheduleFlush(); }
function touchScreen() { screenDirty = true; scheduleFlush(); }
function touchAll() { players().forEach(p => dirtyMe.add(p.pid)); screenDirty = true; scheduleFlush(); }

// ======================================================================
// Phase timers & reveal autoplay
// ======================================================================
setInterval(() => {
  const t = now();
  if (game.round && t > game.round.endsAt) endRound();
  if (game.phase === 'finalcall' && game.phaseEndsAt && t > game.phaseEndsAt) { startReveal(); logEvent('phase', { from: 'finalcall', to: 'reveal' }); }
  autopilotTick(t);
  scheduleTick(t);
}, 500);

let revealTimer = null;
function startReveal() {
  if (game.round) endRound();
  botGuesses();
  computeResults();
  game.phase = 'reveal';
  game.phaseEndsAt = null;
  game.reveal = { order: shuffle(ready().map(p => p.pid)), index: -1, auto: false };
  dirty = true;
  touchAll();
}
function setRevealAuto(on) {
  game.reveal.auto = on;
  clearInterval(revealTimer);
  if (on) revealTimer = setInterval(() => {
    if (game.phase !== 'reveal' || game.reveal.index >= game.reveal.order.length - 1) {
      clearInterval(revealTimer); game.reveal.auto = false; touchScreen();
      // auto-pilot: after the last unmasking, roll straight into the leaderboard
      if (game.phase === 'reveal' && (game.autopilot?.on || game.revealToResults)) setTimeout(() => {
        if (game.phase !== 'reveal') return;
        game.phase = 'results'; if (game.autopilot) game.autopilot.on = false; game.revealToResults = false;
        logEvent('phase', { from: 'reveal', to: 'results' }); dirty = true; touchAll();
      }, 4000);
      return;
    }
    game.reveal.index++; dirty = true; touchScreen();
  }, Number(process.env.REVEAL_MS || 4500));
  touchScreen();
}

// ======================================================================
// Sessions (started and ended by the host)
// ======================================================================
const slug = s => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'party';
function stamp(t = new Date()) { const z = n => String(n).padStart(2, '0'); return `${t.getFullYear()}-${z(t.getMonth() + 1)}-${z(t.getDate())}_${z(t.getHours())}${z(t.getMinutes())}`; }

function sessionMeta(extra = {}) {
  const lb = game.results?.leaderboard;
  return { ...game.session, players: players().filter(p => !p.bot).length, bots: players().filter(p => p.bot).length,
    agentConversations: game.encounters.filter(e => e.kind === 'agent').length,
    interrogationChats: game.encounters.filter(e => e.kind === 'chat').length, rounds: game.roundsPlayed,
    phase: game.phase, winner: lb?.[0]?.realName || null, ...extra };
}

function switchGame(next) {
  setRevealAuto(false);
  for (const k of Object.keys(sim)) delete sim[k];
  activeConvos.clear();
  game = next;
  rebuildNameFilter();
  openLog();
  ready().forEach(ensureSim);
  dirty = true;
  io.emit('reset');          // phones, screen and host reload into the new state
}

function writeTranscript() {
  const dir = sessDir(game.session.id);
  const name = pid => { const p = game.players[pid]; return p ? `${p.codename} (${p.realName})` : 'someone who left'; };
  const out = [`# ${game.session.name}`, '', `Started ${new Date(game.session.startedAt).toLocaleString()} · ${players().length} players`, ''];
  for (const e of game.encounters) {
    const time = new Date(e.at).toLocaleTimeString();
    if (e.kind === 'agent') {
      const st = STATIONS.find(s => s.id === e.station)?.name || 'village';
      out.push(`## 🧝 ${time} · ${st} · clue level ${e.level ?? '?'} · ${name(e.a)} ↔ ${name(e.b)} · compatibility ${e.compat}/10`);
      for (const l of e.lines) out.push(`- **${game.players[l.speaker === 'A' ? e.a : e.b]?.codename || '?'}:** ${l.text}`);
    } else if (e.kind === 'chat') {
      out.push(`## 🔒 ${time} · Interrogation round ${e.round} · ${(e.members || []).map(name).join(' ↔ ')}`);
      for (const m of e.messages || []) out.push(m.from ? `- **${game.players[m.from]?.codename || '?'}:** ${m.text}` : `- _${m.text}_`);
    } else if (e.kind === 'ask') {
      out.push(`## ❓ ${time} · clue level ${e.level} · ${name(e.from)} questioned ${name(e.to)}`);
      out.push(`- **Q:** ${e.q}`, `- **A:** ${e.a ?? '(no answer)'}`);
    } else if (e.kind === 'thanks') {
      out.push(`## 💌 ${time} · ${name(e.from)} thanked ${name(e.to)}${e.delivered ? '' : ' (not delivered)'}`, `- ${e.text}`);
    } else if (e.kind === 'gift') {
      out.push(`## 🛷 ${time} · golden clue for ${name(e.to)} about ${name(e.about)}`, `- ${e.text}`);
    }
    out.push('');
  }
  if (game.results) {
    out.push('# 🏆 Results', '');
    for (const r of game.results.leaderboard) out.push(`${r.rank}. ${r.realName} (${r.codename}): ${r.score} pts · ${r.correct} correct · ${r.wrong} wrong · unmasked by ${r.identifiedBy}/${r.metBy} · ${r.thanks || 0} thank-you notes`);
    out.push('');
    for (const a of game.results.awards) out.push(`- ${a.emoji} **${a.title}:** ${a.who.join(' & ')} (${a.text})`);
  }
  fs.writeFileSync(path.join(dir, 'transcript.md'), out.join('\n'));
}

function sessionCommand(cmd, args) {
  if (cmd === 'session:start') {
    if (game.session) return 'End the current session first';
    const name = clean(args.name, 60) || 'Christmas Party';
    const startedAt = now();
    let id = `${stamp()}_${slug(name)}`;
    if (fs.existsSync(sessDir(id))) id += '-' + rid(2);
    screenReplay = null;
    const next = freshGame({ id, name, startedAt });
    if (Array.isArray(args.roster)) next.roster = args.roster;
    switchGame(next);
    writeJSON(path.join(sessDir(id), 'session.json'), sessionMeta(), true);
    writeJSON(CURRENT_FILE, { sessionId: id });
    save();
    logEvent('session_start', { id, name });
    refreshSessions();
    console.log(`[session] started "${name}" → ${sessDir(id)}`);
    return null;
  }
  if (cmd === 'session:end') {
    if (!game.session) return 'No session is running';
    if (game.round) endRound();
    if (!game.results && ready().length) computeResults();
    const id = game.session.id;
    writeJSON(path.join(sessDir(id), 'results.json'), game.results, true);
    writeTranscript();
    logEvent('session_end', { id, winner: game.results?.leaderboard?.[0]?.realName || null });
    game.session.endedAt = now();
    writeJSON(path.join(sessDir(id), 'session.json'), sessionMeta(), true);
    dirty = true; save();
    try { fs.unlinkSync(CURRENT_FILE); } catch {}
    console.log(`[session] ended "${game.session.name}" → ${sessDir(id)}`);
    switchGame(freshGame());
    refreshSessions();
    return null;
  }
  if (cmd === 'session:resume') {
    if (game.session) return 'End the current session first';
    const id = String(args.id || '');
    if (!/^[\w.-]+$/.test(id)) return 'Unknown session';
    const g = loadSession(id);
    if (!g) return 'Could not load that session';
    if (g.session.endedAt) return 'That session has already ended';
    switchGame(g);
    writeJSON(CURRENT_FILE, { sessionId: id });
    logEvent('session_resume', { id });
    refreshSessions();
    return null;
  }
  if (cmd === 'session:results') {                         // read a finished session's saved results
    const id = String(args.id || '');
    if (!/^[\w.-]+$/.test(id)) return 'Unknown session';
    const meta = readJSON(path.join(sessDir(id), 'session.json'));
    const results = readJSON(path.join(sessDir(id), 'results.json'));
    if (!meta) return 'Unknown session';
    if (!results) return 'That session has no saved results (it ended before anyone played)';
    let transcript = '';
    try { transcript = fs.readFileSync(path.join(sessDir(id), 'transcript.md'), 'utf8'); } catch {}
    hostReply?.('host:results', { meta, results: { ...results, leaderboard: results.leaderboard.map(r => ({ ...r, pid: undefined })) }, transcript, folder: sessDir(id) });
    return null;
  }
  if (cmd === 'session:screen') {                          // replay (or stop replaying) past results on the projector
    if (args.id === null) { screenReplay = null; touchScreen(); return null; }
    if (game.session) return 'End the current game first: the big screen is showing it';
    const id = String(args.id || '');
    if (!/^[\w.-]+$/.test(id)) return 'Unknown session';
    const meta = readJSON(path.join(sessDir(id), 'session.json')), results = readJSON(path.join(sessDir(id), 'results.json'));
    if (!meta || !results) return 'No saved results for that session';
    screenReplay = { id, name: meta.name, results, meta };
    touchScreen();
    return null;
  }
  return 'Unknown session command';
}

// ======================================================================
// HTTP + sockets
// ======================================================================
const app = express();
app.disable('x-powered-by');
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'play.html')));
app.get('/screen', (req, res) => res.sendFile(path.join(__dirname, 'public', 'screen.html')));
app.get('/host', (req, res) => res.sendFile(path.join(__dirname, 'public', 'host.html')));
// 📈 Day 2 game: Market Mayhem
app.get('/market', (req, res) => res.sendFile(path.join(__dirname, 'public', 'market', 'play.html')));
app.get('/market/screen', (req, res) => res.sendFile(path.join(__dirname, 'public', 'market', 'screen.html')));
app.get('/market/host', (req, res) => res.sendFile(path.join(__dirname, 'public', 'market', 'host.html')));
app.get('/healthz', (req, res) => res.json({ ok: true, players: players().length, phase: game.phase }));
app.get('/qr.svg', async (req, res) => {
  const u = String(req.query.u || '').slice(0, 300);
  if (!/^https?:\/\//.test(u)) return res.status(400).end();
  res.type('image/svg+xml').send(await QRCode.toString(u, { type: 'svg', margin: 1, color: { dark: '#0b1d33', light: '#ffffff' } }));
});
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '5m' }));

const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 64 * 1024, pingInterval: 20000 });
const market = attachMarket({ io, hostKey: HOST_KEY, dataDir: DATA_DIR, publicUrl: PUBLIC_URL });

const onlineCount = {};
const online = pid => (onlineCount[pid] || 0) > 0;

io.on('connection', socket => {
  let me = null;      // player pid
  let isHost = false;
  let lastMsg = 0;
  const attach = p => {
    me = p.pid;
    socket.join(`p:${p.pid}`);
    onlineCount[p.pid] = (onlineCount[p.pid] || 0) + 1;
    socket.emit('me', meSnapshot(p));
  };
  const P = () => me && game.players[me];
  const rateOk = (ms = 700) => { const t = now(); if (t - lastMsg < ms) return false; lastMsg = t; return true; };
  const err = msg => socket.emit('toast', { error: true, text: msg });

  // ---------- phones ----------
  socket.on('hello', ({ token } = {}) => {
    const p = token && players().find(x => x.token === token);
    if (p) return attach(p);
    const claimed = new Set(players().map(x => x.realName.toLowerCase()));
    socket.emit('needJoin', { roster: game.roster.filter(n => !claimed.has(n.toLowerCase())), session: game.session?.name || null,
      open: !!game.session && !['reveal', 'results'].includes(game.phase), reason: !game.session ? 'nosession' : 'over' });
  });

  socket.on('join', ({ name } = {}) => {
    if (me) return;
    if (!game.session) return err('No game is running yet. Wait for the host to start the session 🎅');
    if (['reveal', 'results'].includes(game.phase)) return err('The game is already over 🎅');
    name = clean(name, 40).replace(/\s+/g, ' ');
    if (name.length < 2) return err('Please enter your name');
    if (game.roster.length && !game.roster.some(n => n.toLowerCase() === name.toLowerCase())) return err('Pick your name from the list');
    if (players().some(p => p.realName.toLowerCase() === name.toLowerCase())) return err('That name has already joined. Ask the host if this is a mistake.');
    const p = createPlayer(name);
    logEvent('player_join', { player: who(p) });
    socket.emit('joined', { token: p.token });
    attach(p);
    touchScreen();
  });

  socket.on('dossier', ({ answers } = {}) => {
    const p = P(); if (!p) return;
    if (p.dossierDone && game.phase !== 'lobby') return err('Your dossier is sealed once the game starts');
    const d = {};
    for (const q of QUESTIONS) {
      const raw = answers?.[q.id];
      if (q.type === 'choice') { const v = clean(raw, 60); if (game.options[q.options].includes(v)) d[q.id] = v; }
      else if (q.type === 'yesno') { const v = clean(raw, 5); if (YESNO.includes(v)) d[q.id] = v; }
      else if (q.type === 'multi') {
        let v = (Array.isArray(raw) ? raw : String(raw ?? '').split(',')).map(x => clean(x, 60)).filter(x => game.options[q.options].includes(x));
        v = [...new Set(v)]; if (v.length > 1) v = v.filter(x => x !== 'None');
        if (v.length) d[q.id] = v.join(', ');
      } else { const v = clean(raw, 140); if (v) d[q.id] = v; }
    }
    const missing = QUESTIONS.filter(q => !d[q.id]);
    const mustAnswer = missing.filter(q => q.type !== 'text' || q.own || q.required);
    if (mustAnswer.length) return err(`Please answer: ${mustAnswer.map(q => q.q.replace(/^\W+\s*/, '')).join(' · ')}`);
    if (missing.length > 2) return err('You can skip at most 2 questions');
    p.dossier = d; p.dossierDone = true; p.revealed = {};
    logEvent('dossier_sealed', { player: who(p), answers: Object.keys(d).length });
    ensureSim(p);
    dirty = true;
    touchAll();   // everyone's name list (guesses, thank-you notes) now includes this player
  });

  socket.on('whisper', ({ text } = {}) => {
    const p = P(); if (!p || !rateOk(1500)) return;
    p.whisper = clean(text, 80); dirty = true; touch(p.pid);
  });

  socket.on('guess', ({ agentId, nameId } = {}) => {
    const p = P(); if (!p || !['village', 'interrogation', 'finalcall'].includes(game.phase)) return;
    const target = byAgent(agentId); if (!target || !p.met[target.pid]) return;
    const g = p.guesses[target.pid];
    if (g?.locked) return err('That guess is locked');
    if (!nameId) { delete p.guesses[target.pid]; }
    else {
      const suspect = byName(nameId); if (!suspect || suspect.pid === p.pid) return;
      // one name per codename: un-assign it elsewhere (unless locked there)
      for (const [t2, g2] of Object.entries(p.guesses)) if (g2.suspectPid === suspect.pid && t2 !== target.pid) {
        if (g2.locked) return err('You already locked that name on another agent');
        delete p.guesses[t2];
      }
      p.guesses[target.pid] = { suspectPid: suspect.pid, locked: false, early: false };
    }
    dirty = true; touch(p.pid);
  });

  socket.on('lock', ({ agentId } = {}) => {
    const p = P(); if (!p) return;
    const target = byAgent(agentId); const g = target && p.guesses[target.pid];
    if (!g?.suspectPid || g.locked) return;
    g.locked = true; g.early = game.phase !== 'finalcall'; g.lockedAt = now();
    logEvent('guess_locked', { by: who(p), agent: target.codename, guessed: game.players[g.suspectPid]?.realName, correct: g.suspectPid === target.pid });
    dirty = true; touch(p.pid);
  });

  socket.on('chat', ({ text } = {}) => {
    const p = P(); if (!p || !roomOf(p) || !rateOk(600)) return;
    text = clean(text, 300); if (text) postChat(p, text);
  });

  socket.on('thank', ({ nameId, text } = {}) => {
    const p = P(); if (!p || !rateOk(1500)) return;
    if (['reveal', 'results'].includes(game.phase)) return err('Thank-you notes are closed now');
    const to = byName(nameId);
    if (!to || to.pid === p.pid) return err('Pick someone to thank');
    text = clean(text, 200); if (text.length < 5) return err('Write a few words of thanks');
    const sent = game.encounters.filter(e => e.kind === 'thanks' && e.from === p.pid);
    if (sent.length >= THANKS_MAX) return err(`You've sent all ${THANKS_MAX} thank-you notes`);
    if (sent.some(e => e.to === to.pid)) return err(`You already thanked ${to.realName}`);
    sendThanks(p, to, text);
    socket.emit('toast', { text: villageActive() ? `💌 Sent! ${to.realName} will get it from your agent` : `💌 Saved! It will be delivered when the village opens` });
  });

  socket.on('ask', ({ agentId, text } = {}) => {
    const p = P(); if (!p || !rateOk(1500)) return;
    if (!['village', 'interrogation', 'finalcall'].includes(game.phase)) return err('Questions open when the village opens');
    const target = byAgent(agentId);
    if (!target || target.pid === p.pid || !p.met[target.pid]) return err('You can only question agents you have met');
    text = clean(text, 200); if (text.length < 3) return err('Type a question first');
    if (asksLeft(p, target.pid) <= 0) return err(`No questions left for ${target.codename} at this clue level. More unlock at the next level!`);
    if (game.encounters.some(e => e.kind === 'ask' && e.from === p.pid && !e.a)) return err('Wait for the answer first ⏳');
    askAgent(p, target, text);
  });

  socket.on('clueCard', ({ agentId } = {}) => {
    const p = P(); const room = p && roomOf(p); if (!room) return;
    if (p.cluesUsed >= 2) return err('No clue cards left this round');
    const target = byAgent(agentId);
    if (!target || !room.members.includes(target.pid) || target.pid === p.pid) return;
    p.cluesUsed++;
    const clue = clueCardText(target, Math.max(game.clueLevel, 2));
    room.messages.push({ from: null, text: scrub(`${p.codename} used a clue card on ${target.codename}: ${clue.text}`), t: now() });
    logEvent('clue_card', { round: game.round.n, room: p.roomId, by: who(p), on: who(target), fact: clue.id, text: clue.text });
    dirty = true; room.members.forEach(touch);
  });

  // ---------- big screen ----------
  socket.on('screen:hello', () => { socket.join('screen'); socket.emit('state', screenSnapshot()); });

  // ---------- host ----------
  socket.on('host:auth', ({ key } = {}) => {
    if (key !== HOST_KEY) return err('Wrong host key');
    isHost = true; socket.join('host'); socket.emit('host:ok'); socket.emit('host:state', hostSnapshot());
  });

  socket.on('host:cmd', ({ cmd, args = {} } = {}) => {
    if (!isHost) return err('Not authorised');
    const fail = m => err(m);
    if (cmd?.startsWith('session:')) {
      hostReply = (ev, data) => socket.emit(ev, data);
      const e = sessionCommand(cmd, args);
      hostReply = null;
      if (e) return fail(e);
      io.to('host').emit('host:state', hostSnapshot());
      return;
    }
    if (!game.session) return fail('Start a session first');
    const before = { phase: game.phase, clueLevel: game.clueLevel };
    switch (cmd) {
      case 'village':
        if (game.round) endRound();
        game.phase = 'village'; game.phaseEndsAt = null;
        ready().forEach(ensureSim);
        break;
      case 'clue': game.clueLevel = Math.max(1, Math.min(3, Number(args.level) || 1)); break;
      case 'round:start': { const e = startRound(Math.max(1, Math.min(10, Number(args.minutes) || 3))); if (e) return fail(e); break; }
      case 'round:end': endRound(); break;
      case 'finalcall':
        if (game.round) endRound();
        game.phase = 'finalcall'; game.phaseEndsAt = now() + Math.max(0.5, Number(args.minutes) || 2) * 60000;
        break;
      case 'reveal': startReveal(); break;
      case 'reveal:next':
        if (game.phase === 'reveal' && game.reveal.index < game.reveal.order.length - 1) game.reveal.index++;
        break;
      case 'reveal:auto': setRevealAuto(!game.reveal.auto); break;
      case 'results':
        if (!game.results) computeResults();
        setRevealAuto(false);
        game.phase = 'results';
        break;
      case 'results:now': { const e = showResultsNow(!!args.skipUnmasking); if (e) return fail(e); break; }
      case 'schedule': {
        const ok = v => v === null || (Number.isFinite(v) && v > now() && v < now() + 24 * 3600e3);
        const r = args.resultsAt === undefined ? game.schedule.resultsAt : args.resultsAt, e = args.endAt === undefined ? game.schedule.endAt : args.endAt;
        if (!ok(r) || !ok(e)) return fail('Pick a time later today');
        if (r && e && e <= r) return fail('End time must be after the results time');
        game.schedule = { resultsAt: r, endAt: e };
        touchAll();
        logEvent('schedule_set', { resultsAt: r && new Date(r).toISOString(), endAt: e && new Date(e).toISOString() });
        break;
      }
      case 'bots:add': {
        const n = Math.max(1, Math.min(60, Number(args.n) || 10));
        const used = new Set(players().map(p => p.realName));
        let added = 0;
        for (const base of shuffle([...BOT_NAMES])) {
          if (added >= n) break;
          const name = `${base} (bot)`; if (used.has(name)) continue;
          const p = createPlayer(name, true); p.dossier = botDossier(game.options); p.dossierDone = true; ensureSim(p); added++;
          const others = ready().filter(q => q.pid !== p.pid);
          if (others.length && Math.random() < 0.35) sendThanks(p, others[Math.floor(Math.random() * others.length)],
            ['Thanks for helping me with the payroll release!', 'Thank you for covering my on-call shift', 'Thanks for always answering my silly questions', 'Thanks for the coffee runs ☕'][Math.floor(Math.random() * 4)]);
        }
        break;
      }
      case 'bots:remove': players().filter(p => p.bot).forEach(p => removePlayer(p.pid)); break;
      case 'kick': { const p = byName(args.nameId); if (p) removePlayer(p.pid); break; }
      case 'roster':
        game.roster = [...new Set(String(args.text || '').split('\n').map(s => clean(s, 40)).filter(s => s.length >= 2))];
        break;
      case 'options': {
        const list = t => [...new Set(String(t || '').split('\n').map(s => clean(s, 60)).filter(Boolean))].slice(0, 40);
        const deps = list(args.departments), mods = list(args.modules);
        if (deps.length < 2 || mods.length < 2) return fail('Give at least 2 departments and 2 modules');
        game.options = { departments: deps, modules: mods };
        break;
      }
      case 'sleigh': {
        if (!['village', 'interrogation', 'finalcall'].includes(game.phase)) return fail('Open the village first');
        sleighFlyby();
        break;
      }
      case 'autopilot:start':
        if (['reveal', 'results'].includes(game.phase)) return fail('The game is already at the reveal');
        autopilotStart({ skipRound: !!args.skipRound, minutes: args.minutes });
        break;
      case 'autopilot:pause':
        if (!game.autopilot?.on) return fail('Auto-pilot is not running');
        game.autopilot.paused = !game.autopilot.paused;
        if (game.autopilot.paused) game.autopilot.left = Math.max(0, game.autopilot.stepEndsAt - now());
        else if (game.autopilot.stepEndsAt) game.autopilot.stepEndsAt = now() + (game.autopilot.left || 0);
        break;
      case 'autopilot:skip': if (game.autopilot?.on) autopilotNext(); break;
      case 'autopilot:stop': if (game.autopilot) game.autopilot.on = false; break;
      default: return fail('Unknown command');
    }
    if (!['roster', 'kick', 'reveal:next'].includes(cmd)) logEvent('host', { cmd, args: cmd === 'bots:add' ? { n: args.n } : args.minutes ? { minutes: args.minutes } : args.level ? { level: args.level } : undefined });
    if (before.phase !== game.phase) logEvent('phase', { from: before.phase, to: game.phase });
    if (before.clueLevel !== game.clueLevel) logEvent('clue_level', { level: game.clueLevel });
    dirty = true;
    touchAll();
    io.to('host').emit('host:state', hostSnapshot());
  });

  socket.on('disconnect', () => { if (me) onlineCount[me] = Math.max(0, (onlineCount[me] || 1) - 1); });
});

setInterval(() => io.to('host').emit('host:state', hostSnapshot()), 1500);

// restore agents for a restarted server
ready().forEach(ensureSim);

server.listen(PORT, () => {
  console.log(`\n🎄 Secret Santa Thanks running on http://localhost:${PORT}`);
  console.log(`   Phones:      ${PUBLIC_URL || `http://localhost:${PORT}`}/`);
  console.log(`   Big screen:  /screen      Host panel: /host`);
  console.log(`   Day 2 📈:    /market (phones)   /market/screen   /market/host`);
  console.log(`   HOST_KEY:    ${process.env.HOST_KEY ? '(from env)' : HOST_KEY}`);
  console.log(`   Session:     ${game.session ? `"${game.session.name}" (${sessDir(game.session.id)})` : 'none. Start one from /host'}`);
  console.log(`   LLM:         ${llmStats.enabled ? `Gemini ${llmStats.model}` : 'OFFLINE templates (set GEMINI_API_KEY)'}\n`);
});

process.on('uncaughtException', err => { console.error('[error] uncaught:', err); logEvent('server_error', { message: String(err?.stack || err).slice(0, 500) }); });
process.on('unhandledRejection', err => { console.error('[error] unhandled rejection:', err); });

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { dirty = true; save(); logStream?.end(); process.exit(0); });
