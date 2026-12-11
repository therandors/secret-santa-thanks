// 📈 Market Mayhem — Day 2 game: a live stock market for the whole room.
// Everyone trades shares of silly companies; prices move with the crowd's orders and breaking news.
// Mounted on the main server: phones /market · big screen /market/screen · host /market/host · socket namespace /market
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { generateJSON, llmEnabled, llmStats } from './llm.js';

const rid = (n = 6) => crypto.randomBytes(n).toString('hex');
const now = () => Date.now();
const rand = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
const money = x => Math.round(x * 100) / 100;
const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

const START_CASH = 1000;
const START_PRICE = 10;
const SPREAD = 0.006;           // 0.6% round-trip cost so instant buy→sell never prints money
const MIN_PRICE = 0.5;
const MAX_TRADE = 500;          // shares per click
const COLORS = ['#ff595e', '#ffca3a', '#8ac926', '#1982c4', '#6a4c93', '#f15bb5', '#00bbf9', '#fb8500', '#06d6a0'];

const FALLBACK_COMPANIES = [
  { name: 'Cloud Llama Airlines', ticker: 'LLMA', emoji: '🦙', slogan: 'Fluffy flights, mostly on time' },
  { name: 'Infinite Stapler Corp', ticker: 'STPL', emoji: '📎', slogan: 'The last stapler you will ever lose' },
  { name: 'Bean There Coffee Robots', ticker: 'BEAN', emoji: '☕', slogan: 'Espresso, but make it autonomous' },
  { name: 'Sock Puppet Social', ticker: 'SOCK', emoji: '🧦', slogan: 'The social network for socks' },
  { name: 'Turbo Turtle Delivery', ticker: 'TRTL', emoji: '🐢', slogan: 'Slow and steady, now with jet packs' },
  { name: 'Snack Overflow', ticker: 'SNAK', emoji: '🍿', slogan: 'Snacks, compiled for developers' },
  { name: 'Polar Bear Pizza', ticker: 'PBPZ', emoji: '🐻‍❄️', slogan: 'Delivered frozen. On purpose.' },
  { name: 'Quantum Toaster Labs', ticker: 'TOST', emoji: '🍞', slogan: 'Toast in every universe at once' },
  { name: 'Reindeer Rideshare', ticker: 'DEER', emoji: '🦌', slogan: 'Antlers up, prices down' },
  { name: 'Glitter Bomb Logistics', ticker: 'GLTR', emoji: '✨', slogan: 'You will never get it out of your carpet' },
];
const FALLBACK_IPO = { name: 'Rocket Mittens', ticker: 'MITN', emoji: '🧤', slogan: 'Warm hands at the speed of light' };
const FALLBACK_NEWS = {
  up: ['{name} lands a deal to supply Santa\'s backup sleigh fleet!', '{name} reports record-breaking holiday sales', 'A famous pop star was spotted using {name}', '{name} wins "Most Innovative Company" for the third year running', 'Analysts upgrade {name} to "Absolutely Buy"'],
  down: ['{name} recalls 2 million products for being "too enthusiastic"', '{name} CEO caught napping during an investor call', '{name} servers crash on its biggest sales day', 'Regulators open an investigation into {name}\'s suspicious glitter', 'Key {name} supplier runs out of everything'],
  maybe: ['{name} CEO spotted at the zoo… taking notes', 'Mysterious trucks seen outside {name} headquarters', '{name} promises "big changes" coming very soon', 'Rumor: {name} is talking to a "very large" partner'],
};

