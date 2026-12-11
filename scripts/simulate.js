// End-to-end rehearsal: N fake phones join over real websockets, fill dossiers,
// chat in interrogation rounds, guess, and a fake host drives every phase.
//
//   node scripts/simulate.js --url http://localhost:3000 --key HOSTKEY --players 50 --fast [--end] [--session "Rehearsal"]
// Starts a session if none is running. --end ends (and saves) the session afterwards.
//
// --fast shrinks all phases to seconds. Without it the script only joins players
// and keeps them chatting/guessing, so you can drive the game yourself from /host.
import { io } from 'socket.io-client';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const URL = arg('url', 'http://localhost:3000');
const KEY = arg('key', process.env.HOST_KEY || '');
const N = Number(arg('players', 50));
const FAST = process.argv.includes('--fast');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pick = a => a[Math.floor(Math.random() * a.length)];

const FIRST = ['Amanda', 'Brian', 'Carmen', 'David', 'Emily', 'Felix', 'Grace', 'Henry', 'Ines', 'Jason', 'Kelly', 'Lucas',
  'Megan', 'Nicole', 'Oscar', 'Patrick', 'Quinn', 'Rachel', 'Steven', 'Tiffany', 'Ursula', 'Vincent', 'Whitney', 'Xavier', 'Yolanda', 'Zachary'];
const LAST = ['Smith', 'Johnson', 'Williams', 'Brown', 'Garcia', 'Miller', 'Davis', 'Wilson', 'Anderson', 'Taylor'];
const ANS = ['Mac and cheese', 'Hiking in Colorado', 'Taylor Swift on loop', 'Yellowstone', 'Plays guitar', 'Astronaut', 'Two cats',
  'Grew up in Ohio', 'Always has a giant water bottle', 'The 3am launch night', 'calm, nerdy, kind', 'Sunday football'];

const stats = { joined: 0, dossier: 0, chats: 0, guesses: 0, locks: 0, asks: 0, answers: 0, gifts: 0, thanks: 0, thanksGot: 0, errors: [] };
const QS = ['Which department?', 'In the Voice Committee?', 'In the Leadership Team?', 'VIP expertise?', 'What do you eat every day?', 'Give me your best clue!', 'Is it Emily?'];
const phones = [];
let hostRef = null;

function phone(i) {
  const name = `${FIRST[i % FIRST.length]} ${LAST[Math.floor(i / FIRST.length) % LAST.length]}${i >= FIRST.length * LAST.length ? ' ' + i : ''}`;
  const s = io(URL, { transports: ['websocket'], forceNew: true });
  const st = { name, me: null, s };
  s.on('connect', () => s.emit('hello', { token: st.token }));
  s.on('needJoin', () => s.emit('join', { name }));
  s.on('joined', ({ token }) => { st.token = token; stats.joined++; });
  s.on('toast', t => { if (t.error) stats.errors.push(`${name}: ${t.text}`); });
  s.on('me', me => {
    const first = !st.me;
    st.me = me;
    if (!me.dossierDone && !me.waiting && !st.sentDossier) {
      st.sentDossier = true;
      const answers = Object.fromEntries(me.questions.map(q => [q.id, q.options ? pick(q.options) : pick(ANS)]));
      s.emit('dossier', { answers });
    }
    if (me.dossierDone && (first || !st.counted)) { st.counted = true; stats.dossier++; }
  });
  return st;
}

// periodic phone behaviour
setInterval(() => {
  for (const p of phones) {
    const me = p.me; if (!me?.dossierDone) continue;
    if (me.round && Math.random() < 0.15) { p.s.emit('chat', { text: pick(['Do you like BBQ?', 'Which floor do you sit on? 😏', 'I bet you love Coldplay', 'Hmm… suspicious']) }); stats.chats++; }
    if (!p.thanked && me.names.length > 5 && Math.random() < 0.05) { p.thanked = true; p.s.emit('thank', { nameId: pick(me.names).nameId, text: pick(['Thanks for fixing my build!', 'Thank you for the QA help on payroll', 'Thanks for the coffee breaks ☕']) }); stats.thanks++; }
    const askable = me.suspects.filter(x => x.asksLeft > 0);
    const waiting = me.caseFiles.some(f => f.kind === 'ask' && f.pending);
    if (askable.length && !waiting && ['village', 'interrogation', 'finalcall'].includes(me.phase) && Math.random() < 0.08) { p.s.emit('ask', { agentId: pick(askable).agentId, text: pick(QS) }); stats.asks++; }
    if (me.round && me.round.cluesLeft > 0 && Math.random() < 0.03) p.s.emit('clueCard', { agentId: me.round.partners[0].agentId });
    if (['village', 'interrogation', 'finalcall'].includes(me.phase)) {
      const open = me.suspects.filter(x => !x.guess && !x.locked);
      if (open.length && me.names.length && Math.random() < 0.1) { p.s.emit('guess', { agentId: open[0].agentId, nameId: pick(me.names).nameId }); stats.guesses++; }
      const unlocked = me.suspects.filter(x => x.guess && !x.locked);
      if (unlocked.length && Math.random() < 0.02) { p.s.emit('lock', { agentId: unlocked[0].agentId }); stats.locks++; }
    }
  }
}, 1000);

