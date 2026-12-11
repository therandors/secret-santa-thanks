// Secret Santa Thanks — game server.
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import QRCode from 'qrcode';
import { STATIONS, COLORS, makeCodename, BOT_NAMES, botDossier, DEFAULT_OPTIONS, YESNO, buildQuestionSet, hydrateQuestions } from './game-data.js';
import { generateConversation, clueCardText, answerQuestion, llmStats, pickQuestions, setQuestions } from './llm.js';
import { initTTS, speak, audioPath, ttsStats, myVoices, searchLibrary, chooseVoice, designVoice, saveDesign, SANTA } from './tts.js';
import { createAnnouncer } from './announcer.js';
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
const SUGGEST_MAX = Number(process.env.SUGGEST_MAX || 3);        // questions each player may suggest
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
const ROSTER_FILE = path.join(DATA_DIR, 'roster.json');
function freshGame(session = null) {
  return {
    session,                 // { id, name, startedAt } or null when no session is running
    phase: session ? 'lobby' : 'closed', // closed | lobby | village | interrogation | finalcall | reveal | results
    clueLevel: 1,
    phaseEndsAt: null,
    round: null,             // { n, endsAt, rooms: { roomId: { members:[pid], messages:[] } } }
    roundsPlayed: 0,
    roster: readJSON(ROSTER_FILE) || [],   // everyone in the company; remembered between sessions
    players: {},             // pid -> player
    encounters: [],          // agent chats + interrogation transcripts
    friendships: {},         // pairKey(pidA,pidB) -> { score, meets }
    reveal: { order: [], index: -1, auto: false },
    options: structuredClone(DEFAULT_OPTIONS),   // dropdown lists (departments, VIP modules), editable by the host
    autopilot: null,         // { on, step, stepEndsAt, paused } when the host runs the timed show
    suggest: { open: false, list: [], picking: false, source: null },   // 🙋 audience question round
    promoPlayed: false,
    qOpen: false,            // in the lobby, phones wait until the host sends the questions
    qset: null,              // this session's questions (null = defaults); built from the AI's top 10
    audio: { music: true, voice: true, commentary: true, volume: 0.5 }, // big-screen sound
    wall: false,             // 💌 Thank-You Wall showing on the big screen
    schedule: { resultsAt: null, endAt: null },   // host can schedule "show results" and "end game" for a clock time
    revealToResults: false,  // after the unmasking finishes, go straight to the leaderboard
    sleighs: 0,
    results: null,
  };
}

const SESS_ROOT = path.join(DATA_DIR, 'sessions');
const CURRENT_FILE = path.join(DATA_DIR, 'current.json');
const sessDir = id => path.join(SESS_ROOT, id);
function readJSON(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }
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
  const fresh = freshGame(g.session);
  const started = g.phase !== 'lobby' || Object.values(g.players).some(p => !p.bot && p.dossierDone);   // sessions saved before this setting existed
  return { ...fresh, ...g, qOpen: g.qOpen ?? started, roster: g.roster?.length ? g.roster : fresh.roster };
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
// the active question set (defaults, or the audience's top 10 + work questions + one own clue)
let qCache = { key: undefined, list: null };
const QS = () => { if (qCache.key !== game.qset) qCache = { key: game.qset, list: hydrateQuestions(game.qset) }; return qCache.list; };
const syncQuestions = () => setQuestions(QS());
const ready = () => players().filter(p => p.dossierDone);
const byAgent = agentId => players().find(p => p.agentId === agentId);
const byName = nameId => players().find(p => p.nameId === nameId);

// ======================================================================
// Name filter — real names never appear in agent chat or human chat
// ======================================================================
const COMMON_WORDS = new Set(['will', 'may', 'joy', 'hope', 'grace', 'rose', 'sunny', 'max', 'mark', 'bill', 'art',
  'ray', 'dawn', 'faith', 'june', 'april', 'august', 'sky', 'rich', 'pat', 'sue', 'jack', 'frank', 'chase', 'lily', 'rain']);
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** names → a function that blurs them in a text */
function nameFilter(names) {
  const any = new Set(), cap = new Set();
  for (const n of names) {
    for (let t of n.split(/\s+/)) {
      t = t.replace(/[^\p{L}\p{N}]/gu, '');
      if (t.length < 3) continue;
      if (COMMON_WORDS.has(t.toLowerCase())) cap.add(t[0].toUpperCase() + t.slice(1).toLowerCase());
      else any.add(t.toLowerCase());
    }
  }
  const mk = (set, flags) => set.size ? new RegExp(`(?<![\\p{L}\\p{N}])(${[...set].map(esc).join('|')})(?![\\p{L}\\p{N}])`, flags) : null;
  const res = [mk(any, 'giu'), mk(cap, 'gu')].filter(Boolean);
  return text => res.reduce((t, re) => t.replace(re, m => '▒'.repeat(Math.min(m.length, 6))), String(text));
}
let scrub = String;
function rebuildNameFilter() { scrub = nameFilter(players().map(p => p.realName)); }
rebuildNameFilter();

