/* 🎵 Sound & show layer for the big screen: public-domain Christmas carols (played live with Web Audio,
 * no audio files, no licensing), the North Pole Announcer, the how-to-play promo, the Thank-You Wall
 * and the live question-suggestion board. Loaded after screen.js, sharing its socket. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const ui = $('ui');
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  let audioCfg = { music: true, voice: true, commentary: true, volume: 0.5 };
  let phase = 'lobby';

  // ================================================================= sound engine
  let ctx = null, musicGain = null, duckGain = null;
  function unlock() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      musicGain = ctx.createGain(); duckGain = ctx.createGain();
      const reverb = ctx.createConvolver(); reverb.buffer = impulse(2.2);
      const wet = ctx.createGain(); wet.gain.value = 0.28;
      musicGain.connect(duckGain); musicGain.connect(reverb); reverb.connect(wet); wet.connect(duckGain); duckGain.connect(ctx.destination);
      applyVolume();
      ctx.onstatechange = soundStatus;
    }
    ctx.resume().then(soundStatus, soundStatus);
    startMusic();
  }
  // The hint stays until sound is really on, comes back if the browser pauses it, and the host sees the status too.
  const soundOn = () => ctx?.state === 'running';
  let toldSound = null;
  function soundStatus() {
    const on = soundOn(); hint.classList.toggle('hidden', on); if (on) hint.classList.remove('big');
    if (on !== toldSound && window.__screenSocket) { toldSound = on; window.__screenSocket.emit('screen:sound', { on }); }
  }
  /** Before anything that talks or sings: if sound is off, ask for a click in big letters and wait for it. */
  async function needSound(stop) {
    if (soundOn()) return;
    if (ctx) { await Promise.race([ctx.resume(), sleep(600)]).catch(() => {}); soundStatus(); if (soundOn()) return; }
    hint.classList.remove('hidden'); hint.classList.add('big');
    for (let i = 0; i < 450 && !soundOn() && !stop(); i++) await sleep(200);          // up to 90 s, then carry on with captions
    hint.classList.remove('big'); soundStatus();
  }
  function impulse(sec) {                               // soft synthetic room reverb
    const n = Math.floor(ctx.sampleRate * sec), b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.6); }
    return b;
  }
  function applyVolume() { if (musicGain) musicGain.gain.setTargetAtTime(audioCfg.music ? audioCfg.volume * 0.5 : 0, ctx.currentTime, 0.4); }
  const duck = on => { if (duckGain) duckGain.gain.setTargetAtTime(on ? 0.18 : 1, ctx.currentTime, 0.25); };

  // browsers only allow sound after a click
  const hint = el('button', 'sound-hint', '🔊 Click anywhere to turn on the sound');
  document.body.appendChild(hint);
  for (const ev of ['click', 'keydown', 'touchend']) addEventListener(ev, unlock);
  setInterval(() => { if (window.__screenSocket) soundStatus(); }, 2000);

  // ----------------------------------------------------------------- carols (all public domain)
  const A4 = 440, SEMI = { C: -9, D: -7, E: -5, F: -4, G: -2, A: 0, B: 2 };
  const freq = n => { const m = /^([A-G])(#|b)?(\d)$/.exec(n); return A4 * Math.pow(2, (SEMI[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + (m[3] - 4) * 12) / 12); };
  // "E4:1 E4:1 E4:2" → [[freq, beats]…], R = rest
  const tune = str => str.trim().split(/\s+/).map(t => { const [n, b] = t.split(':'); return [n === 'R' ? 0 : freq(n), Number(b)]; });
  const JB = 'E4:1 E4:1 E4:2 E4:1 E4:1 E4:2 E4:1 G4:1 C4:1.5 D4:.5 E4:4 F4:1 F4:1 F4:1.5 F4:.5 F4:1 E4:1 E4:1 E4:.5 E4:.5 ';
  const DH = 'C5:1.5 Bb4:.5 A4:1 G4:1 F4:1 G4:1 A4:1 F4:1 G4:.5 A4:.5 Bb4:.5 G4:.5 A4:1.5 G4:.5 F4:1 E4:1 F4:2 ';
  const SN = 'G4:1.5 A4:.5 G4:1 E4:3 G4:1.5 A4:.5 G4:1 E4:3 ';
  const CAROLS = [
    { name: 'Jingle Bells (J. Pierpont, 1857)', bpm: 184, bar: 4, chords: 'C C C C F C D G C C C C F C G C',
      mel: tune(JB + 'E4:1 D4:1 D4:1 E4:1 D4:2 G4:2 ' + JB + 'G4:1 G4:1 F4:1 D4:1 C4:4') },
    { name: 'Deck the Halls (traditional, Wales)', bpm: 168, bar: 4, chords: 'F F C F F F C F C C F C F C C F',
      mel: tune(DH + DH + 'G4:1.5 A4:.5 Bb4:1 G4:1 A4:1.5 Bb4:.5 C5:1 G4:1 A4:.5 B4:.5 C5:1 D5:.5 E5:.5 F5:1 E5:1 D5:1 C5:2 C5:1.5 Bb4:.5 A4:1 G4:1 F4:1 G4:1 A4:1 F4:1 D5:.5 D5:.5 D5:.5 D5:.5 C5:1.5 Bb4:.5 A4:1 G4:1 F4:2') },
    { name: 'We Wish You a Merry Christmas (traditional, England)', bpm: 168, bar: 3, pick: 1, chords: 'G C A D B Em C G G D A D G D C G',
      mel: tune('D4:1 G4:1 G4:.5 A4:.5 G4:.5 F#4:.5 E4:1 E4:1 E4:1 A4:1 A4:.5 B4:.5 A4:.5 G4:.5 F#4:1 D4:1 D4:1 B4:1 B4:.5 C5:.5 B4:.5 A4:.5 G4:1 E4:1 D4:.5 D4:.5 E4:1 A4:1 F#4:1 G4:2 D4:1 G4:1 G4:1 G4:1 F#4:2 F#4:1 G4:1 F#4:1 E4:1 D4:2 A4:1 B4:1 A4:1 G4:1 D5:1 D4:1 D4:.5 D4:.5 E4:1 A4:1 F#4:1 G4:3') },
    { name: 'Silent Night (F. X. Gruber, 1818)', bpm: 100, bar: 3, chords: 'C C C C G G C C F F C C F F C C G G C C C G C C',
      mel: tune('G4:1.5 A4:.5 G4:1 E4:3 G4:1.5 A4:.5 G4:1 E4:3 D5:2 D5:1 B4:3 C5:2 C5:1 G4:3 A4:2 A4:1 C5:1.5 B4:.5 A4:1 G4:1.5 A4:.5 G4:1 E4:3 ' +
        'A4:2 A4:1 C5:1.5 B4:.5 A4:1 G4:1.5 A4:.5 G4:1 E4:3 D5:2 D5:1 F5:1.5 D5:.5 B4:1 C5:3 E5:3 C5:1.5 G4:.5 E4:1 G4:1.5 F4:.5 D4:1 C4:3 C4:3') },
    { name: 'Up on the House Top (B. Hanby, 1864)', bpm: 176, bar: 4, chords: 'C C F C C C F C F C G C C C F C',
      mel: tune('G4:1 G4:.5 A4:.5 G4:1 E4:1 C4:1 E4:1 G4:2 A4:1 A4:1 G4:1 E4:1 D4:1 G4:1 E4:2 G4:1 G4:.5 A4:.5 G4:1 E4:1 C4:1 E4:1 G4:2 A4:1 A4:1 G4:1 E4:1 D4:1 G4:1 C4:2 ' +
        'F4:1 F4:1 A4:2 G4:1 G4:1 E4:2 D4:1 D4:1 F4:2 E4:1 G4:1 C5:2 G4:1 G4:.5 A4:.5 G4:1 E4:1 C4:1 E4:1 G4:2 A4:1 A4:1 G4:1 E4:1 D4:1 G4:1 C4:2') },
  ];
  const CH = { Am: ['A2', 'C3', 'E3'], E: ['E3', 'G#3', 'B3'], C: ['C3', 'E3', 'G3'], D: ['D3', 'F#3', 'A3'], Em: ['E3', 'G3', 'B3'], F: ['F3', 'A3', 'C4'], G: ['G3', 'B3', 'D4'], A: ['A3', 'C#4', 'E4'], B: ['B2', 'D#3', 'F#3'] };
  let playing = false, lastSong = -1, songTimer = null;
  let bus = null, carolBus = null;                       // where notes are sent: one bus per song, so a song can be stopped
  function stopCarol() { clearTimeout(songTimer); const c = carolBus; carolBus = null; if (c) { c.gain.setTargetAtTime(0, ctx.currentTime, 0.1); setTimeout(() => c.disconnect(), 900); } }
  function bell(t, f, dur, vol) {                        // music-box style note
    for (const [mult, g] of [[1, 1], [2, .28], [3, .12], [4.2, .05]]) {
      const o = ctx.createOscillator(), a = ctx.createGain(); o.type = 'sine'; o.frequency.value = f * mult;
      a.gain.setValueAtTime(0, t); a.gain.linearRampToValueAtTime(vol * g, t + 0.006); a.gain.exponentialRampToValueAtTime(0.0008, t + Math.max(0.5, dur * 1.6));
      o.connect(a); a.connect(bus); o.start(t); o.stop(t + Math.max(0.55, dur * 1.7));
    }
  }
  function pad(t, f, dur, vol) { const o = ctx.createOscillator(), a = ctx.createGain(); o.type = 'triangle'; o.frequency.value = f; a.gain.setValueAtTime(0, t); a.gain.linearRampToValueAtTime(vol, t + 0.08); a.gain.setTargetAtTime(0, t + dur * 0.75, 0.12); o.connect(a); a.connect(bus); o.start(t); o.stop(t + dur + 0.6); }
  let noiseBuf = null;
  function sleigh(t) {                                    // soft sleigh-bell shake
    if (!noiseBuf) { noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.15, ctx.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), a = ctx.createGain(); s.buffer = noiseBuf; f.type = 'bandpass'; f.frequency.value = 8200; f.Q.value = 6;
    a.gain.setValueAtTime(0.05, t); a.gain.exponentialRampToValueAtTime(0.001, t + 0.12); s.connect(f); f.connect(a); a.connect(bus); s.start(t);
  }
  function playSong(i) {
    carolBus?.disconnect(); bus = carolBus = ctx.createGain(); bus.connect(musicGain);
    const c = CAROLS[i], beat = 60 / c.bpm, t0 = ctx.currentTime + 0.2; let b = 0;
    for (const [f, n] of c.mel) { if (f) bell(t0 + b * beat, f, n * beat, 0.16); b += n; }
    const total = b, chords = c.chords.split(' '), offset = c.pick || 0;
    for (let bar = 0, at = offset; at < total; bar++, at += c.bar) {
      const ch = CH[chords[bar % chords.length]], len = Math.min(c.bar, total - at) * beat;
      ch.forEach(n => pad(t0 + at * beat, freq(n), len, 0.028)); pad(t0 + at * beat, freq(ch[0]) / 2, len * 0.8, 0.05);
      for (let k = 0; k < c.bar; k++) sleigh(t0 + (at + k) * beat);
    }
    return total * beat + 0.2;
  }
  function startMusic() {
    if (playing || !ctx || sing.on) return; playing = true;
    (function next() {
      if (!audioCfg.music || sing.on) { songTimer = setTimeout(next, 2500); return; }
      let i; do { i = Math.floor(Math.random() * CAROLS.length); } while (i === lastSong); lastSong = i;
      const len = playSong(i); console.log('🎵', CAROLS[i].name);
      songTimer = setTimeout(next, (len + 2.5) * 1000);
    })();
  }

  // ================================================================= announcer (caption + voice)
  const cap = el('div', 'announcer hidden'); cap.innerHTML = '<div class="an-mic">🎙️</div><div><div class="an-k">NORTH POLE ANNOUNCER</div><div class="an-t"></div></div>'; ui.appendChild(cap);
  let anQ = [], anBusy = false;
  function announce(a) { anQ.push(a); if (anQ.length > 4) anQ.splice(1, anQ.length - 4); runAnnouncer(); }   // never fall far behind the action
  async function runAnnouncer() {
    if (anBusy || !anQ.length || promo.on || sing.on) return;      // lines wait while the promo or sing-along is playing
    anBusy = true;
    const a = anQ.shift();
    cap.querySelector('.an-t').textContent = a.text; cap.classList.remove('hidden', 'out');
    await Promise.all([speakLine(a.text, a.audio), sleep(Math.min(9000, 2600 + a.text.length * 45))]);
    cap.classList.add('out'); await sleep(600); cap.classList.add('hidden'); anBusy = false;
    if (anQ.length) runAnnouncer();
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // ElevenLabs audio when available, otherwise the computer's own voice; captions always show
  function speakLine(text, url) {
    if (!audioCfg.voice || !ctx) return Promise.resolve();
    return new Promise(resolve => {
      let done = false; const finish = () => { if (done) return; done = true; duck(false); resolve(); };
      setTimeout(finish, 20000);
      duck(true);
      // Santa's recording, tried two ways. The computer's own voice is only for servers without an ElevenLabs key;
      // with one, a line that can't be played shows as a caption instead of a robot voice.
      const told = (how, why = '') => window.__screenSocket?.emit('screen:voice', { how, why: String(why).slice(0, 160), ctx: ctx.state, line: text.slice(0, 40) });
      if (url) playClip(url, finish).catch(e => { told('retry', e); return playTag(url, finish); }).catch(e => { told('caption only', e); finish(); });
      else if (santaVoiceOn) { told('caption only', 'no recording from the server'); finish(); }
      else browserVoice(text, finish);
    });
  }
  // Played through the page's one AudioContext (unlocked by the first click). Safari refuses separate <audio> clips that no click started.
  let santaVoiceOn = false;                               // the server has an ElevenLabs key
  const clipCache = new Map();                             // url → decoded audio, so lines start instantly
  function getClip(url) {
    if (!clipCache.has(url)) {
      const load = async () => {
        const r = await fetch(url); if (!r.ok) throw new Error('audio ' + r.status);
        const bytes = await r.arrayBuffer(); return new Promise((ok, no) => ctx.decodeAudioData(bytes, ok, no));
      };
      const p = load().catch(() => sleep(400).then(load)); p.catch(() => clipCache.delete(url)); clipCache.set(url, p);
      if (clipCache.size > 40) clipCache.delete(clipCache.keys().next().value);
    }
    return clipCache.get(url);
  }
  const preload = list => { if (ctx) for (const c of list) if (c.audio) getClip(c.audio).catch(() => {}); };
  function playTag(url, cb) {
    const au = new Audio(url); promo.audio = au; au.volume = Math.min(1, 0.4 + audioCfg.volume * 0.6); au.onended = cb;
    return new Promise((ok, no) => { au.onerror = () => no(new Error('audio tag failed')); au.play().then(ok, no); });
  }
  async function playClip(url, cb) {
    const mine = {}; promo.audio = mine; let src = null, stopped = false;
    mine.pause = () => { stopped = true; try { src?.stop(); } catch { /* not started */ } };
    if (!soundOn()) { await Promise.race([ctx.resume(), sleep(1000)]); if (!soundOn()) throw new Error('sound is ' + ctx.state); }
    const buf = await getClip(url);
    if (stopped) return cb();
    src = ctx.createBufferSource(); const g = ctx.createGain(); g.gain.value = Math.min(1, 0.4 + audioCfg.volume * 0.6);
    src.buffer = buf; src.connect(g); g.connect(ctx.destination); src.onended = cb; src.start();
    console.log('🎅 voice clip playing', url);
  }
  function browserVoice(text, cb) {
    if (!('speechSynthesis' in window)) return cb();
    const u = new SpeechSynthesisUtterance(text); u.rate = 1.02; u.volume = Math.min(1, 0.4 + audioCfg.volume * 0.6);
    const v = speechSynthesis.getVoices().find(v => /en[-_]US/i.test(v.lang) && /Samantha|Google US|Aaron|Evan/i.test(v.name)) || speechSynthesis.getVoices().find(v => /en[-_]US/i.test(v.lang)); if (v) u.voice = v;
    u.onend = cb; u.onerror = cb; speechSynthesis.speak(u);
  }

  // ================================================================= 🎬 how-to-play promo
  const promo = { on: false, skip: false };
  const pBox = el('div', 'promo hidden'); ui.appendChild(pBox);
  // each scene gets its own little elf performance, drawn with the same ElfArt as the village
  const ELVES = [['#e63946', 'promo-a'], ['#2a9d8f', 'promo-b'], ['#9b5de5', 'promo-c'], ['#fb8500', 'promo-d'], ['#00bbf9', 'promo-e']];
  function drawScene(g, id, t, W, H) {
    g.clearRect(0, 0, W, H);
    const D = (i, x, y, o = {}) => window.ElfArt?.draw(g, x, y, { color: ELVES[i][0], seed: ELVES[i][1], scale: 3.4, t: t + i * .4, ...o });
    const E = (e, x, y, s) => { g.font = `${s}px serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(e, x, y); };
    const gy = H - 40;
    if (id === 'hello') { [0, 1, 2, 3, 4].forEach(i => D(i, 180 + i * 190, gy, { state: 'wave', facing: i % 2 ? -1 : 1 })); }
    else if (id === 'dossier') { D(0, 330, gy, { state: 'idle' }); const k = (t * .7) % 1; for (let i = 0; i < 4; i++) { const a = Math.min(1, Math.max(0, t * .8 - i * .5)); g.globalAlpha = a; g.fillStyle = i % 2 ? '#d7f7c8' : '#fff'; const x = 620, y = 70 + i * 78; g.beginPath(); g.roundRect(x, y, 380, 58, 16); g.fill(); g.fillStyle = '#1b2a3a'; g.font = '700 24px "Avenir Next", sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(['Go-to karaoke song?', 'Dancing Queen 🎤', 'Which department?', 'QA, obviously 🐛'][i], x + 18, y + 30); } g.globalAlpha = 1; }
    else if (id === 'village') { const x = (t * 120) % (W + 200) - 100; D(1, x, gy, { state: 'walk', speed: 1, phase: t * 9 }); D(2, W - x, gy, { state: 'walk', speed: 1, phase: t * 9 + 2, facing: -1 }); E('🎄', W / 2, 130, 150); if (Math.abs(x - W / 2) < 190) E('💬', W / 2, gy - 250, 70); }
    else if (id === 'ask') { D(3, 400, gy, { state: 'talk', speaking: t % 2 < 1 }); D(4, 720, gy, { state: 'talk', facing: -1, speaking: t % 2 >= 1 }); E(t % 2 < 1 ? '❓' : '🤫', t % 2 < 1 ? 400 : 720, gy - 260, 80); }
    else if (id === 'thanks') { const k = Math.min(1, t / 3.2), x1 = 300, x2 = 800; D(0, x1 + (x2 - 180 - x1) * k, gy, { state: k < 1 ? 'walk' : 'talk', speed: 1, phase: t * 9 }); D(1, x2, gy, { state: k < 1 ? 'idle' : 'cheer', facing: -1 }); const ex = k < 1 ? x1 + (x2 - 180 - x1) * k + 50 : x2; E('💌', ex, gy - (k < 1 ? 160 : 270 + Math.sin(t * 5) * 8), 84); if (k >= 1) for (let i = 0; i < 5; i++) E('❤️', x2 - 60 + i * 30, gy - 330 - ((t * 60 + i * 40) % 120), 28); }
    else if (id === 'guess') { D(2, 360, gy, { state: 'idle' }); const r = Math.floor(t / 1.4) % 3; E('➡️', 530, gy - 110, 60); g.fillStyle = '#fff'; g.beginPath(); g.roundRect(620, gy - 200, 360, 110, 22); g.fill(); g.fillStyle = '#1b2a3a'; g.font = '800 34px "Avenir Next", sans-serif'; g.textAlign = 'center'; g.fillText(['Emily? 🤔', 'Jake? 🤨', 'Rachel! ✅'][r], 800, gy - 145); if (r === 2) { E('+10', 800, gy - 250, 60); } }
    else if (id === 'finish') { [0, 1, 2].forEach(i => D(i, 300 + i * 250, gy - (i === 1 ? 60 : 0), { state: 'cheer', unmask: Math.min(1, Math.max(0, t - 1 - i * .6)) })); E('🥈', 300, gy + 10, 54); E('🥇', 550, gy - 50, 64); E('🥉', 800, gy + 10, 54); }
  }
  async function playPromo(scenes) {
    if (promo.on || !scenes?.length) return;
    promo.on = true; promo.skip = false; await needSound(() => promo.skip);
    if (promo.skip) { promo.on = false; return; }
    speechSynthesis?.cancel?.(); preload(scenes);
    pBox.innerHTML = '<div class="pr-snow"></div><div class="pr-k">🎬 HOW TO PLAY</div><div class="pr-title"></div><canvas class="pr-cv" width="1100" height="400"></canvas><div class="pr-text"></div><div class="pr-dots"></div><button class="pr-skip">Skip ⏭</button>';
    pBox.classList.remove('hidden');
    const [title, text, cv, dots] = ['.pr-title', '.pr-text', '.pr-cv', '.pr-dots'].map(q => pBox.querySelector(q));
    dots.innerHTML = scenes.map(() => '<i></i>').join('');
    pBox.querySelector('.pr-skip').onclick = e => { e.stopPropagation(); promo.skip = true; };
    const g = cv.getContext('2d');
    for (let i = 0; i < scenes.length && !promo.skip; i++) {
      const s = scenes[i]; title.textContent = s.title; text.textContent = s.text;
      [title, text].forEach(x => { x.classList.remove('pop'); void x.offsetWidth; x.classList.add('pop'); });
      [...dots.children].forEach((d, k) => d.className = k === i ? 'on' : k < i ? 'done' : '');
      const t0 = performance.now(); let alive = true;
      (function anim() { if (!alive) return; drawScene(g, s.id, (performance.now() - t0) / 1000, cv.width, cv.height); requestAnimationFrame(anim); })();
      await Promise.race([Promise.all([speakLine(s.text, s.audio), sleep(3000 + s.text.length * 42)]), (async () => { while (!promo.skip) await sleep(150); })()]);
      alive = false;
    }
    if (promo.skip) { speechSynthesis?.cancel?.(); promo.audio?.pause(); duck(false); }
    pBox.classList.add('out'); await sleep(700); pBox.classList.add('hidden'); pBox.classList.remove('out'); promo.on = false;
    runAnnouncer();
  }

  // ================================================================= 🎤 sing-along finale
  // "·" splits a word into sung syllables (never shown). One syllable per melody note, in order.
  const JINGLE = {
    bpm: 144, chords: 'C C C F F G G C C C C F F G G C ' + 'C C C C F C D G C C C C F C G C',
    mel: tune('G3:1 E4:1 D4:1 C4:1 G3:3 G3:.5 G3:.5 G3:1 E4:1 D4:1 C4:1 A3:4 A3:1 F4:1 E4:1 D4:1 B3:4 G4:1 G4:1 F4:1 D4:1 E4:4 ' +
      'G3:1 E4:1 D4:1 C4:1 G3:4 G3:1 E4:1 D4:1 C4:1 A3:3 A3:1 A3:1 F4:1 E4:1 D4:1 G4:1 G4:1 G4:1 G4:1 A4:1 G4:1 F4:1 D4:1 C4:2 G4:2 ' +
      JB + 'E4:1 D4:1 D4:1 E4:1 D4:2 G4:2 ' + JB + 'G4:1 G4:1 F4:1 D4:1 C4:4'),
    lines: ['Dash·ing through the snow', 'In a one-·horse o·pen sleigh', 'O’er the fields we go', 'Laugh·ing all the way!', 'Bells on bob·tails ring', 'Mak·ing spir·its bright',
      'What fun it is to ride and sing', 'a sleigh·ing song to·night! Oh!',
      'Jin·gle bells, jin·gle bells,', 'Jin·gle all the way!', 'Oh, what fun it is to ride', 'In a one-·horse o·pen sleigh, hey!',
      'Jin·gle bells, jin·gle bells,', 'Jin·gle all the way!', 'Oh, what fun it is to ride', 'In a one-·horse o·pen sleigh!'],
  };
  // straight on to this one: everybody knows it (traditional, England; moved to the same key)
  const WISH = {
    bpm: 120, bar: 3, pick: 1, chords: 'C F D G E Am G C C G D G C C G C C F D G E Am G C C F D G E Am G C C F D G E Am G C',
    mel: (() => { const a = 'G3:1 C4:1 C4:.5 D4:.5 C4:.5 B3:.5 A3:1 A3:1 A3:1 D4:1 D4:.5 E4:.5 D4:.5 C4:.5 B3:1 G3:1 G3:1 E4:1 E4:.5 F4:.5 E4:.5 D4:.5 C4:1 A3:1 ', year = 'G3:.5 G3:.5 A3:1 D4:1 B3:1 C4:2 ', here = 'G3:1 A3:1 D4:1 B3:1 C4:2 ', b = 'G3:1 C4:1 C4:1 C4:1 B3:2 B3:1 C4:1 B3:1 A3:1 G3:2 D4:1 E4:1 D4:1 C4:1 G4:1 G3:1 ';
      return tune(a + year + b + year + a + here + a + here + a + year.replace('C4:2', 'C4:3')); })(),
    lines: ['We wish you a Mer·ry Christ·mas,', 'We wish you a Mer·ry Christ·mas,', 'We wish you a Mer·ry Christ·mas', 'and a Hap·py New Year!',
      'Good ti·dings we bring', 'to you and your kin,', 'Good ti·dings for Christ·mas', 'and a Hap·py New Year!',
      'Now bring us some fig·gy pud·ding,', 'Now bring us some fig·gy pud·ding,', 'Now bring us some fig·gy pud·ding', 'and bring it right here!',
      'We won’t go un·til we get some,', 'We won’t go un·til we get some,', 'We won’t go un·til we get some,', 'so bring it right here!',
      'We wish you a Mer·ry Christ·mas,', 'We wish you a Mer·ry Christ·mas,', 'We wish you a Mer·ry Christ·mas', 'and a Hap·py New Year!'],
  };
  JINGLE.title = 'JINGLE BELLS'; JINGLE.file = '/audio/jingle-santa.mp3?v=6'; WISH.title = 'WE WISH YOU A MERRY CHRISTMAS'; WISH.file = '/audio/wish-santa.mp3?v=6';
  // → [[{ text, space, at, len } …] …] with times in beats
  for (const S of [JINGLE, WISH]) S.parts = (() => { let n = 0, b = 0; return S.lines.map(l => l.split(' ').flatMap(w => w.split('·').map((s, i, a) => { const len = S.mel[n++][1], x = { text: s, space: i === a.length - 1, at: b, len }; b += len; return x; }))); })();
  const sing = { on: false, stop: false };
  const gBox = el('div', 'sing hidden'); ui.appendChild(gBox);
  // Santa's singing, tuned to each melody; his track starts SANTA_PAD seconds before beat 0
  const SANTA_PAD = 0.25;
  const loadSanta = async S => { try { const r = await fetch(S.file); if (!r.ok) throw new Error('audio ' + r.status); const b = await r.arrayBuffer(); S.voice = await new Promise((ok, no) => ctx.decodeAudioData(b, ok, no)); } catch (e) { console.warn('[sing] no Santa vocals:', e); } };
  let songBeat = 0, songMouth = 0;
  async function playSing(clips, photos = []) {
    if (sing.on) return;
    sing.on = true; sing.stop = false; await needSound(() => sing.stop);
    if (sing.stop) { sing.on = false; return; }
    if (ctx) for (const S of [JINGLE, WISH]) if (!S.voice) loadSanta(S);
    preload(clips);
    photos = photos.map(src => { const i = new Image(); i.src = src; return i; });          // loaded now, shown during the song
    promo.skip = true;
    anQ = []; promo.audio?.pause(); speechSynthesis?.cancel?.();                                     // cut the announcer off: this starts right away
    for (let i = 0; i < 20 && promo.on; i++) await sleep(100);
    const stopped = async () => { while (!sing.stop) await sleep(100); };
    const until = p => Promise.race([p, stopped()]);
    const ask = (c, gap) => until(Promise.all([speakLine(c.text, c.audio), sleep(1800 + c.text.length * 40)]).then(() => sing.stop || sleep(gap)));
    gBox.innerHTML = '<div class="pr-snow"></div><div class="sing-k">🎤 ONE LAST THING…</div><div class="sing-title"></div><div class="sing-stage"><canvas class="sing-cv" width="1500" height="560"></canvas><div class="sing-ph"></div></div><div class="sing-lyr"></div><div class="sing-sub"></div>';
    gBox.className = 'sing';
    const [title, cv, lyr, sub, kick] = ['.sing-title', '.sing-cv', '.sing-lyr', '.sing-sub', '.sing-k'].map(q => gBox.querySelector(q)), g = cv.getContext('2d');
    const say = (t, s) => { title.textContent = t; sub.textContent = s; for (const x of [title, sub]) { x.classList.remove('pop'); void x.offsetWidth; x.classList.add('pop'); } };
    // a pretend video call: ten elves, three of them "forget" to unmute
    const HOLDOUT = [3, 5, 9], COLORS = ['#e63946', '#2a9d8f', '#9b5de5', '#fb8500', '#00bbf9'];
    let showing = [];
    let scene = 'ask', t0 = performance.now(), alive = true; const go = s => { scene = s; t0 = performance.now(); };
    const drawMic = (x, y, muted) => {
      g.save(); g.translate(x, y); g.strokeStyle = g.fillStyle = '#fff'; g.lineWidth = 3; g.lineCap = 'round';
      g.beginPath(); g.roundRect(-5, -15, 10, 18, 5); g.fill(); g.beginPath(); g.arc(0, -3, 10, .15 * Math.PI, .85 * Math.PI); g.moveTo(0, 7); g.lineTo(0, 13); g.moveTo(-6, 13); g.lineTo(6, 13); g.stroke();
      if (muted) { g.lineWidth = 8; g.strokeStyle = '#dc2626'; g.beginPath(); g.moveTo(-14, -14); g.lineTo(14, 14); g.stroke(); g.lineWidth = 4; g.strokeStyle = '#fff'; g.beginPath(); g.moveTo(-14, -14); g.lineTo(14, 14); g.stroke(); }
      g.restore();
    };
    (function draw() {
      if (!alive) return; requestAnimationFrame(draw);
      const t = (performance.now() - t0) / 1000, W = cv.width, H = cv.height; g.clearRect(0, 0, W, H); g.textAlign = 'center'; g.textBaseline = 'middle';
      if (scene === 'sing') {
        for (let i = 0; i < 9; i++) { const k = (t * .25 + i / 9) % 1; g.globalAlpha = Math.sin(k * Math.PI); g.font = '44px serif'; g.fillText(['⭐', '❄️', '🔔'][i % 3], 90 + i * 165 + Math.sin(t * 2 + i) * 18, H - 180 - k * 340); } g.globalAlpha = 1;
        // with photos: Santa on the left, photos in the middle, elves on the right. Without: Santa center stage.
        const spots = showing.length ? [1130, 1275, 1420] : [95, 255, 415, 1085, 1245, 1405];
        spots.forEach((x, i) => window.ElfArt?.draw(g, x, H - 24 - Math.abs(Math.sin(songBeat * Math.PI / 2 + i * .5)) * 24, { color: COLORS[i % 5], seed: 'sing' + i, scale: 2.4, t: t + i * .3, state: i % 2 ? 'cheer' : 'talk', speaking: true, facing: x > 750 ? -1 : 1 }));
        window.SantaArt?.draw(g, showing.length ? 215 : 750, H - 26, { scale: 1.62, beat: songBeat, mouth: songMouth });
        return;
      }
      for (let i = 0; i < 10; i++) {
        const x = (i % 5) * 300 + 10, y = Math.floor(i / 5) * 280 + 10, hold = HOLDOUT.indexOf(i);
        const live = scene === 'ready' || (scene === 'ask' ? hold < 0 && t > 5 + i * .55 : hold < 0 || t > 8 + hold * 1.1), caught = scene === 'again' && hold >= 0 && !live;
        g.save(); if (caught) g.translate(Math.sin(t * 34 + i) * 4, 0);
        g.fillStyle = live ? '#1f5c46' : caught ? '#7a1f2b' : '#26335e'; g.beginPath(); g.roundRect(x, y, 280, 260, 22); g.fill();
        g.lineWidth = 6; g.strokeStyle = live ? '#4ade80' : caught ? '#ffd166' : 'rgba(255,255,255,.14)'; g.stroke();
        window.ElfArt?.draw(g, x + 140, y + 240, { color: COLORS[i % 5], seed: 'call' + i, scale: 2.5, t: t + i * .4, state: live ? 'wave' : 'idle' });
        g.fillStyle = live ? '#16a34a' : '#dc2626'; g.beginPath(); g.arc(x + 242, y + 38, 27, 0, 7); g.fill(); drawMic(x + 242, y + 38, !live);
        if (caught) { g.font = '50px serif'; g.fillText('👀', x + 44, y + 42); }
        g.restore();
      }
    })();
    const [c1, c2, c3, n1, n2, n3, more, bye] = clips;
    say('Everybody, UNMUTE! 🎤', 'Find that little microphone button and click it'); await ask(c1, 5000);
    if (!sing.stop) { go('again'); say('I still see a few on mute… 👀', 'Yes, YOU, behind the cocoa mug!'); await ask(c2, 5000); }
    if (!sing.stop) { go('ready'); say('Now we’re talking! 🎄', 'Jingle Bells, nice and loud. The words will be right here'); await ask(c3, 300); }
    if (!sing.stop) {
      gBox.classList.add('count');
      for (const [i, c] of [n1, n2, n3].entries()) { if (sing.stop) break; say(['1', '2', '3!'][i], ''); await until(Promise.all([speakLine(c.text, c.audio), sleep(950)])); }
      gBox.classList.remove('count');
    }
    if (!sing.stop) {
      showing = photos.filter(p => p.complete && p.naturalWidth);
      const stopPhotos = runPhotos(gBox.querySelector('.sing-ph'), showing);
      go('sing'); gBox.classList.add('song'); for (const S of [JINGLE, WISH]) {
        if (S === WISH) { kick.textContent = '🔔'; lyr.textContent = ''; gBox.classList.remove('song'); say('One more! 🎄', ''); await ask(more, 200); gBox.classList.add('song'); }
        if (sing.stop) break;
        kick.textContent = `🔔 ${S.title} · EVERYBODY SING!`; title.textContent = sub.textContent = '';
        if (!S.voice) { if (ctx) await until(Promise.race([loadSanta(S), sleep(5000)])); }          // never start without Santa because of a slow download
        await until(karaoke(lyr, S));
      }
      stopPhotos();
      gBox.classList.remove('song'); lyr.textContent = '';
    }
    if (!sing.stop) { kick.textContent = '🎄 🎅 🎄'; say('Merry Christmas, everybody!', 'Thank you for playing, and thank you for singing'); await ask(bye, 3500); }
    if (sing.stop) { speechSynthesis?.cancel?.(); promo.audio?.pause(); duck(false); }
    endSong?.(); gBox.classList.add('out'); await sleep(700); alive = false; gBox.className = 'sing hidden'; gBox.innerHTML = ''; sing.on = false;
    if (ctx && playing) { clearTimeout(songTimer); playing = false; songTimer = setTimeout(startMusic, 2500); }
    runAnnouncer();
  }
  /** Polaroids fly in with a camera flash, every 8 beats, and drift away behind the next one. */
  function runPhotos(box, list) {
    if (!list.length) return () => {};
    let i = 0;
    const next = () => {
      const card = el('div', 'ph-card'), side = i % 2 ? 1 : -1; card.style.setProperty('--s', side); card.style.setProperty('--r', (side * (2 + (i * 7) % 5)) + 'deg');
      const img = list[i++ % list.length].cloneNode(); img.alt = ''; card.append(img, el('i', 'ph-flash'));
      for (const c of box.children) { if (c.classList.contains('back')) c.classList.add('gone'); c.classList.add('back'); }
      box.append(card); while (box.children.length > 3) box.firstChild.remove();
    };
    next(); const timer = setInterval(next, 8 * 60000 / JINGLE.bpm);
    return () => { clearInterval(timer); box.replaceChildren(); };
  }
  let endSong = null;
  function karaoke(box, S) {
    const singLines = S.parts, bar = S.bar || 4, pick = S.pick || 0;
    const beat = 60 / S.bpm, lead = 0.5, real = ctx?.state === 'running', clock = () => (real ? ctx.currentTime : performance.now() / 1000), start = clock() + lead, total = S.mel.reduce((a, [, n]) => a + n, 0);
    if (real) {
      stopCarol();                                         // any background carol makes way
      const out = ctx.createGain(); out.gain.value = Math.max(0.35, audioCfg.volume) * 0.9; out.connect(ctx.destination); bus = out;
      let b = 0; for (const [f, n] of S.mel) { bell(start + b * beat, f, n * beat, 0.15); bell(start + b * beat, f * 2, n * beat, 0.05); b += n; }
      S.chords.split(' ').forEach((c, i) => {
        const t = start + (pick + i * bar) * beat;
        CH[c].forEach(n => pad(t, freq(n), bar * beat, 0.035));
        for (const k of bar === 4 ? [0, 2] : [0]) pad(t + k * beat, freq(CH[c][0]) / 2, beat, 0.09);
        for (let k = 0; k < bar; k++) sleigh(t + k * beat);
      });
      if (S.voice && audioCfg.voice) {                  // Santa leads the singing
        const v = ctx.createBufferSource(), vg = ctx.createGain(); v.buffer = S.voice; vg.gain.value = 1.2; v.connect(vg); vg.connect(out); v.start(start - SANTA_PAD);
        console.log('🎅 Santa is singing', S.title);
      }
      endSong = () => { endSong = null; out.gain.setTargetAtTime(0, ctx.currentTime, 0.15); setTimeout(() => out.disconnect(), 1200); };
    }
    let shown = -1, spans = [];
    return new Promise(done => (function frame() {
      const b = (clock() - start) / beat;
      if (sing.stop || b > total + 1) return done();
      requestAnimationFrame(frame);
      let i = singLines.findIndex(l => { const z = l[l.length - 1]; return b < z.at + z.len - 0.25; }); if (i < 0) i = singLines.length - 1;   // turn the page just before the next line
      if (i !== shown) {
        shown = i; const now = el('div', 'ly-now'), next = el('div', 'ly-next', singLines[i + 1] ? singLines[i + 1].map(s => s.text + (s.space ? ' ' : '')).join('') : '🎄');
        // whole words light up, even when they're sung over several notes (Merry, Christmas)
        const wordsOf = singLines[i].reduce((ws, s, k, l) => { if (!k || l[k - 1].space) ws.push({ text: '', at: s.at, len: 0 }); const w = ws[ws.length - 1]; w.text += s.text; w.len += s.len; return ws; }, []);
        spans = wordsOf.map(w => { const x = el('span', '', w.text); now.append(x, ' '); return [x, w]; });
        box.replaceChildren(now, next);
        const w = now.offsetWidth, room = gBox.clientWidth * 0.9; if (w > room) now.style.fontSize = Math.floor(108 * room / w) + 'px';   // long lines shrink to fit
      }
      songBeat = Math.max(0, b); const cur = singLines[i].find(s => b >= s.at && b < s.at + s.len), k = cur ? (b - cur.at) / cur.len : 1;
      songMouth += ((cur ? (k < .78 ? 1 : .25) : 0) - songMouth) * .35;                       // mouth opens on every syllable
      for (const [x, s] of spans) x.className = b >= s.at ? (b < s.at + s.len ? 'hit' : 'sung') : '';
    })());
  }

  // ================================================================= 💌 thank-you wall
  const wBox = el('div', 'wall hidden'); ui.appendChild(wBox);
  let wNotes = null, wPage = 0, wTimer = null;
  function renderWall(w) {
    const notes = w?.notes, on = !!notes?.length;
    if (!on) { wBox.classList.add('hidden'); wNotes = null; clearInterval(wTimer); return; }
    const key = JSON.stringify(notes); if (wNotes === key) return; wNotes = key;
    wBox.classList.remove('hidden');
    const pages = []; for (let i = 0; i < notes.length; i += w.per) pages.push(notes.slice(i, i + w.per));
    const rows = pages.length > 1 ? w.per / 3 : Math.ceil(notes.length / 3);
    const show = () => {
      wBox.innerHTML = `<div class="wl-k">💌 THE THANK-YOU WALL</div><div class="wl-sub">${notes.length} thank-you${notes.length === 1 ? '' : 's'} for the people who make this place better</div><div class="wl-grid${rows > 2 ? ' dense' : ''}" style="grid-template-rows:repeat(${rows},minmax(0,1fr));max-height:${rows * 300}px"></div>${pages.length > 1 ? `<div class="wl-dots">${pages.map((_, i) => `<i class="${i === wPage ? 'on' : ''}"></i>`).join('')}</div>` : ''}`;
      const grid = wBox.querySelector('.wl-grid');
      pages[wPage].forEach((n, i) => { const c = el('div', 'wl-card'); c.style.animationDelay = i * .18 + 's'; c.append(el('div', 'wl-to', `To ${n.to}`), el('div', 'wl-text', `“${n.text}”`), el('div', 'wl-from', 'from a secret elf 🤫')); grid.appendChild(c); });
      for (const t of grid.querySelectorAll('.wl-text')) { let px = rows > 2 ? 21 : 25; t.style.fontSize = px + 'px'; while (px > 12 && t.scrollHeight > t.clientHeight + 1) t.style.fontSize = --px + 'px'; }   // long notes shrink, never get cut
      wPage = (wPage + 1) % pages.length;
    };
    wPage = 0; show(); clearInterval(wTimer); if (pages.length > 1) wTimer = setInterval(show, w.ms);
  }

  // ================================================================= 🙋 live suggestion board (lobby)
  const sBox = el('div', 'sugg hidden'); ui.appendChild(sBox);
  function renderSuggest(s) {
    if (!s || phase !== 'lobby') { sBox.classList.add('hidden'); return; }
    sBox.classList.remove('hidden');
    sBox.innerHTML = `<div class="sg-k">🙋 ${s.picking ? 'THE AI IS PICKING THE TOP 10…' : 'WHAT SHOULD WE ALL ANSWER?'}</div><div class="sg-sub">${s.picking ? '🤖 Reading every idea' : `Suggest a question on your phone and 👍 your favorites · ${s.count} idea${s.count === 1 ? '' : 's'} so far`}</div><div class="sg-list"></div>`;
    const l = sBox.querySelector('.sg-list');
    s.top.forEach(x => { const r = el('div', 'sg-row'); r.append(el('span', 'sg-v', `👍 ${x.votes}`), el('span', 'sg-q', x.text)); l.appendChild(r); });
    if (!s.top.length) l.appendChild(el('div', 'sg-empty', '💡 Be the first to suggest one!'));
  }

  // the big screen never scrolls (some browsers scroll focused elements into view)
  addEventListener('scroll', () => { document.documentElement.scrollTop = 0; document.body.scrollTop = 0; }, true);

  // ================================================================= events from the server
  function wire(socket) {
    socket.on('announce', announce);
    socket.on('promo', ({ scenes }) => playPromo(scenes));
    socket.on('sing', ({ clips, photos, stop }) => { if (stop) sing.stop = true; else playSing(clips, photos); });
    socket.on('state', st => {
      phase = st.phase;
      if (promo.on && !['lobby', 'closed'].includes(phase)) promo.skip = true;       // game started: the intro makes way
      santaVoiceOn = !!st.santaVoice;
      if (st.audio) { const was = audioCfg; audioCfg = { ...audioCfg, ...st.audio }; if (was.music !== audioCfg.music || was.volume !== audioCfg.volume) applyVolume(); if (!audioCfg.voice) speechSynthesis?.cancel?.(); }
      renderWall(st.wall); renderSuggest(st.suggest);
    });
  }
  (function waitSocket() { if (window.__screenSocket) wire(window.__screenSocket); else setTimeout(waitSocket, 50); })();
})();