async function main() {
  // the host has to start a session before anyone can join
  const host = io(URL, { transports: ['websocket'] });
  hostRef = host;
  let hs = null;
  host.on('host:state', s => { hs = s; });
  host.on('toast', t => console.log('[host toast]', t.text));
  await new Promise(r => host.on('connect', r));
  host.emit('host:auth', { key: KEY });
  await sleep(600);
  if (!hs) { console.error('Host auth failed. Pass --key HOSTKEY'); process.exit(1); }
  if (!hs.session) { host.emit('host:cmd', { cmd: 'session:start', args: { name: arg('session', 'Rehearsal') } }); await sleep(800); }
  console.log(`Session: ${hs.session?.name} (${hs.dataDir}/sessions/${hs.session?.id})`);

  console.log(`Connecting ${N} phones to ${URL} …`);
  for (let i = 0; i < N; i++) { phones.push(phone(i)); await sleep(40); }
  await sleep(1000);
  console.log(`waiting room: ${phones.filter(p => p.me?.waiting).length} phones`);
  if (!process.argv.includes('--autopilot')) host.emit('host:cmd', { cmd: 'questions:open' });
  await sleep(2500);
  console.log(`joined=${stats.joined} dossiers=${stats.dossier}`);
  if (process.argv.includes('--autopilot')) {
    // whole show on fast timers: ~2.5 min
    host.emit('host:cmd', { cmd: 'autopilot:start', args: { minutes: { intro: 0.1, questions: 0.15, village1: 0.3, village2: 0.3, round: 0.3, village3: 0.5, finalcall: 0.3 } } });
    console.log('auto-pilot started');
    while (hs?.phase !== 'results') { await sleep(2000); process.stdout.write(`\r  phase=${hs?.phase} clue=${hs?.clueLevel} step=${hs?.autopilot?.step} reveal=${hs?.reveal?.index}   `); }
    console.log();
    await sleep(1500);
    return report(hs);
  }
  if (!FAST) { console.log('Phones are live. Drive the game from /host. Ctrl+C to stop.'); return; }

  const cmd = async (c, args = {}, wait = 0) => { console.log(`> ${c}`, Object.keys(args).length ? args : ''); host.emit('host:cmd', { cmd: c, args }); await sleep(wait); };

  await cmd('village', {}, 15000);
  await cmd('clue', { level: 2 });
  await cmd('round:start', { minutes: 1 }, 20000);
  await cmd('round:end', {}, 1000);
  await cmd('clue', { level: 3 }, 12000);
  await cmd('round:start', { minutes: 1 }, 15000);
  await cmd('finalcall', { minutes: 0.5 }, 32000);
  console.log('phase after final call:', hs?.phase);
  for (let i = 0; i < 5; i++) await cmd('reveal:next', {}, 300);
  await cmd('results', {}, 1500);

  return report(hs, cmd);
}

async function report(hs, cmd) {
  const r = phones.map(p => p.me?.results).filter(Boolean);
  const files = phones.flatMap(p => p.me?.caseFiles || []);
  stats.answers = files.filter(f => f.kind === 'ask' && !f.pending).length;
  stats.gifts = files.filter(f => f.kind === 'gift').length;
  stats.thanksGot = files.filter(f => f.kind === 'thanks').length;
  const llm = hs?.llm;
  console.log('\n===== REHEARSAL REPORT =====');
  console.log(`phones joined ${stats.joined}/${N}, dossiers ${stats.dossier}`);
  console.log(`agent conversations ${hs?.encounters}, chat msgs sent ${stats.chats}, guesses ${stats.guesses}, locks ${stats.locks}`);
  console.log(`questions asked ${stats.asks}, answers received ${stats.answers}, golden clues ${stats.gifts}, thank-you notes sent ${stats.thanks} / received ${stats.thanksGot}`);
  const qa = files.find(f => f.kind === 'ask' && !f.pending); if (qa) console.log('sample Q&A:', qa.lines.map(l => l.text).join('  →  '));
  console.log(`LLM: ${llm?.enabled ? llm.model : 'offline'} calls=${llm?.calls} ok=${llm?.ok} failed=${llm?.failed} fallback=${llm?.fallback} avg=${llm?.avgMs}ms ${llm?.lastError || ''}`);
  console.log(`phones with results: ${r.length}`);
  const top = [...r].sort((a, b) => a.rank - b.rank).slice(0, 3);
  top.forEach(x => console.log(`  #${x.rank} ${x.realName} score=${x.score} correct=${x.correct} wrong=${x.wrong} stealth=${x.stealth}`));
  console.log('awards:', (r[0]?.awards || []).map(a => `${a.title}: ${a.who.join(' & ')}`).join(' | '));
  const sample = phones.find(p => p.me?.caseFiles?.length)?.me.caseFiles[0];
  if (sample) console.log('sample case file:', JSON.stringify(sample.lines.slice(0, 3)));
  if (process.argv.includes('--end')) { hostRef.emit('host:cmd', { cmd: 'session:end', args: {} }); await sleep(1500); console.log('session ended and saved'); }
  const errs = [...new Set(stats.errors)];
  console.log(`errors (${errs.length}):`, errs.slice(0, 8));
  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