// ======================================================================
// Players
// ======================================================================
// "José  Smith" and "jose smith" are the same person
const fold = s => String(s || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const rosterOf = p => p.rosterName || p.realName;          // the name on the company list (realName may also show a nickname)
const byRosterName = name => players().find(p => fold(rosterOf(p)) === fold(name));
/** Robert Smith + Bob → Robert “Bob” Smith */
function withNick(name, nick) {
  nick = String(nick || '').replace(/["“”()]/g, '').trim();
  if (nick.length < 2 || ` ${fold(name)} `.includes(` ${fold(nick)} `)) return name;
  const [first, ...rest] = name.split(' ');
  return [first, `“${nick}”`, ...rest].join(' ');
}
/** Pasted company list → clean names. Copes with numbering, bullets, e-mails, spreadsheet columns and "Last, First". */
function parseRoster(text) {
  let lines = String(text || '').split(/\r?\n/).filter(l => l.trim());
  if (lines.length === 1 && (lines[0].match(/[,;]/g) || []).length > 1) lines = lines[0].split(/[,;]/);
  lines = lines.map(l => clean(l.replace(/<?\S+@\S+>?/g, ' ').replace(/\t/g, ' ').replace(/^\s*(\d+[.)]?|[-•*])\s+/, ''), 60).replace(/\s+/g, ' ').replace(/[,;\s]+$/, '')).filter(l => fold(l).length >= 2);
  const flip = lines.filter(l => /^[^,]+, [^,]+$/.test(l)).length >= Math.max(3, lines.length * 0.8);
  if (flip) lines = lines.map(l => l.replace(/^([^,]+), ([^,]+)$/, '$2 $1'));
  const seen = new Set(), names = [], twice = [];
  for (const l of lines) { if (seen.has(fold(l))) twice.push(l); else { seen.add(fold(l)); names.push(l); } }
  return { names, twice };
}

function createPlayer(rosterName, bot = false, nick = '') {
  const realName = withNick(rosterName, nick);
  const taken = new Set(players().map(p => p.codename));
  const pid = rid(6);
  const p = {
    pid, token: rid(16), nameId: rid(5), agentId: rid(5),
    realName, rosterName, codename: makeCodename(taken),
    color: COLORS[Math.floor(Math.random() * COLORS.length)],
    dossier: {}, dossierDone: false, bot, joinedAt: now(),
    revealed: {}, met: {}, guesses: {}, whisper: '', roomId: null, cluesUsed: 0,
  };
  game.players[pid] = p;
  // thank-you notes written to this person before they joined now belong to them
  for (const e of game.encounters) if (e.kind === 'thanks' && e.absent && fold(e.toName) === fold(rosterName)) { e.to = pid; e.absent = false; }
  rebuildNameFilter();
  dirty = true;
  if (!bot) { const n = players().filter(x => !x.bot).length; if ([10, 25, 50].includes(n)) announcer.say('joins', { count: n }, `${n} elves have just joined the village`); }
  return p;
}

function removePlayer(pid) {
  const p = game.players[pid];
  if (!p) return;
  // notes written to someone who is removed go back to waiting for them (or to the Thank-You Wall)
  if (!p.bot) for (const e of game.encounters) if (e.kind === 'thanks' && e.to === pid) Object.assign(e, { to: null, toName: rosterOf(p), absent: true, delivered: false });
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
  announcer.say('letter', {}, 'an elf has started walking across the village to deliver a thank-you letter to another elf');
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
  // what these two said last time, relabelled so A and B match who they are in this chat
  const earlier = game.encounters.filter(e => e.kind === 'agent' && ((e.a === pa.pid && e.b === pb.pid) || (e.a === pb.pid && e.b === pa.pid))).slice(-2)
    .flatMap(e => e.lines.map(l => ({ speaker: (l.speaker === 'A' ? e.a : e.b) === pa.pid ? 'A' : 'B', text: l.text })));
  try { res = await generateConversation(pa, pb, station, game.clueLevel, earlier, game.friendships[pairKey(pa.pid, pb.pid)]?.swapped); }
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
  if (res.shared) (game.friendships[fk].swapped ??= []).push(res.shared);   // this pair won't compare that question again
  game.friendships[fk].lastAt = now();
  game.encounters.push({ eid: rid(4), kind: 'agent', a: pa.pid, b: pb.pid, station: station.id, lines, compat: res.compatibility, at: now(), level: game.clueLevel });
  logEvent('agent_conversation', { shared: res.shared || null, station: station.name, clueLevel: game.clueLevel, source: res.source, compatibility: res.compatibility,
    a: who(pa), b: who(pb), revealed: { a: res.revealed_a, b: res.revealed_b },
    lines: lines.map(l => ({ agent: (l.speaker === 'A' ? pa : pb).codename, text: l.text })) });
  dirty = true;

  const lineMs = Math.max(LINE_MS, Math.min(6000, Math.max(...lines.map(l => l.text.length)) * 32));   // longer lines stay up longer
  const end = now() + lines.length * lineMs + 800;
  for (const s of [sa, sb]) if (s.convo === cid) { s.state = 'talk'; s.until = end; }
  io.to('screen').emit('convo', { cid, a: pa.agentId, b: pb.agentId, compat: res.compatibility, lineMs,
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
  // groups of 4, as even as possible (3 to 5 when it doesn't divide), preferring people who haven't chatted together yet
  const n = Math.max(1, Math.round(eligible.length / 4));
  const groups = Array.from({ length: n }, () => []), size = i => Math.floor(eligible.length / n) + (i < eligible.length % n ? 1 : 0);
  for (const p of eligible) {
    const open = groups.map((g, i) => ({ g, free: size(i) - g.length })).filter(x => x.free > 0);
    const repeats = x => x.g.reduce((k, q) => k + (p.met[q.pid]?.chat || 0), 0);
    open.sort((a, b) => repeats(a) - repeats(b) || b.free - a.free)[0].g.push(p);
  }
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
  if (room.messages.length > 600) room.messages.shift();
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
      const facts = QS().filter(q => q.level <= Math.max(2, game.clueLevel));
      for (let k = 0; k < 3; k++) {
        setTimeout(() => {
          if (game.round?.n !== n || !game.players[pid]) return;
          const q = facts[Math.floor(Math.random() * facts.length)];
          const lines = [`Hmm, I'll give you one: I ${q.clue(p.dossier[q.id])}.`, 'Who do YOU think I am? 😏', 'You first… what do you do on weekends?', 'I sit closer to you than you think…'];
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
  for (const e of game.encounters) if (e.kind === 'thanks' && rows[e.from] && ((e.delivered && game.players[e.to]) || unreached(e))) { rows[e.from].thanks++; rows[e.from].score += SCORE.thanks; }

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
  for (const e of game.encounters) if (e.kind === 'thanks') { const nm = game.players[e.to]?.realName || e.toName; if (nm) thanked[nm] = (thanked[nm] || 0) + 1; }
  const most = Object.entries(thanked).sort((a, b) => b[1] - a[1])[0];
  if (most) awards.push({ emoji: '💌', title: 'Most Thanked', who: [most[0]], text: `received ${most[1]} thank-you note${most[1] > 1 ? 's' : ''} from secret agents` });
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
  // the elf remembers what it already told this player: village lines they overheard, and earlier answers
  const told = game.encounters.flatMap(x => {
    if (x.kind === 'ask' && x.from === p.pid && x.to === target.pid && x.a) return [{ q: x.q, a: x.a }];
    if (x.kind === 'agent' && ((x.a === target.pid && x.b === p.pid) || (x.b === target.pid && x.a === p.pid))) return x.lines.filter(l => (l.speaker === 'A' ? x.a : x.b) === target.pid).map(l => ({ a: l.text }));
    return [];
  }).slice(-12);
  const res = await answerQuestion(target, question, game.clueLevel, told);
  if (!game.encounters.includes(e)) return;            // session changed meanwhile
  e.a = scrub(res.text); e.answeredAt = now();
  logEvent('ask_agent', { from: who(p), agent: who(target), clueLevel: e.level, question, answer: res.text, source: res.source });
  dirty = true; touch(p.pid);
}

// ======================================================================
// 🎙️ Announcer, 🎬 promo, 🎵 sound
// ======================================================================
const announcer = createAnnouncer({ emit: a => { if (game.audio?.commentary !== false) io.to('screen').emit('announce', a); } });
const syncAudio = () => { announcer.opts.voice = game.audio?.voice !== false; announcer.opts.on = game.audio?.commentary !== false; };
const PROMO = [
  { id: 'hello', title: 'Secret Santa Thanks', style: '[laughs heartily] [excited]', text: 'Ho ho ho! Merry Christmas, and welcome to Secret Santa Thanks! Tonight, every one of you becomes a SECRET elf!' },
  { id: 'dossier', title: 'Tell us about you', style: '[happy]', text: 'First, answer a few questions on your phone. Your answers become clues, so be honest, and a little bit mysterious.' },
  { id: 'village', title: 'Your elf goes to work', style: '[giggles]', text: 'Your elf will roam this village, meet other elves, and gossip about you in riddles. Every chat lands on your phone.' },
  { id: 'ask', title: 'Question the elves', style: '[playful]', text: 'Met an elf? Type a question, and your elf will go and ask it. Elves never lie, but they love riddles.' },
  { id: 'thanks', title: 'Send a secret thank you', style: '[warmly]', text: 'Someone helped you this year? Thank them by name, even if they are not here tonight. Watch for an elf with an envelope.' },
  { id: 'guess', title: 'Guess who is who', style: '[excited]', text: 'Match every elf to a real coworker. Right guess, ten points. Wrong guess, minus three. Lock it early for a bonus.' },
  { id: 'finish', title: 'The Great Unmasking', style: '[excited] [laughs]', text: 'At the end, the masks come off and the top three win! So listen closely, trust nobody, and have a very merry time! Ho ho ho!' },
];
async function playPromo() {
  game.promoPlayed = true; dirty = true;
  const audio = game.audio?.voice !== false ? await promoAudio() : [];
  io.to('screen').emit('promo', { scenes: PROMO.map(({ style, ...s }, i) => ({ ...s, audio: audio[i] || null })) });
}
// voice lines for the intro, two at a time (kept on disk, so only the first time costs credits)
const promoAudio = () => record(PROMO);
async function record(list) {
  const out = []; let i = 0;
  const work = async () => { while (i < list.length) { const k = i++; out[k] = await speak(list[k].text, list[k].style); } };
  await Promise.all([work(), work()]);
  return out;
}

// 🎤 Sing-along finale: ask everyone to unmute (twice!), count to three, then Jingle Bells and We Wish You a Merry Christmas with the words on the big screen
const SING = [
  { style: '[laughs heartily] [excited]', text: 'Ho ho ho! What a game! Now, before anybody sneaks off, I need EVERYBODY to unmute! Find that little microphone button, and give it a click!' },
  { style: '[laughs] [playful]', text: 'Hold on, hold on! I can still see a few of you on mute! Yes, YOU, hiding behind that cocoa mug! Unmute right now, or the reindeer eat your cookies!' },
  { style: '[excited]', text: "Now THAT is what I like to hear! We're singing Jingle Bells, nice and loud, and the words are right here on the screen. On the count of three!" },
  { style: '[excited]', text: 'One!' }, { style: '[excited]', text: 'Two!' }, { style: '[shouting]', text: 'Three!' },
  { style: '[laughs] [excited]', text: "Ho ho ho! Don't you DARE stop now! One more, and I know you ALL know this one!" },
  { style: '[laughs heartily] [warmly]', text: 'Ho ho ho! That was BEAUTIFUL! Merry Christmas, everybody, and thank you for playing!' },
];
// 📸 party photos shown during the song: drop files in <data folder>/photos, or add them in /host
const PHOTO_DIR = path.join(DATA_DIR, 'photos'), PHOTO_MAX = 30;
const PHOTO_RE = /^[^.].*\.(jpe?g|png|webp|gif)$/i;
function photoList() {
  try { return fs.readdirSync(PHOTO_DIR).filter(f => PHOTO_RE.test(f)).sort().slice(0, PHOTO_MAX).map(f => ({ file: f, id: crypto.createHash('sha1').update(f + fs.statSync(path.join(PHOTO_DIR, f)).mtimeMs).digest('hex').slice(0, 20) })); } catch { return []; }
}
async function playSing() {
  const audio = game.audio?.voice !== false ? await record(SING) : [];
  io.to('screen').emit('sing', { clips: SING.map((s, i) => ({ text: s.text, audio: audio[i] || null })), photos: photoList().map(p => `/photos/${p.id}`) });
  logEvent('sing_along', {});
}
// starts by itself a minute after the winners are announced (host can turn that off); waits while the Thank-You Wall is up
const SING_AFTER_MS = Number(process.env.SING_AFTER_MS || 60000);
// finale: winners → Thank-You Wall (every note once) → sing-along
let singPhase = null, singAt = 0, wallAt = 0, wallEndsAt = 0;
setInterval(() => {
  if (game.phase !== singPhase) {
    const fresh = singPhase && game.phase === 'results';
    wallAt = fresh ? now() + SING_AFTER_MS * 0.75 : 0; singAt = fresh ? now() + SING_AFTER_MS : 0; singPhase = game.phase;
  }
  if (wallAt && now() >= wallAt) {
    wallAt = 0; const w = wallView();
    if (game.session && !game.wall && game.audio?.wall !== false && w.notes.length) { showWall(true); wallEndsAt = now() + Math.ceil(w.notes.length / w.per) * w.ms + 500; touchScreen(); }
  }
  if (wallEndsAt && now() >= wallEndsAt) { showWall(false); touchScreen(); if (singAt) singAt = Math.max(singAt, now() + 1500); }
  if (singAt && now() >= singAt && !game.wall) { singAt = 0; if (game.session && game.audio?.sing !== false) playSing(); }
}, 1000);

// ======================================================================
// 💌 Thank-you notes: thank a coworker by name; they get the note from your (anonymous) agent
// ======================================================================
// everyone on the company list who hasn't joined: they can still be thanked
function absentNames() {
  const here = new Set(players().map(p => fold(rosterOf(p))));
  return game.roster.filter(n => !here.has(fold(n)));
}
// everyone who can be thanked but isn't playing yet: not joined, or joined and still answering the questions
const waitingNames = () => [...absentNames(), ...players().filter(p => !p.bot && !p.dossierDone).map(rosterOf)].sort((a, b) => a.localeCompare(b));
// a note whose person never made it into the game: it belongs on the wall and in the download
const unreached = (e, over = ['reveal', 'results'].includes(game.phase)) => e.kind === 'thanks' && !e.delivered && (e.absent || (game.players[e.to] && !game.players[e.to].bot && (over === true || !game.players[e.to].dossierDone)));
const noteTo = e => (game.players[e.to] ? rosterOf(game.players[e.to]) : e.toName) || '';
const missedNotes = () => game.encounters.filter(e => unreached(e));
// 💌 Thank-You Wall: every note, a page at a time. Who it's for is shown; the sender never is.
function wallNotes() {
  const over = game.phase === 'results';                  // names in the text stay blurred until everyone is unmasked
  return game.encounters.filter(e => e.kind === 'thanks' && (game.players[e.to] || e.toName)).map(e => ({ to: game.players[e.to]?.realName || e.toName,
    text: over && e.raw ? nameFilter(game.players[e.from] ? [game.players[e.from].realName] : [])(e.raw) : e.text }));
}
const wallPer = n => (n > 30 ? 9 : 6), WALL_PAGE_MS = Number(process.env.WALL_PAGE_MS || 9000);
const wallView = () => { const notes = wallNotes(); return { notes, per: wallPer(notes.length), ms: WALL_PAGE_MS }; };
function showWall(on) {
  game.wall = on; wallEndsAt = 0; dirty = true;
  if (on) announcer.say('wall', {}, 'the thank-you wall now shows every thank-you note people wrote to each other, page by page');
}
const wallFile = (over) => ({ name: 'thank-you-wall.md', text: [`# 💌 Thank-you notes for people who weren't in the game`, `${game.session.name}`, '',
  ...game.encounters.filter(e => unreached(e, over)).sort((a, b) => noteTo(a).localeCompare(noteTo(b))).map(e => `## To ${noteTo(e)}\n\n> ${e.raw || e.text}\n\nFrom: ${game.players[e.from]?.realName || 'a coworker'}\n`)].join('\n') });
function sendThanks(p, recipient, text) {
  const e = { eid: rid(4), kind: 'thanks', from: p.pid, to: recipient.pid, text: scrub(text), raw: text, at: now(), delivered: false };
  game.encounters.push(e);
  logEvent('thank_you_written', { from: who(p), to: who(recipient), text });
  dirty = true; touch(p.pid);
  if (villageActive()) deliverThanks(e);
}
function deliverThanks(e) {
  const from = game.players[e.from], to = game.players[e.to];
  if (!from || !to || e.delivered || !to.dossierDone) return;   // wait until they're in the game, so the alert isn't missed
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
  const queue = game.encounters.filter(e => e.kind === 'thanks' && !e.delivered && !e.absent && game.players[e.to]?.dossierDone);   // absent people's notes wait on the wall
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
  announcer.say('sleigh', {}, `Santa's sleigh is flying over and ${delivered} players just received a golden clue on their phones`);
  dirty = true;
  return delivered;
}

// ======================================================================
// Auto-pilot: the whole show on timers (host can pause / skip)
// ======================================================================
const SHOW = [
  { id: 'intro', label: '🎬 How-to-play intro', min: 1.3, run: () => { if (game.phase === 'lobby') playPromo(); } },
  { id: 'questions', label: '📝 Everyone answers the questions', min: 5, run: () => openQuestions() },
  { id: 'village1', label: 'Village · clue level 1', min: 8, run: () => { if (game.round) endRound(); game.clueLevel = 1; game.phase = 'village'; game.phaseEndsAt = null; ready().forEach(ensureSim); } },
  { id: 'village2', label: 'Village · clue level 2 (work clues)', min: 8, run: () => { game.clueLevel = 2; } },
  { id: 'round', label: 'Live group chat round', min: 3, optional: true, run: s => { const e = startRound(s.min); if (e) logEvent('autopilot_skip', { step: 'round', reason: e }); } },
  { id: 'village3', label: 'Clue level 3 + 🛷 Santa’s sleigh', min: 6, run: () => { if (game.round) endRound(); game.clueLevel = 3; game.phase = 'village'; setTimeout(sleighFlyby, 20000); } },
  { id: 'finalcall', label: 'Final call', min: 2, run: s => { if (game.round) endRound(); game.phase = 'finalcall'; game.phaseEndsAt = now() + s.min * 60000; } },
  { id: 'reveal', label: 'The Unmasking → leaderboard (auto)', min: 0, run: () => { if (game.phase !== 'reveal') startReveal(); setRevealAuto(true); } },
];

// phones show a waiting room until the host sends the questions; once the village is open, latecomers get them straight away
const questionsOpen = () => !!game.qOpen || !['lobby', 'closed'].includes(game.phase);
function openQuestions() {
  if (questionsOpen()) return;
  game.qOpen = true; dirty = true;
  logEvent('questions_sent', { players: players().filter(p => !p.bot).length });
  announcer.say('questions', {}, 'the questions just arrived on everyone\'s phones; their answers become the clues in the game');
  touchAll();
}
function autopilotStart(opts = {}) {
  const steps = SHOW.filter(s => !(s.optional && opts.skipRound) && !(s.id === 'questions' && questionsOpen())).map(s => ({ id: s.id, label: s.label, min: Number(opts.minutes?.[s.id] ?? s.min) }));
  game.autopilot = { on: true, paused: false, steps, step: -1, stepEndsAt: 0 };
  autopilotNext();
}
// 🎙️ turn state changes into announcer moments (host buttons and auto-pilot both use this)
function commentOn(before) {
  if (before.phase === 'lobby' && game.phase === 'village') announcer.say('welcome', {}, `the village opens with ${ready().length} elves; players now collect clues and guess who is behind each elf`);
  else if (game.clueLevel > before.clueLevel && villageActive()) announcer.say('clue', { level: game.clueLevel }, game.clueLevel === 2 ? 'clue level 2: work clues like departments and committees can now come out' : 'clue level 3: the sharpest, most identifying clues are out');
  if (before.phase !== 'interrogation' && game.phase === 'interrogation') announcer.say('round', { n: game.round?.n || '' }, `live anonymous group chat round ${game.round?.n || ''} has started; players chat in small groups of about four on their phones`);
  if (before.phase !== 'finalcall' && game.phase === 'finalcall') announcer.say('finalcall', {}, 'final call: the last two minutes to lock guesses');
  if (before.phase !== 'results' && game.phase === 'results') { const w = game.results?.leaderboard[0]; if (w) announcer.say('winner', { name: w.realName, score: w.score }, `${w.realName} wins the whole game with ${w.score} points`); }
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
  commentOn(before);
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

  const caseFiles = [], chats = [];       // chats = finished live group chats, always kept
  for (const e of game.encounters) {
    if (e.kind === 'agent' && (e.a === p.pid || e.b === p.pid)) {
      const mine = e.a === p.pid ? 'A' : 'B';
      const other = game.players[mine === 'A' ? e.b : e.a]; if (!other) continue;
      caseFiles.push({ eid: e.eid, kind: 'agent', at: e.at, partners: [agentCard(other)], station: e.station,
        lines: e.lines.map(l => ({ me: l.speaker === mine, text: l.text })) });
    } else if (e.kind === 'chat' && e.members.includes(p.pid)) {
      const partners = e.members.filter(x => x !== p.pid).map(x => game.players[x]).filter(Boolean);
      chats.push({ eid: e.eid, kind: 'chat', round: e.round, at: e.at, partners: partners.map(agentCard),
        lines: e.messages.map(m => ({ me: m.from === p.pid, sys: !m.from, who: m.from && (game.players[m.from]?.codename || 'An elf who left'), color: game.players[m.from]?.color, text: m.text, t: m.t })) });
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
      messages: room.messages.map(m => ({ me: m.from === p.pid, sys: !m.from, who: m.from && game.players[m.from]?.codename, color: game.players[m.from]?.color, text: m.text, t: m.t })) };
  }

  let mine = null;
  if (game.phase === 'results' && game.results) mine = game.results.leaderboard.find(r => r.pid === p.pid) || null;

  return {
    realName: p.realName, codename: p.codename, color: p.color, agentId: p.agentId,
    waiting: !p.dossierDone && !questionsOpen(), here: players().length,
    dossierDone: p.dossierDone, dossier: p.dossier, whisper: p.whisper,
    questions: QS().map(q => ({ id: q.id, q: q.q, ph: q.ph, level: q.level, type: q.type, own: !!q.own,
      options: q.type === 'yesno' ? YESNO : q.options ? game.options[q.options] : undefined })),
    asksPerLevel: ASKS_PER_LEVEL, sleighs: game.sleighs, resultsAt: game.schedule?.resultsAt || null,
    thanks: { max: THANKS_MAX, points: SCORE.thanks, sent: game.encounters.filter(e => e.kind === 'thanks' && e.from === p.pid)
      .map(e => ({ toName: game.players[e.to]?.realName || e.toName || '(left the game)', key: noteTo(e), text: e.text, delivered: e.delivered, absent: !!e.absent })),
      absent: waitingNames().filter(n => fold(n) !== fold(rosterOf(p))).slice(0, 600) },
    suggest: game.suggest?.open || game.suggest?.picking ? { open: game.suggest.open, picking: game.suggest.picking, max: SUGGEST_MAX,
      mine: game.suggest.list.filter(x => x.pid === p.pid).length,
      list: [...game.suggest.list].map(x => ({ id: x.id, text: x.text, votes: x.votes.length, mine: x.pid === p.pid, voted: x.votes.includes(p.pid) })).slice(0, 300) } : null,   // phones keep arrival order so rows never move under a tap
    qsource: game.qset ? (game.suggest?.source || 'audience') : null, qAudience: game.qset ? QS().filter(q => q.audience && !q.ai).length : 0,
    phase: game.phase, clueLevel: game.clueLevel, phaseEndsAt: game.phaseEndsAt, now: now(),
    names: ready().filter(q => q.pid !== p.pid).map(q => ({ nameId: q.nameId, name: q.realName })).sort((a, b) => a.name.localeCompare(b.name)),
    suspects, caseFiles: caseFiles.slice(-80), chats, round,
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
    qOpen: questionsOpen(),
    agents: (game.phase === 'lobby' ? players() : ready()).map(agentCard), joined: players().length, ready: ready().length,   // in the lobby, elves land as people join
    stations: STATIONS, friendships: fr, conversations: game.encounters.filter(e => e.kind === 'agent').length,
    publicUrl: PUBLIC_URL, session: game.session && { name: game.session.name }, resultsAt: game.schedule?.resultsAt || null,
    audio: game.audio, santaVoice: ttsStats.enabled, wall: game.wall ? wallView() : null,
    suggest: game.suggest?.open || game.suggest?.picking ? { picking: game.suggest.picking, count: game.suggest.list.length,
      top: [...game.suggest.list].sort((a, b) => b.votes.length - a.votes.length).slice(0, 6).map(x => ({ text: x.text, votes: x.votes.length })) } : null,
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
    screens: (ids => ({ n: ids.length, sound: ids.filter(id => io.sockets.sockets.get(id)?.data.sound).length }))([...(io.sockets.adapter.rooms.get('screen') || [])].filter(id => io.sockets.sockets.get(id)?.data.sound !== undefined)),
    audio: game.audio, tts: ttsStats, wall: { on: !!game.wall, notes: wallNotes().length, missed: missedNotes().length }, absent: absentNames(), offList: game.roster.length ? players().filter(p => !p.bot && !game.roster.some(n => fold(n) === fold(rosterOf(p)))).map(p => p.realName) : [],
    suggest: { open: !!game.suggest?.open, picking: !!game.suggest?.picking, source: game.suggest?.source, joined: players().length,
      list: [...(game.suggest?.list || [])].sort((a, b) => b.votes.length - a.votes.length).map(x => ({ text: x.text, votes: x.votes.length })),
      picked: game.qset ? QS().filter(q => q.audience).map(q => ({ q: q.q, level: q.level, ai: !!q.ai })) : null },
    autopilot: game.autopilot && { on: game.autopilot.on, paused: game.autopilot.paused, step: game.autopilot.step,
      stepEndsAt: game.autopilot.paused ? now() + (game.autopilot.left || 0) : game.autopilot.stepEndsAt,
      steps: game.autopilot.steps.map(s => ({ label: s.label, min: s.min })) },
    asks: game.encounters.filter(e => e.kind === 'ask').length,
    qOpen: questionsOpen(), promoPlayed: !!game.promoPlayed,
    phase: game.phase, clueLevel: game.clueLevel, phaseEndsAt: game.phaseEndsAt, now: now(),
    round: game.round && { n: game.round.n, endsAt: game.round.endsAt, rooms: Object.keys(game.round.rooms).length },
    roundsPlayed: game.roundsPlayed, roster: game.roster,
    players: players().map(p => ({ nameId: p.nameId, name: p.realName, ready: p.dossierDone, bot: p.bot, moving: !!p.moving, online: p.bot || online(p.pid),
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
function announceReveal(i) {                            // comment on the interesting unmaskings only
  const c = revealCard(i); if (!c || c.metBy < 3) return;
  const rate = c.identifiedBy / c.metBy;
  if (c.identifiedBy === 0) announcer.say('mystery', { name: c.realName }, `${c.realName} was behind elf ${c.codename}. ${c.metBy} people met that elf and nobody guessed who it was`);
  else if (rate >= 0.7) announcer.say('busted', { name: c.realName }, `${c.realName} was behind elf ${c.codename}. ${c.identifiedBy} of ${c.metBy} people who met that elf guessed right`);
}
function startReveal() {
  if (game.round) endRound();
  botGuesses();
  computeResults();
  game.phase = 'reveal';
  game.phaseEndsAt = null;
  game.reveal = { order: shuffle(ready().map(p => p.pid)), index: -1, auto: false };
  announcer.say('revealstart', {}, 'the great unmasking begins now; every elf will reveal which coworker is behind it');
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
        logEvent('phase', { from: 'reveal', to: 'results' }); commentOn({ phase: 'reveal', clueLevel: game.clueLevel }); dirty = true; touchAll();
      }, 4000);
      return;
    }
    game.reveal.index++; announceReveal(game.reveal.index); dirty = true; touchScreen();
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
  game.suggest ??= { open: false, list: [], picking: false, source: null };
  game.audio ??= { music: true, voice: true, commentary: true, volume: 0.5 };
  syncQuestions();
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
      out.push(`## 👥 ${time} · Live group chat, round ${e.round} · ${(e.members || []).map(name).join(' ↔ ')}`);
      for (const m of e.messages || []) out.push(m.from ? `- **${game.players[m.from]?.codename || '?'}:** ${m.text}` : `- _${m.text}_`);
    } else if (e.kind === 'ask') {
      out.push(`## ❓ ${time} · clue level ${e.level} · ${name(e.from)} questioned ${name(e.to)}`);
      out.push(`- **Q:** ${e.q}`, `- **A:** ${e.a ?? '(no answer)'}`);
    } else if (e.kind === 'thanks') {
      out.push(`## 💌 ${time} · ${name(e.from)} thanked ${e.absent ? `${e.toName} (not in the game: Thank-You Wall)` : name(e.to) + (e.delivered ? '' : ' (not delivered)')}`, `- ${e.text}`);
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
    if (game.audio) next.audio = { ...game.audio };
    switchGame(next);
    writeJSON(path.join(sessDir(id), 'session.json'), sessionMeta(), true);
    writeJSON(CURRENT_FILE, { sessionId: id });
    save();
    if (ttsStats.enabled && game.audio?.voice !== false) promoAudio().then(() => record(SING));   // so the intro and finale start instantly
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
    if (game.encounters.some(e => unreached(e, true))) {   // don't let anyone's thank-you get lost
      const f = wallFile(true); fs.writeFileSync(path.join(sessDir(id), f.name), f.text);
      if (hostReply) hostReply('host:file', f); else io.to('host').emit('host:file', f);
    }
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
app.get('/photos/:id', (req, res) => { const p = photoList().find(x => x.id === req.params.id); if (!p) return res.status(404).end(); res.sendFile(path.join(path.resolve(PHOTO_DIR), p.file)); });
const hostOnly = (req, res, next) => (req.get('x-host-key') === HOST_KEY ? next() : res.status(403).json({ error: 'Not authorised' }));
app.get('/host/photos', hostOnly, (req, res) => res.json(photoList()));
app.post('/host/photos', hostOnly, express.raw({ type: 'image/*', limit: '10mb' }), (req, res) => {
  const b = req.body; const ext = !Buffer.isBuffer(b) ? null : b[0] === 0xff && b[1] === 0xd8 ? 'jpg' : b.subarray(1, 4).toString() === 'PNG' ? 'png' : b.subarray(8, 12).toString() === 'WEBP' ? 'webp' : null;
  if (!ext) return res.status(400).json({ error: 'That file is not a photo' });
  if (photoList().length >= PHOTO_MAX) return res.status(400).json({ error: `At most ${PHOTO_MAX} photos` });
  fs.mkdirSync(PHOTO_DIR, { recursive: true }); fs.writeFileSync(path.join(PHOTO_DIR, `${Date.now()}-${rid(3)}.${ext}`), b);
  res.json(photoList());
});
app.delete('/host/photos/:id', hostOnly, (req, res) => { const p = photoList().find(x => x.id === req.params.id); if (p) fs.unlinkSync(path.join(PHOTO_DIR, p.file)); res.json(photoList()); });
app.get('/audio/:name', (req, res, next) => { if (/^[a-z]+-santa\.mp3$/.test(req.params.name)) return next();   // Santa's songs ship with the app
  const f = audioPath(req.params.name); if (!f || !fs.existsSync(f)) return res.status(404).end(); res.type('audio/mpeg').sendFile(f); });
app.get('/healthz', (req, res) => res.json({ ok: true, players: players().length, phase: game.phase }));
app.get('/qr.svg', async (req, res) => {
  const u = String(req.query.u || '').slice(0, 300);
  if (!/^https?:\/\//.test(u)) return res.status(400).end();
  res.type('image/svg+xml').send(await QRCode.toString(u, { type: 'svg', margin: 1, color: { dark: '#0b1d33', light: '#ffffff' } }));
});
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '5m' }));

const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 64 * 1024, pingInterval: 20000 });
initTTS(DATA_DIR);
syncQuestions(); syncAudio();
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
    socket.emit('needJoin', { pick: game.roster.length > 0, session: game.session?.name || null,
      open: !!game.session && !['reveal', 'results'].includes(game.phase), reason: !game.session ? 'nosession' : 'over' });
  });

  // "Find your name": answers a search with a few matches, so the full company list never goes to someone who hasn't joined
  let finds = 0, findsFrom = 0;
  socket.on('names:find', (q, reply) => {
    if (typeof reply !== 'function') return;
    if (now() - findsFrom > 10000) { finds = 0; findsFrom = now(); }
    if (!game.session || ++finds > 60) return reply({ names: [] });
    const words = fold(String(q || '').slice(0, 60)).split(' ').filter(Boolean);
    if (words.join('').length < 2) return reply({ names: [], short: true });
    const hits = game.roster.filter(n => { const parts = fold(n).split(' '); return words.every(w => parts.some(x => x.startsWith(w))) || (words.join('').length > 4 && fold(n).replace(/ /g, '').includes(words.join(''))); });
    reply({ more: hits.length > 8, names: hits.sort((a, b) => a.localeCompare(b)).slice(0, 8).map(n => { const p = byRosterName(n); return { name: n, taken: !!p && !p.moving }; }) });
  });

  socket.on('join', ({ name, nick } = {}) => {
    if (me) return;
    if (!game.session) return err('No game is running yet. Wait for the host to start the session 🎅');
    if (['reveal', 'results'].includes(game.phase)) return err('The game is already over 🎅');
    name = clean(name, 60).replace(/\s+/g, ' ');
    if (name.length < 2) return err('Please enter your name');
    if (game.roster.length) { name = game.roster.find(n => fold(n) === fold(name)); if (!name) return err('Search for your name and pick it from the list'); }
    const same = byRosterName(name);
    if (same?.moving) {                                     // the host allowed this person to continue on another phone
      io.to(`p:${same.pid}`).emit('reset');
      same.moving = false; same.token = rid(16); dirty = true;
      logEvent('player_moved', { player: who(same) });
      socket.emit('joined', { token: same.token });
      return attach(same);
    }
    if (same) return err('That name has already joined. If that\'s you on another phone, ask the host to let you switch.');
    const p = createPlayer(name, false, clean(nick, 20));
    logEvent('player_join', { player: who(p) });
    socket.emit('joined', { token: p.token });
    attach(p);
    if (questionsOpen()) touchScreen(); else touchAll();      // waiting phones show how many have joined
  });

  socket.on('dossier', ({ answers } = {}) => {
    const p = P(); if (!p) return;
    if (!questionsOpen()) return err('Hang tight! The host hasn\'t sent the questions yet 🎅');
    if (p.dossierDone && game.phase !== 'lobby') return err('Your dossier is sealed once the game starts');
    const d = {};
    for (const q of QS()) {
      const raw = answers?.[q.id];
      if (q.type === 'choice') { const v = clean(raw, 60); if (game.options[q.options].includes(v)) d[q.id] = v; }
      else if (q.type === 'yesno') { const v = clean(raw, 5); if (YESNO.includes(v)) d[q.id] = v; }
      else if (q.type === 'multi') {
        let v = (Array.isArray(raw) ? raw : String(raw ?? '').split(',')).map(x => clean(x, 60)).filter(x => game.options[q.options].includes(x));
        v = [...new Set(v)]; if (v.length > 1) v = v.filter(x => x !== 'None');
        if (v.length) d[q.id] = v.join(', ');
      } else { const v = clean(raw, 140); if (v) d[q.id] = v; }
    }
    const missing = QS().filter(q => !d[q.id]);
    if (missing.length) return err(`Please answer: ${missing.map(q => q.q.replace(/^\W+\s*/, '')).join(' · ')}`);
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

  socket.on('suggest', ({ text } = {}) => {
    const p = P(); if (!p || !rateOk(1000)) return;
    if (!game.suggest?.open) return err('Question suggestions are closed');
    text = clean(text, 120).replace(/\s+/g, ' ');
    if (text.length < 8) return err('Make it a real question 🙂');
    if (game.suggest.list.filter(x => x.pid === p.pid).length >= SUGGEST_MAX) return err(`You've suggested ${SUGGEST_MAX} questions already. Vote for others!`);
    const k = text.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (game.suggest.list.some(x => x.text.toLowerCase().replace(/[^a-z0-9]/g, '') === k)) return err('Someone already suggested that. Give it a 👍 instead!');
    game.suggest.list.push({ id: rid(4), pid: p.pid, text, votes: [p.pid], at: now() });
    logEvent('question_suggested', { player: who(p), text });
    dirty = true; touchAll();
  });
  socket.on('suggestVote', ({ id } = {}) => {
    const p = P(); const x = p && game.suggest?.open && game.suggest.list.find(q => q.id === id); if (!x) return;
    x.votes = x.votes.includes(p.pid) ? x.votes.filter(v => v !== p.pid) : [...x.votes, p.pid];
    dirty = true; touchAll();
  });

  socket.on('thank', ({ nameId, absentName, text } = {}) => {
    const p = P(); if (!p || !rateOk(1500)) return;
    if (['reveal', 'results'].includes(game.phase)) return err('Thank-you notes are closed now');
    if (absentName) {                                       // someone on the company list who hasn't joined
      const nm = waitingNames().find(n => fold(n) === fold(absentName));
      if (!nm) return err('That person just joined: pick them from the list again');
      if (nm === rosterOf(p)) return err('Pick someone to thank');
      text = clean(text, 200); if (text.length < 5) return err('Write a few words of thanks');
      const sent = game.encounters.filter(e => e.kind === 'thanks' && e.from === p.pid);
      if (sent.length >= THANKS_MAX) return err(`You've sent all ${THANKS_MAX} thank-you notes`);
      if (sent.some(e => fold(noteTo(e)) === fold(nm))) return err(`You already thanked ${nm}`);
      const soon = byRosterName(nm);                        // joined, still answering the questions: delivered once they finish
      if (soon) { sendThanks(p, soon, text); return socket.emit('toast', { text: `💌 Saved! ${nm} gets it as soon as they finish their questions` }); }
      game.encounters.push({ eid: rid(4), kind: 'thanks', from: p.pid, to: null, toName: nm, absent: true, text: scrub(text), raw: text, at: now(), delivered: false });
      logEvent('thank_you_written', { from: who(p), to: { name: nm, joined: false }, text });
      dirty = true; touch(p.pid);
      return socket.emit('toast', { text: `💌 Saved! ${nm} isn't here yet: they'll get it on their phone if they join, and it will be on the Thank-You Wall` });
    }
    const to = byName(nameId);
    if (!to || to.pid === p.pid) return err('Pick someone to thank');
    text = clean(text, 200); if (text.length < 5) return err('Write a few words of thanks');
    const sent = game.encounters.filter(e => e.kind === 'thanks' && e.from === p.pid);
    if (sent.length >= THANKS_MAX) return err(`You've sent all ${THANKS_MAX} thank-you notes`);
    if (sent.some(e => fold(noteTo(e)) === fold(rosterOf(to)))) return err(`You already thanked ${to.realName}`);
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
  let voiceReports = 0;
  socket.on('screen:sound', ({ on } = {}) => { if (socket.rooms.has('screen')) { socket.data.sound = !!on; console.log('[screen] sound', on ? 'on' : 'OFF'); } });
  socket.on('screen:voice', ({ how, why, ctx, line } = {}) => { if (++voiceReports <= 50) console.warn('[screen voice]', ...[how, why, `sound=${ctx}`, line].map(x => clean(x, 160))); });
  socket.on('screen:hello', () => { socket.join('screen'); socket.emit('state', screenSnapshot()); });

  // ---------- host ----------
  socket.on('host:auth', ({ key } = {}) => {
    if (key !== HOST_KEY) return err('Wrong host key');
    isHost = true; socket.join('host'); socket.emit('host:ok'); socket.emit('host:state', hostSnapshot());
  });

  // 🎅 announcer voice: listen, choose, or design one. Answers through the callback.
  socket.on('host:voice', async ({ op, ...a } = {}, reply) => {
    if (typeof reply !== 'function') return;
    if (!isHost) return reply({ error: 'Not authorised' });
    if (!ttsStats.enabled) return reply({ error: 'Add ELEVENLABS_API_KEY on the server first' });
    try {
      if (op === 'mine') return reply({ voices: await myVoices() });
      if (op === 'search') return reply({ voices: await searchLibrary(a.text) });
      if (op === 'design') return reply({ previews: await designVoice(a.description || SANTA) });
      if (op === 'use') await chooseVoice(a); else if (op === 'save') await saveDesign(a.gid, a.description || SANTA); else if (op !== 'test') return reply({ error: 'Unknown request' });
      const url = await speak("Ho ho ho! Merry Christmas, everybody! I'm your announcer tonight, and this is going to be the JOLLIEST party at the North Pole!", '[laughs heartily] [excited]');
      reply(url ? { ok: true, url, voice: ttsStats.voice } : { error: ttsStats.lastError || 'Could not speak' });
      if (op !== 'test' && game.session) promoAudio().then(() => record(SING));          // get the intro and finale ready in the new voice
    } catch (e) { reply({ error: e.message }); }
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
    if (cmd === 'roster') {                                 // works before a session starts, too
      const { names, twice } = parseRoster(args.text);
      game.roster = names; dirty = true; writeJSON(ROSTER_FILE, names, true);
      io.emit('names:on', names.length > 0); touchAll();
      socket.emit('host:roster', { names, twice });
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
        if (game.phase === 'reveal' && game.reveal.index < game.reveal.order.length - 1) { game.reveal.index++; announceReveal(game.reveal.index); }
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
          const p = createPlayer(name, true); p.dossier = botDossier(game.options, QS()); p.dossierDone = true; ensureSim(p); added++;
          const others = ready().filter(q => q.pid !== p.pid);
          if (others.length && Math.random() < 0.35) sendThanks(p, others[Math.floor(Math.random() * others.length)],
            ['Thanks for helping me with the payroll release!', 'Thank you for covering my on-call shift', 'Thanks for always answering my silly questions', 'Thanks for the coffee runs ☕'][Math.floor(Math.random() * 4)]);
        }
        break;
      }
      case 'bots:remove': players().filter(p => p.bot).forEach(p => removePlayer(p.pid)); break;
      case 'kick': { const p = byName(args.nameId); if (p) removePlayer(p.pid); break; }
      case 'move': { const p = byName(args.nameId); if (p && !p.bot) p.moving = !p.moving; break; }
      case 'suggest:open':
        if (game.phase !== 'lobby') return fail('Question suggestions only work in the lobby, before the village opens');
        game.suggest = { open: true, list: [], picking: false, source: null };
        break;
      case 'suggest:close': game.suggest.open = false; break;
      case 'suggest:pick': {
        if (game.suggest?.picking) return fail('The AI is already choosing');
        game.suggest.open = false; game.suggest.picking = true;
        const g = game;
        pickQuestions(g.suggest.list.map(x => ({ text: x.text, votes: x.votes.length }))).then(({ picks, source }) => {
          if (game !== g) return;
          g.suggest.picking = false; g.suggest.source = source;
          g.qset = buildQuestionSet(picks);
          syncQuestions();
          for (const p of players()) if (!p.bot) { p.dossierDone = false; p.dossier = {}; p.revealed = {}; delete sim[p.pid]; } else p.dossier = botDossier(g.options, QS());
          openQuestions();
          logEvent('questions_picked', { source, questions: picks.map(x => x.q) });
          dirty = true; touchAll(); io.to('host').emit('host:state', hostSnapshot());
        });
        break;
      }
      case 'audio': {
        const a = game.audio;
        for (const k of ['music', 'voice', 'commentary', 'sing', 'wall']) if (typeof args[k] === 'boolean') a[k] = args[k];
        if (Number.isFinite(Number(args.volume))) a.volume = Math.max(0, Math.min(1, Number(args.volume)));
        syncAudio();
        break;
      }
      case 'promo': playPromo(); break;
      case 'questions:open':
        if (game.suggest?.open || game.suggest?.picking) return fail('Finish the question suggestions first: let the AI pick, or cancel');
        openQuestions(); break;
      case 'sing': singAt = 0; playSing(); break;
      case 'sing:stop': singAt = 0; io.to('screen').emit('sing', { stop: true }); break;
      case 'wall':
        if (args.on && !wallNotes().length) return fail('Nobody has written a thank-you note yet');
        wallAt = 0; showWall(!!args.on);
        break;
      case 'wall:download': {
        socket.emit('host:file', wallFile());
        return;
      }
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
    commentOn(before);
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