export function attachMarket({ io: rootIo, hostKey, dataDir, publicUrl }) {
  const io = rootIo.of('/market');
  const ROOT = path.join(dataDir, 'market');
  const gameDir = id => path.join(ROOT, 'games', id);
  const CURRENT = path.join(ROOT, 'current.json');
  const readJSON = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
  const writeJSON = (f, o, pretty) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', JSON.stringify(o, null, pretty ? 2 : 0)); fs.renameSync(f + '.tmp', f); };

  // ------------------------------------------------------------------ state
  let mk = null;                     // the running game (null = none)
  let replay = null;                 // a past game's results shown on the big screen
  let dirty = false;
  let logStream = null;
  const online = {};                 // pid → open sockets
  const log = (type, data = {}) => logStream?.write(JSON.stringify({ t: new Date().toISOString(), type, ...data }) + '\n');
  const openLog = () => { logStream?.end(); logStream = mk ? fs.createWriteStream(path.join(gameDir(mk.id), 'log.jsonl'), { flags: 'a' }) : null; };
  (() => { const cur = readJSON(CURRENT); const g = cur && readJSON(path.join(gameDir(cur.id), 'state.json')); if (g && !g.endedAt) { mk = g; mk.paused = mk.phase === 'open' ? true : mk.paused; console.log(`[market] resumed "${mk.name}" (paused)`); } })();
  openLog();
  setInterval(() => { if (dirty && mk) { dirty = false; writeJSON(path.join(gameDir(mk.id), 'state.json'), mk); } }, 3000);

  let pastCache = [];
  function refreshPast() {
    try { pastCache = fs.readdirSync(path.join(ROOT, 'games')).map(id => readJSON(path.join(gameDir(id), 'meta.json'))).filter(Boolean).sort((a, b) => b.startedAt - a.startedAt).slice(0, 20); }
    catch { pastCache = []; }
  }
  refreshPast();

  const players = () => mk ? Object.values(mk.players) : [];
  const listed = () => mk ? mk.companies.filter(c => c.listed) : [];
  const co = t => mk?.companies.find(c => c.ticker === t && c.listed);
  const impactK = () => 1.1 / (Math.max(players().length, 5) * 100);   // crowd moves prices; one person barely does
  const worth = p => money(p.cash + Object.entries(p.holdings).reduce((s, [t, h]) => s + h.shares * (co(t)?.price ?? 0), 0));
  const trading = () => mk && mk.phase === 'open' && !mk.paused && now() > (mk.freezeUntil || 0);

  // ------------------------------------------------------------------ AI content (with fallbacks)
  const CO_SCHEMA = { type: 'object', properties: { companies: { type: 'array', items: { type: 'object', properties: {
    name: { type: 'string' }, ticker: { type: 'string' }, emoji: { type: 'string' }, slogan: { type: 'string' } }, required: ['name', 'ticker', 'emoji', 'slogan'] } } }, required: ['companies'] };
  async function inventCompanies(n) {
    try {
      const d = await generateJSON('You invent funny, family-friendly fictional companies for an office Christmas party stock-trading game in the United States, where people trade with cookies. American English. Never use real company, brand or people names.',
        `Invent ${n} different fictional companies. Each: a short funny name (2-4 words), a unique 4-letter uppercase ticker, one emoji, and a one-line slogan under 45 characters. Make them silly and varied (travel, food, tech, pets, office supplies, holidays…).`, CO_SCHEMA);
      const seen = new Set(); const out = [];
      for (const c of d.companies || []) {
        const ticker = clean(c.ticker, 5).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
        if (ticker.length < 3 || seen.has(ticker)) continue;
        seen.add(ticker); out.push({ name: clean(c.name, 32), ticker, emoji: clean(c.emoji, 4) || '🏢', slogan: clean(c.slogan, 60) });
      }
      if (out.length >= n) return out.slice(0, n);
    } catch {}
    return shuffle([...FALLBACK_COMPANIES]).slice(0, n);
  }
  const NEWS_SCHEMA = { type: 'object', properties: { headline: { type: 'string' } }, required: ['headline'] };
  async function writeHeadline(c, dir, mag) {
    const tone = dir > 0 ? (mag > 0.2 ? 'very good news' : 'good news') : (mag > 0.2 ? 'very bad news' : 'bad news');
    try {
      const d = await generateJSON('You write funny, family-friendly breaking-news headlines for a fake stock market game at an American office party. One headline, under 90 characters, no emojis, no real people or brands. Keep bad news silly and harmless: never layoffs, pay, injuries, crime, politics or real disasters.',
        `Company: ${c.name} ("${c.slogan}"). Write a headline that is clearly ${tone} for its stock price, but make it a little silly.`, NEWS_SCHEMA, 12000);
      const h = clean(d.headline, 110); if (h.length > 10) return h;
    } catch {}
    return pick(FALLBACK_NEWS[dir > 0 ? 'up' : 'down']).replace('{name}', c.name);
  }

  function newCompany(base, i) {
    return { ...base, price: START_PRICE, base: START_PRICE, flow: 1, open: START_PRICE, target: null, listed: true, color: COLORS[i % COLORS.length], hist: [START_PRICE], listedAt: now() };
  }

  // ------------------------------------------------------------------ timeline
  // Built when trading opens. Times are absolute ms; pausing shifts everything that's left.
  function buildTimeline(min) {
    const t0 = now(), M = 60000, ev = [];
    const r1 = min.r1 * M, r2 = min.r2 * M, r3 = min.r3 * M;
    ev.push({ at: t0, type: 'round', n: 1 });
    for (let t = 75000; t < r1 - 20000; t += 80000) ev.push({ at: t0 + t, type: 'news', mag: [0.08, 0.16] });
    ev.push({ at: t0 + r1, type: 'round', n: 2 });
    ev.push({ at: t0 + r1 + 20000, type: 'ipo' });
    for (let t = r1 + 70000; t < r1 + r2 - 15000; t += 70000) ev.push({ at: t0 + t, type: 'news', mag: [0.12, 0.25], tip: true });
    const s3 = r1 + r2;
    ev.push({ at: t0 + s3, type: 'round', n: 3 });
    ev.push({ at: t0 + s3 + Math.min(60000, r3 * 0.15), type: 'crash' });
    for (let t = s3 + 100000; t < s3 + r3 - 90000; t += 60000) ev.push({ at: t0 + t, type: 'news', mag: [0.15, 0.32], tip: true });
    ev.push({ at: t0 + s3 + r3 * 0.6, type: 'dividend' });
    ev.push({ at: t0 + s3 + r3 - 75000, type: 'freeze' });
    ev.push({ at: t0 + s3 + r3 - 45000, type: 'news', mag: [0.25, 0.4], big: true });
    ev.push({ at: t0 + s3 + r3, type: 'bell' });
    ev.sort((a, b) => a.at - b.at);
    // decide every news story up front (so insider tips can point at it) — tips go out 60 s early
    for (const e of ev.filter(x => x.type === 'news')) {
      e.dir = Math.random() < 0.6 ? 1 : -1;            // a little more good news than bad, so investing pays on average
      e.mag = rand(e.mag[0], e.mag[1]);
      e.ticker = null;             // chosen when it fires (IPO company may exist by then) unless a tip needs it
      e.nid = rid(3);
      if (e.tip) ev.push({ at: e.at - 60000, type: 'tip', nid: e.nid });
    }
    ev.sort((a, b) => a.at - b.at);
    return ev;
  }
  const pendingH = new Map();   // news id → Promise<headline> (not saved; rebuilt after a restart)
  const LABEL = { round: e => `Round ${e.n}`, news: e => (e.big ? 'Big breaking news' : 'Breaking news'), tip: () => 'Insider tips', ipo: () => 'IPO 🚀', crash: () => 'Market crash 💥', dividend: () => 'Dividend day 🎁', freeze: () => 'Trading freeze 🔒', bell: () => 'Final bell 🔔' };

  function fire(e) {
    e.done = true;
    const t = now();
    if (e.type === 'round') {
      mk.round = e.n;
      const next = mk.timeline.find(x => x.type === 'round' && x.n === e.n + 1) || mk.timeline.find(x => x.type === 'bell');
      mk.roundEndsAt = next?.at || null;
      broadcastEvent({ type: 'round', n: e.n }); log('round', { n: e.n });
    } else if (e.type === 'tip') {
      const n = mk.timeline.find(x => x.type === 'news' && x.nid === e.nid); if (!n || n.done) return;
      if (!n.ticker || !co(n.ticker)) n.ticker = pick(listed()).ticker;
      const c = co(n.ticker); if (!c) return;
      const who = shuffle(players()).slice(0, Math.max(1, Math.round(players().length * 0.18)));
      for (const p of who) {
        const truthful = Math.random() < 0.7, dir = truthful ? n.dir : -n.dir;
        const text = `🤫 Psst… big news about ${c.emoji} ${c.name} in about a minute. Word is it's ${dir > 0 ? 'GOOD 📈' : 'BAD 📉'}.`;
        p.tips.push({ t, ticker: c.ticker, text, truthful });
        touch(p.pid);
        io.to('p:' + p.pid).emit('mk:tip', { text });
      }
      log('tips', { ticker: c.ticker, to: who.length, dir: n.dir });
      prefetchHeadline(n);
    } else if (e.type === 'news') {
      if (!e.ticker || !co(e.ticker)) e.ticker = pick(listed()).ticker;
      const c = co(e.ticker);
      const go = headline => {
        c.target = Math.max(MIN_PRICE, c.base * (1 + e.dir * e.mag));
        addNews({ kind: 'news', ticker: c.ticker, headline, dir: e.dir, big: !!e.big });
      };
      if (e.headline) go(e.headline);
      else { prefetchHeadline(e); pendingH.get(e.nid).then(go); }
    } else if (e.type === 'ipo') {
      const base = mk.ipo || FALLBACK_IPO;
      if (mk.companies.some(c => c.ticker === base.ticker)) return;
      const c = newCompany(base, mk.companies.length); c.price = c.base = c.open = 8; c.hist = [8];
      mk.companies.push(c);
      addNews({ kind: 'ipo', ticker: c.ticker, headline: `🚀 IPO! ${c.name} (${c.ticker}) starts trading at 8 🍪 a share. "${c.slogan}"`, dir: 1 });
    } else if (e.type === 'crash') {
      for (const c of listed()) c.target = Math.max(MIN_PRICE, c.base * 0.75);
      addNews({ kind: 'crash', headline: '💥 MARKET CRASH! Panic on North Pole Street: everything is falling 25%! Bargain hunters, get ready…', dir: -1 });
    } else if (e.type === 'dividend') {
      let paid = 0;
      for (const p of players()) {
        let d = 0;
        for (const [tk, h] of Object.entries(p.holdings)) { const c = co(tk); if (c && h.shares > 0) d += h.shares * c.price * 0.05; }
        if (d > 0) { p.cash = money(p.cash + d); p.dividends = money((p.dividends || 0) + d); paid += d; touch(p.pid); }
      }
      addNews({ kind: 'dividend', headline: `🎁 DIVIDEND DAY! Every shareholder gets 5% of their shares' value in fresh cookies (${Math.round(paid).toLocaleString()} 🍪 handed out)`, dir: 1 });
    } else if (e.type === 'freeze') {
      mk.freezeUntil = t + 30000;
      addNews({ kind: 'freeze', headline: '🔒 TRADING FREEZE! No trades for 30 seconds… something BIG is coming.', dir: 0 });
    } else if (e.type === 'bell') {
      finalBell();
    }
    dirty = true;
  }
  function prefetchHeadline(e) {
    e.nid ??= rid(3);
    if (pendingH.has(e.nid) || e.headline) return;
    if (!e.ticker || !co(e.ticker)) e.ticker = pick(listed()).ticker;
    const c = co(e.ticker);
    pendingH.set(e.nid, writeHeadline(c, e.dir, e.mag).then(h => { e.headline = h; return h; }));
  }
  function addNews(n) {
    const item = { id: rid(3), t: now(), round: mk.round, ...n };
    mk.news.push(item);
    if (mk.news.length > 200) mk.news.shift();
    log('news', item);
    broadcastEvent({ type: n.kind, news: item });
    for (const p of players()) touch(p.pid);
  }
  function broadcastEvent(ev) { io.to('screen').emit('mk:event', ev); io.to('players').emit('mk:event', ev); }

  function finalBell() {
    mk.phase = 'closed'; mk.paused = false; mk.roundEndsAt = null;
    for (const c of listed()) c.target = null;
    computeResults();
    // every share is turned into cookies at the closing price; profit = what you can share
    for (const p of players()) {
      p.cash = worth(p);
      for (const h of Object.values(p.holdings)) { h.shares = 0; h.cost = 0; }
      p.bellCookies = p.cash;
      p.profit = money(Math.max(0, p.cash - START_CASH));
      p.given = 0; p.received = 0;
    }
    broadcastEvent({ type: 'bell' }); log('bell');
    touchAll();
  }

  // ------------------------------------------------------------------ prices tick
  setInterval(() => {
    if (!mk || mk.phase !== 'open' || mk.paused) return;
    const t = now();
    // fire due events
    for (const e of mk.timeline) if (!e.done && e.at <= t) { fire(e); if (mk.phase !== 'open') break; }
    // keep upcoming headlines ready 30 s ahead
    for (const e of mk.timeline) if (!e.done && e.type === 'news' && e.at - t < 30000 && !e.headline && !pendingH.has(e.nid)) prefetchHeadline(e);
    for (const c of listed()) {
      c.base ??= c.price; c.flow ??= 1;
      if (c.target != null) {                                   // news: base value glides to its new level (~20 s)
        c.base += (c.target - c.base) * 0.11;
        if (Math.abs(c.target - c.base) / c.target < 0.01) c.target = null;
      }
      c.base = Math.max(MIN_PRICE, c.base * (1 + 0.0003 + gauss() * 0.0045));   // gentle upward drift + noise
      c.flow = 1 + (c.flow - 1) * 0.977;                         // crowd pressure fades (half-life ~30 s)
      c.price = Math.max(MIN_PRICE, c.base * c.flow);
    }
    mk.tick = (mk.tick || 0) + 1;
    if (mk.tick % 3 === 0) for (const c of listed()) { c.hist.push(money(c.price)); if (c.hist.length > 700) c.hist.splice(0, c.hist.length - 700); }
    // bots
    for (const p of players()) if (p.bot && Math.random() < 0.08) botTrade(p);
    dirty = true;
  }, 1000);

  // ------------------------------------------------------------------ trading
  function trade(p, ticker, side, n) {
    const c = co(ticker);
    if (!c) return 'Unknown company';
    if (mk.phase !== 'open') return 'The market is closed';
    if (mk.paused) return 'Trading is paused';
    if (now() < (mk.freezeUntil || 0)) return '🔒 Trading is frozen!';
    n = Math.floor(Number(n)); if (!(n > 0)) return 'Pick an amount';
    n = Math.min(n, MAX_TRADE);
    const k = impactK(), h = (p.holdings[ticker] ??= { shares: 0, cost: 0 });
    if (side === 'buy') {
      // shrink the order until it's affordable
      let cost;
      for (; n > 0; n = Math.floor(n * 0.9)) {
        const p1 = c.price * Math.exp(k * n);
        cost = n * (c.price + p1) / 2 * (1 + SPREAD / 2);
        if (cost <= p.cash + 0.001) break;
      }
      if (n <= 0) return 'Not enough cookies 🍪';
      c.flow *= Math.exp(k * n);
      c.price = Math.max(MIN_PRICE, c.base * c.flow);
      p.cash = money(p.cash - cost);
      h.cost = money(h.cost + cost); h.shares += n;
      p.firstBuy ??= {}; p.firstBuy[ticker] ??= now();
      record(p, { side, ticker, n, price: money(cost / n), total: money(cost) });
    } else {
      n = Math.min(n, h.shares);
      if (n <= 0) return `You don't own any ${ticker}`;
      const before = c.price;
      const p1 = Math.max(MIN_PRICE, before * Math.exp(-k * n));
      const proceeds = n * (before + p1) / 2 * (1 - SPREAD / 2);
      const basis = h.shares ? h.cost * (n / h.shares) : 0;
      const profit = money(proceeds - basis);
      c.flow *= Math.exp(-k * n);
      c.price = Math.max(MIN_PRICE, c.base * c.flow);
      p.cash = money(p.cash + proceeds);
      h.shares -= n; h.cost = money(h.cost - basis); if (h.shares === 0) h.cost = 0;
      p.sold ??= {}; p.sold[ticker] = true;
      if (!p.best || profit > p.best.profit) p.best = { profit, ticker };
      if (!p.worst || profit < p.worst.profit) p.worst = { profit, ticker };
      record(p, { side, ticker, n, price: money(proceeds / n), total: money(proceeds), profit });
    }
    return null;
  }
  function record(p, tr) {
    tr.t = now(); p.trades.push(tr); if (p.trades.length > 60) p.trades.shift();
    p.tradeCount = (p.tradeCount || 0) + 1;
    if (p.tips.some(tp => tp.ticker === tr.ticker && tr.t - tp.t < 90000)) p.tipTrades = (p.tipTrades || 0) + 1;
    mk.stats.trades++; mk.stats.volume = money(mk.stats.volume + tr.total);
    log('trade', { who: p.name, ...tr });
    dirty = true; touch(p.pid);
  }
  function botTrade(p) {
    const cs = listed(); if (!cs.length) return;
    const recent = mk.news.at(-1);
    let c = pick(cs), side = Math.random() < 0.55 ? 'buy' : 'sell';
    if (recent && recent.ticker && now() - recent.t < 15000 && Math.random() < 0.6) { c = co(recent.ticker) || c; side = recent.dir > 0 ? 'buy' : 'sell'; }
    const tip = p.tips.at(-1); if (tip && now() - tip.t < 50000 && Math.random() < 0.5) { c = co(tip.ticker) || c; side = /GOOD/.test(tip.text) ? 'buy' : 'sell'; }
    const owned = p.holdings[c.ticker]?.shares || 0;
    if (side === 'sell' && !owned) side = 'buy';
    const n = side === 'buy' ? Math.ceil(rand(0.05, 0.35) * p.cash / c.price) : Math.ceil(owned * rand(0.3, 1));
    if (n > 0) trade(p, c.ticker, side, n);
  }

  // ------------------------------------------------------------------ results
  function computeResults() {
    const rows = players().map(p => ({ pid: p.pid, name: p.name, worth: worth(p), cash: p.cash, trades: p.tradeCount || 0, bot: p.bot }))
      .sort((a, b) => b.worth - a.worth);
    rows.forEach((r, i) => { r.rank = i + 1; r.profitPct = Math.round((r.worth / START_CASH - 1) * 1000) / 10; });
    const awards = [];
    const medals = ['🥇', '🥈', '🥉'];
    rows.slice(0, 3).forEach((r, i) => awards.push({ emoji: medals[i], title: ['Top Trader', 'Runner-Up', 'Third Place'][i], who: [r.name], text: `${Math.round(r.worth).toLocaleString()} 🍪 (${r.profitPct >= 0 ? '+' : ''}${r.profitPct}%)`, winner: i + 1 }));
    const ps = players();
    const wolf = ps.filter(p => p.best?.profit > 0).sort((a, b) => b.best.profit - a.best.profit)[0];
    if (wolf) awards.push({ emoji: '🐺', title: 'Wolf of North Pole Street', who: [wolf.name], text: `best single trade: +${Math.round(wolf.best.profit)} 🍪 on ${wolf.best.ticker}` });
    let diamond = null;
    for (const p of ps) for (const [t, at] of Object.entries(p.firstBuy || {})) if (!p.sold?.[t] && p.holdings[t]?.shares > 0 && (!diamond || at < diamond.at)) diamond = { at, name: p.name, t };
    if (diamond) awards.push({ emoji: '💎', title: 'Diamond Hands', who: [diamond.name], text: `held ${diamond.t} from the first buy to the final bell` });
    const rumor = ps.filter(p => p.tipTrades >= 2).sort((a, b) => b.tipTrades - a.tipTrades)[0];
    if (rumor) awards.push({ emoji: '🗞️', title: 'Rumor Mill', who: [rumor.name], text: `${rumor.tipTrades} trades right after insider tips` });
    const busy = [...ps].sort((a, b) => (b.tradeCount || 0) - (a.tradeCount || 0))[0];
    if (busy?.tradeCount) awards.push({ emoji: '⚡', title: 'Fastest Fingers', who: [busy.name], text: `${busy.tradeCount} trades` });
    const oops = ps.filter(p => p.worst?.profit < 0).sort((a, b) => a.worst.profit - b.worst.profit)[0];
    if (oops) awards.push({ emoji: '📉', title: 'Buy High, Sell Low', who: [oops.name], text: `worst trade: −${Math.round(-oops.worst.profit)} 🍪 on ${oops.worst.ticker}` });
    mk.results = { leaderboard: rows, awards, at: now(), companies: mk.companies.map(c => ({ ticker: c.ticker, name: c.name, emoji: c.emoji, open: c.open, close: money(c.price) })) };
  }

  // ------------------------------------------------------------------ 🎁 share the joy + 🫙 ESOP cookie trust
  // ESOP spirit: everything you won above the starting 1,000 🍪 is shared, first as personal gifts
  // you choose, then whatever is left goes into the "ESOP Cookie Trust" and is split among everyone.
  const giftable = p => money(Math.max(0, (p.profit || 0) - (p.given || 0)));
  function gift(from, to, amount, msg) {
    if (mk.phase !== 'sharing') return 'Gifting is not open right now';
    if (!to || to === from) return 'Pick a colleague';
    amount = Math.floor(Number(amount));
    if (!(amount > 0)) return 'Pick how many cookies';
    const can = giftable(from);
    if (can < 1) return 'You have no extra cookies to share (only winnings above 1,000 🍪 can be gifted)';
    amount = Math.min(amount, Math.floor(can));
    from.cash = money(from.cash - amount); from.given = money((from.given || 0) + amount);
    to.cash = money(to.cash + amount); to.received = money((to.received || 0) + amount);
    const g = { id: rid(3), t: now(), from: from.name, to: to.name, amount, msg: clean(msg, 80) };
    mk.gifts.push(g); if (mk.gifts.length > 400) mk.gifts.shift();
    log('gift', g);
    io.to('screen').emit('mk:gift', g);
    io.to('p:' + to.pid).emit('mk:gifted', g);
    touch(from.pid); touch(to.pid); dirty = true;
    return null;
  }
  function startSharing(minutes) {
    mk.phase = 'sharing';
    mk.sharingEndsAt = now() + Math.max(0.5, Math.min(10, minutes || 2)) * 60000;
    mk.gifts ??= [];
    broadcastEvent({ type: 'sharing' }); log('sharing');
    // rehearsal bots share some of their winnings
    for (const p of players().filter(x => x.bot && giftable(x) >= 5)) {
      const others = players().filter(o => o !== p);
      for (let k = 0; k < 1 + Math.floor(Math.random() * 3); k++) setTimeout(() => {
        if (mk?.phase === 'sharing' && giftable(p) >= 1) gift(p, pick(others), Math.ceil(giftable(p) * rand(0.2, 0.6)), pick(['Merry Christmas! 🎄', 'Thanks for a great year!', 'Cookies for my favorite coworker 🍪', '']));
      }, rand(3000, 40000));
    }
  }
  function pourJar() {
    if (mk.phase === 'jar') return;
    const ps = players();
    let total = 0;
    for (const p of ps) { const c = giftable(p); p.jarIn = c; p.cash = money(p.cash - c); total += c; }
    const share = ps.length ? money(total / ps.length) : 0;
    for (const p of ps) { p.jarOut = share; p.cash = money(p.cash + share); p.finalCookies = p.cash; }
    mk.jar = { total: money(total), share, people: ps.length, givers: ps.filter(p => p.jarIn > 0).length };
    mk.phase = 'jar';
    // sharing awards + final cookies on the results
    const most = (k) => [...ps].sort((a, b) => (b[k] || 0) - (a[k] || 0))[0];
    const gen = most('given'), got = most('received');
    if (gen?.given > 0) mk.results.awards.push({ emoji: '💝', title: 'Most Generous', who: [gen.name], text: `gifted ${Math.round(gen.given).toLocaleString()} 🍪 to fellow employee-owners` });
    if (got?.received > 0) mk.results.awards.push({ emoji: '🎁', title: 'Most Gifted', who: [got.name], text: `received ${Math.round(got.received).toLocaleString()} 🍪 from fellow employee-owners` });
    for (const r of mk.results.leaderboard) { const p = mk.players[r.pid]; if (p) Object.assign(r, { given: p.given || 0, received: p.received || 0, jarIn: p.jarIn || 0, jarOut: share, finalCookies: p.finalCookies }); }
    mk.results.jar = mk.jar;
    log('jar', mk.jar);
    broadcastEvent({ type: 'jar', jar: mk.jar });
    touchAll(); dirty = true;
  }
  // the gifting window closes by itself, then the jar pours
  setInterval(() => { if (mk?.phase === 'sharing' && now() > mk.sharingEndsAt) { pourJar(); } }, 1000);

  // ------------------------------------------------------------------ snapshots
  const chg = c => Math.round((c.price / c.open - 1) * 1000) / 10;
  function rankMap() {
    const r = players().map(p => [p.pid, worth(p)]).sort((a, b) => b[1] - a[1]);
    return new Map(r.map(([pid], i) => [pid, i + 1]));
  }
  function screenSnapshot() {
    if (!mk) return { phase: 'none', now: now(), publicUrl, past: replay ? replay : undefined };
    const ps = players().map(p => ({ name: p.name, worth: worth(p) })).sort((a, b) => b.worth - a.worth);
    return {
      phase: mk.phase, paused: !!mk.paused, name: mk.name, round: mk.round, roundEndsAt: mk.roundEndsAt, freezeUntil: mk.freezeUntil, now: now(),
      publicUrl, joined: ps.length, stats: mk.stats,
      companies: listed().map(c => ({ ticker: c.ticker, name: c.name, emoji: c.emoji, slogan: c.slogan, color: c.color, price: money(c.price), open: c.open, chg: chg(c), hist: [...c.hist, money(c.price)] })),
      top: ps.slice(0, 10),
      news: mk.news.slice(-14),
      results: ['results', 'sharing', 'jar'].includes(mk.phase) && mk.results ? { leaderboard: mk.results.leaderboard.slice(0, 10).map(({ pid, ...r }) => r), awards: mk.results.awards } : undefined,
      sharing: ['sharing', 'jar'].includes(mk.phase) ? { endsAt: mk.sharingEndsAt, gifts: (mk.gifts || []).slice(-12), totalGifted: Math.round((mk.gifts || []).reduce((s, g) => s + g.amount, 0)),
        givers: new Set((mk.gifts || []).map(g => g.from)).size, pot: Math.round(players().reduce((s, p) => s + giftable(p), 0)), people: players().length, jar: mk.jar || null } : undefined,
    };
  }
  function pricesSnapshot() {
    return { phase: mk?.phase || 'none', paused: !!mk?.paused, round: mk?.round || 0, roundEndsAt: mk?.roundEndsAt, freezeUntil: mk?.freezeUntil, now: now(),
      companies: listed().map(c => ({ ticker: c.ticker, name: c.name, emoji: c.emoji, slogan: c.slogan, color: c.color, price: money(c.price), chg: chg(c), spark: [...c.hist.slice(-40), money(c.price)] })) };
  }
  function meSnapshot(p, ranks) {
    const hold = Object.entries(p.holdings).filter(([, h]) => h.shares > 0).map(([t, h]) => ({ ticker: t, shares: h.shares, cost: h.cost, value: money(h.shares * (co(t)?.price ?? 0)) }));
    const mine = mk.results?.leaderboard.find(r => r.pid === p.pid);
    const sharing = ['sharing', 'jar'].includes(mk.phase);
    return {
      share: sharing ? { endsAt: mk.sharingEndsAt, giftable: giftable(p), profit: p.profit || 0, given: p.given || 0, received: p.received || 0,
        sent: (mk.gifts || []).filter(g => g.from === p.name).slice(-20), got: (mk.gifts || []).filter(g => g.to === p.name).slice(-20),
        names: mk.phase === 'sharing' ? players().filter(o => o !== p).map(o => ({ gid: (o.gid ??= rid(4)), name: o.name })).sort((a, b) => a.name.localeCompare(b.name)) : [],
        jar: mk.jar || null, jarIn: p.jarIn ?? null, finalCookies: p.finalCookies ?? null } : null,
      name: p.name, cash: p.cash, worth: worth(p), rank: ranks.get(p.pid), total: players().length, holdings: hold,
      tips: p.tips.slice(-10).map(({ t, text }) => ({ t, text })), trades: p.trades.slice(-25), dividends: p.dividends || 0,
      news: mk.news.slice(-30), phase: mk.phase, gameName: mk.name, startCash: START_CASH, maxTrade: MAX_TRADE,
      results: ['results', 'sharing', 'jar'].includes(mk.phase) && mine ? { ...mine, pid: undefined, awards: mk.results.awards } : null,
    };
  }
  function hostSnapshot() {
    const t = now();
    return {
      game: mk && { id: mk.id, name: mk.name, phase: mk.phase, paused: !!mk.paused, round: mk.round, roundEndsAt: mk.roundEndsAt, stats: mk.stats, sharingEndsAt: mk.sharingEndsAt, jar: mk.jar || null,
        gifted: Math.round((mk.gifts || []).reduce((s, g) => s + g.amount, 0)),
        players: players().map(p => ({ name: p.name, worth: worth(p), trades: p.tradeCount || 0, bot: p.bot, online: p.bot || (online[p.pid] || 0) > 0 })).sort((a, b) => b.worth - a.worth),
        next: mk.timeline?.filter(e => !e.done && e.type !== 'tip').slice(0, 6).map(e => ({ label: LABEL[e.type](e), in: Math.max(0, Math.round((e.at - t) / 1000)) })) || [],
        companies: listed().map(c => ({ ticker: c.ticker, name: c.name, emoji: c.emoji, price: money(c.price), chg: chg(c) })) },
      llm: llmStats, past: pastCache, replaying: replay?.id || null, now: t, publicUrl,
    };
  }

  // debounced per-player pushes
  const dirtyP = new Set(); let flushT = null;
  function touch(pid) { dirtyP.add(pid); if (!flushT) flushT = setTimeout(flush, 120); }
  function touchAll() { players().forEach(p => dirtyP.add(p.pid)); if (!flushT) flushT = setTimeout(flush, 60); io.to('screen').emit('mk:state', screenSnapshot()); }
  function flush() {
    flushT = null; if (!mk) { dirtyP.clear(); return; }
    const ranks = rankMap();
    for (const pid of dirtyP) { const p = mk.players[pid]; if (p && online[pid]) io.to('p:' + pid).emit('mk:me', meSnapshot(p, ranks)); }
    dirtyP.clear();
  }
  setInterval(() => {
    io.to('players').emit('mk:prices', pricesSnapshot());
    io.to('screen').emit('mk:state', screenSnapshot());
    // ranks/worth change with prices: refresh everyone's numbers every 2 s while trading
    if (mk?.phase === 'open' && (mk.tick || 0) % 2 === 0) players().forEach(p => { if (!p.bot) dirtyP.add(p.pid); });
    if (dirtyP.size && !flushT) flushT = setTimeout(flush, 30);
  }, 1000);
  setInterval(() => io.to('host').emit('mk:host', hostSnapshot()), 1500);

  // ------------------------------------------------------------------ host actions
  async function startGame(name) {
    const id = `${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '').replace(/^(\d{8})/, '$1_')}_${clean(name, 40).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'market'}`;
    const cos = await inventCompanies(7);
    const ipo = cos.length > 6 ? cos.pop() : FALLBACK_IPO;
    mk = { id, name: clean(name, 60) || 'Market Mayhem', startedAt: now(), phase: 'lobby', gifts: [], jar: null, paused: false, round: 0, roundEndsAt: null, freezeUntil: 0,
      companies: cos.slice(0, 6).map(newCompany), ipo, players: {}, news: [], timeline: [], stats: { trades: 0, volume: 0 }, results: null };
    replay = null;
    writeJSON(CURRENT, { id });
    writeJSON(path.join(gameDir(id), 'meta.json'), { id, name: mk.name, startedAt: mk.startedAt }, true);
    openLog(); log('start', { name: mk.name, companies: mk.companies.map(c => c.name) });
    dirty = true; refreshPast();
    io.emit('mk:reset');
  }
  function endGame() {
    if (!mk) return;
    if (!mk.results) computeResults();
    if (mk.phase === 'sharing') pourJar();          // never lose anyone's winnings
    mk.endedAt = now();
    writeJSON(path.join(gameDir(mk.id), 'state.json'), mk);
    writeJSON(path.join(gameDir(mk.id), 'results.json'), mk.results, true);
    const lb = mk.results.leaderboard;
    writeJSON(path.join(gameDir(mk.id), 'meta.json'), { id: mk.id, name: mk.name, startedAt: mk.startedAt, endedAt: mk.endedAt, players: lb.filter(r => !r.bot).length, bots: lb.filter(r => r.bot).length, trades: mk.stats.trades, winner: lb[0]?.name || null, jar: mk.jar || null, gifted: Math.round((mk.gifts || []).reduce((s, g) => s + g.amount, 0)) }, true);
    log('end', { winner: lb[0]?.name });
    try { fs.unlinkSync(CURRENT); } catch {}
    mk = null; openLog(); refreshPast();
    io.emit('mk:reset');
  }
  const BOT_NAMES = ['Ashley', 'Ben', 'Chloe', 'Dylan', 'Emily', 'Frank', 'Grace', 'Hunter', 'Isabella', 'Jake', 'Kayla', 'Logan', 'Madison', 'Nathan', 'Olivia',
    'Parker', 'Quinn', 'Ryan', 'Sam', 'Taylor', 'Tyler', 'Vanessa', 'Will', 'Brooke', 'Austin', 'Zoe', 'Caleb', 'Bella', 'Chris', 'Danielle', 'Ethan', 'Hannah',
    'Gavin', 'Heather', 'Ivy', 'Jordan', 'Kevin', 'Lauren', 'Mason', 'Nora', 'Owen', 'Paige', 'Rachel', 'Sarah', 'Tom', 'Megan', 'Victor', 'Wendy', 'Jessica', 'Zach'];
  function addPlayer(name, bot = false) {
    const pid = rid(5);
    mk.players[pid] = { pid, token: rid(16), name, bot, cash: START_CASH, holdings: {}, trades: [], tips: [], joinedAt: now() };
    log('join', { name, bot }); dirty = true;
    return mk.players[pid];
  }

  // ------------------------------------------------------------------ sockets
  io.on('connection', socket => {
    let me = null, isHost = false, last = 0;
    const P = () => me && mk?.players[me];
    const err = text => socket.emit('mk:toast', { error: true, text });
    const attach = p => { me = p.pid; socket.join('p:' + p.pid); socket.join('players'); online[p.pid] = (online[p.pid] || 0) + 1; socket.emit('mk:me', meSnapshot(p, rankMap())); socket.emit('mk:prices', pricesSnapshot()); };

    socket.on('hello', ({ token } = {}) => {
      const p = token && players().find(x => x.token === token);
      if (p) return attach(p);
      socket.emit('mk:needJoin', { open: !!mk && ['lobby', 'open'].includes(mk.phase), game: mk?.name || null, reason: mk ? 'over' : 'none' });
    });
    socket.on('join', ({ name } = {}) => {
      if (me) return;
      if (!mk) return err('No game is running yet. Wait for the host 📈');
      if (!['lobby', 'open'].includes(mk.phase)) return err('The market has closed for today');
      name = clean(name, 40).replace(/\s+/g, ' ');
      if (name.length < 2) return err('Please enter your name');
      if (players().some(p => p.name.toLowerCase() === name.toLowerCase())) return err('That name has already joined');
      const p = addPlayer(name);
      socket.emit('mk:joined', { token: p.token });
      attach(p);
      touchAll();
    });
    socket.on('trade', ({ ticker, side, n } = {}) => {
      const p = P(); if (!p) return;
      const t = now(); if (t - last < 250) return; last = t;
      if (!['buy', 'sell'].includes(side)) return;
      const e = trade(p, String(ticker), side, n);
      if (e) err(e);
      else { const tr = p.trades.at(-1); socket.emit('mk:toast', { text: `${side === 'buy' ? '✅ Bought' : '💰 Sold'} ${tr.n} ${tr.ticker} @ ${tr.price.toFixed(2)} 🍪${tr.profit != null ? ` (${tr.profit >= 0 ? '+' : '−'}${Math.abs(tr.profit).toFixed(1)} 🍪)` : ''}` }); }
    });

    socket.on('gift', ({ to, amount, msg } = {}) => {
      const p = P(); if (!p) return;
      const t = now(); if (t - last < 600) return; last = t;
      const target = players().find(o => o.gid === to);
      const e = gift(p, target, amount, msg);
      if (e) err(e); else socket.emit('mk:toast', { text: `🎁 Sent ${Math.floor(amount)} 🍪 to ${target.name}!` });
    });

    socket.on('screen:hello', () => { socket.join('screen'); socket.emit('mk:state', screenSnapshot()); });

    socket.on('host:auth', ({ key } = {}) => {
      if (key !== hostKey) return err('Wrong host key');
      isHost = true; socket.join('host'); socket.emit('mk:hostok'); socket.emit('mk:host', hostSnapshot());
    });
    socket.on('host:cmd', async ({ cmd, args = {} } = {}) => {
      if (!isHost) return err('Not authorised');
      const fail = m => err(m);
      switch (cmd) {
        case 'start': if (mk) return fail('End the current game first'); socket.emit('mk:toast', { text: '🧠 Inventing companies…' }); await startGame(args.name); break;
        case 'bots': {
          if (!mk) return fail('Start a game first');
          const used = new Set(players().map(p => p.name)); let added = 0;
          for (const b of shuffle([...BOT_NAMES])) { if (added >= Math.min(60, Number(args.n) || 10)) break; const n = `${b} (bot)`; if (used.has(n)) continue; addPlayer(n, true); added++; }
          break;
        }
        case 'open': {
          if (!mk || mk.phase !== 'lobby') return fail('Start a game and wait in the lobby first');
          const m = v => Math.max(2, Math.min(20, Number(v) || 0));
          mk.timeline = buildTimeline({ r1: m(args.r1 || 9), r2: m(args.r2 || 9), r3: m(args.r3 || 8) });
          mk.phase = 'open'; mk.paused = false;
          broadcastEvent({ type: 'open' }); log('open', { minutes: args });
          break;
        }
        case 'pause':
          if (!mk || mk.phase !== 'open') return fail('Trading is not open');
          if (!mk.paused) { mk.paused = true; mk.pausedAt = now(); }
          else { const d = now() - mk.pausedAt; for (const e of mk.timeline) if (!e.done) e.at += d; if (mk.roundEndsAt) mk.roundEndsAt += d; if (mk.freezeUntil > mk.pausedAt) mk.freezeUntil += d; mk.paused = false; }
          broadcastEvent({ type: mk.paused ? 'pause' : 'resume' });
          break;
        case 'next': { if (!mk || mk.phase !== 'open') return fail('Trading is not open'); const e = mk.timeline.find(x => !x.done && x.type !== 'tip'); if (e) fire(e); break; }
        case 'news': { if (!mk || mk.phase !== 'open') return fail('Trading is not open'); const e = { type: 'news', dir: Math.random() < 0.6 ? 1 : -1, mag: rand(0.12, 0.28) }; prefetchHeadline(e); fire(e); break; }
        case 'bell': if (!mk || mk.phase !== 'open') return fail('Trading is not open'); finalBell(); break;
        case 'results': if (!mk || !['closed', 'open'].includes(mk.phase)) return fail('Ring the final bell first'); if (mk.phase === 'open') finalBell(); mk.phase = 'results'; broadcastEvent({ type: 'results' }); break;
        case 'share': if (!mk || !['closed', 'results'].includes(mk.phase)) return fail('Ring the final bell first'); if (!mk.results) computeResults(); startSharing(Number(args.minutes) || 2); break;
        case 'jar': if (!mk || mk.phase !== 'sharing') return fail('Start the share-out first'); pourJar(); break;
        case 'end': endGame(); break;
        case 'past': {
          const id = String(args.id || ''); if (!/^[\w.-]+$/.test(id)) return fail('Unknown game');
          const r = readJSON(path.join(gameDir(id), 'results.json')), m = readJSON(path.join(gameDir(id), 'meta.json'));
          if (!r) return fail('No saved results for that game');
          socket.emit('mk:past', { meta: m, results: { ...r, leaderboard: r.leaderboard.map(({ pid, ...x }) => x) } });
          break;
        }
        case 'replay': {
          if (args.id === null) { replay = null; break; }
          if (mk) return fail('End the current game first');
          const id = String(args.id || ''), r = readJSON(path.join(gameDir(id), 'results.json')), m = readJSON(path.join(gameDir(id), 'meta.json'));
          if (!r) return fail('No saved results for that game');
          replay = { id, name: m?.name, results: { leaderboard: r.leaderboard.slice(0, 10).map(({ pid, ...x }) => x), awards: r.awards } };
          break;
        }
        default: return fail('Unknown command');
      }
      dirty = true; touchAll(); socket.emit('mk:host', hostSnapshot());
    });
    socket.on('disconnect', () => { if (me) online[me] = Math.max(0, (online[me] || 1) - 1); });
  });

  return { endGame, status: () => (mk ? { name: mk.name, phase: mk.phase, players: players().length } : null) };
}
