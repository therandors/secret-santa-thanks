/* ElfArt — procedural "secret agent" elf renderer (Canvas 2D, no assets).
 *
 *   ElfArt.draw(ctx, x, y, opts)   draws one elf with its feet at (x, y)
 *     opts.color   agent colour (tunic)                         default '#e63946'
 *     opts.seed    string (agentId) → deterministic look
 *     opts.scale   1 ≈ 64px tall                                default 1
 *     opts.state   'walk'|'work'|'wait'|'talk'|'idle'|'cheer'|'wave'   default 'idle'
 *     opts.station station index 0-4 (work animation)           default 0
 *     opts.t       seconds (animation clock)
 *     opts.facing  -1 | 1                                       default 1
 *     extras: opts.phase (walk-cycle phase, radians), opts.speed (0-1 walk amplitude),
 *             opts.mix (0-1 blend into the work/talk pose), opts.speaking (talk: mouth moves),
 *             opts.unmask (0-1: disguise on → popped off; omit for no disguise),
 *             opts.shadow (false to skip the drop shadow), opts.lift (px off the ground)
 *
 *   ElfArt.portrait(canvas, { color, seed, background }) → { stop() }
 *     large, front-facing, idle-animated bust; animates until the canvas leaves the DOM.
 */
(function () {
  'use strict';
  const TAU = Math.PI * 2;

  // ---------- deterministic randomness ----------
  function hash(str) {
    let h = 2166136261 >>> 0;
    str = String(str || 'elf');
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------- colour helpers ----------
  function rgbOf(hex) {
    let h = String(hex || '#e63946').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const n = parseInt(h, 16) || 0;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function shade(hex, amt) {
    const c = rgbOf(hex), t = amt < 0 ? 0 : 255, p = Math.abs(amt);
    return 'rgb(' + Math.round(c[0] + (t - c[0]) * p) + ',' + Math.round(c[1] + (t - c[1]) * p) + ',' + Math.round(c[2] + (t - c[2]) * p) + ')';
  }
  function rgba(hex, a) { const c = rgbOf(hex); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }

  const SKIN = ['#ffe0c2', '#f6c9a0', '#e8b088', '#c98d5e', '#a86b42', '#7d4c2c', '#5c3820'];
  const HAIR = ['#2a1b12', '#4b2e1c', '#7a4a26', '#b5652c', '#d9a85a', '#efe3c8', '#1c1c2a', '#8c2f1e'];
  const HATS = ['#c8102e', '#1f7a4d', '#143a6b', '#f1ece0', '#7b1e3b', '#cf9b1d', '#0f5257', '#3c2a63'];
  const TIGHTS = ['#1e4d3a', '#2b2140', '#6e1423', '#14304f', '#1d1d24', '#3a5a1a'];
  const SCARF = ['#e63946', '#f4d35e', '#2a9d8f', '#f7f7f2', '#9b5de5', '#00bbf9', '#ff7b00', '#7bd389'];
  const ORN = ['#e63946', '#ffd166', '#06d6a0', '#4cc9f0', '#f15bb5', '#f8f9fa'];

  const looks = new Map();
  function getLook(seed, color) {
    const key = seed + '|' + color;
    let L = looks.get(key);
    if (L) return L;
    const r = rng(hash(seed));
    const pick = a => a[Math.floor(r() * a.length)];
    const body = color || '#e63946';
    L = {
      body, bodyDark: shade(body, -0.38), bodyDeep: shade(body, -0.55), bodyLight: shade(body, 0.35),
      skin: pick(SKIN), hair: pick(HAIR), hairStyle: Math.floor(r() * 5),
      hat: Math.floor(r() * 6), hatColor: pick(HATS), trim: '#fbf7ee',
      acc: Math.floor(r() * 8), scarf: r() < 0.55, scarfColor: pick(SCARF), scarfStripe: pick(SCARF),
      tights: pick(TIGHTS), boots: r() < 0.5 ? '#3b2417' : '#1b1b26',
      blinkOff: r() * 5, blinkPeriod: 2.8 + r() * 2.4, fidgetOff: r() * 9, fidgetKind: Math.floor(r() * 3),
      prop: pick(ORN), prop2: pick(ORN), breath: r() * TAU,
    };
    L.skinShade = shade(L.skin, -0.18);
    L.hatDark = shade(L.hatColor, -0.3);
    L.hatLight = shade(L.hatColor, 0.25);
    L.hairDark = shade(L.hair, -0.25);
    if (L.hatColor === '#f1ece0') L.trim = '#c8102e';
    if (looks.size > 600) looks.clear();
    looks.set(key, L);
    return L;
  }

  // ---------- scratch (no per-frame allocation) ----------
  const P = { bob: 0, lean: 0, sy: 1, legF: 0, legB: 0, kneeF: 0, kneeB: 0,
    aF1: 0, aF2: 0, aB1: 0, aB2: 0, tilt: 0, look: 0, lookY: 0, mouth: 0, blink: 0, smile: 1 };
  const T = { bob: 0, lean: 0, aF1: 0, aF2: 0, aB1: 0, aB2: 0, legF: 0, legB: 0, tilt: 0, look: 0, lookY: 0, mouth: 0 };
  const HAND = { x: 0, y: 0 }, HANDB = { x: 0, y: 0 };

  const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
  const lerp = (a, b, k) => a + (b - a) * k;
  function easeOutBack(x) { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); }

  function computePose(L, o, t) {
    const state = o.state || 'idle';
    const breath = Math.sin(t * 2.2 + L.breath);
    // --- base idle pose
    P.bob = 0; P.lean = 0; P.sy = 1 + breath * 0.012;
    P.legF = 0; P.legB = 0; P.kneeF = 0; P.kneeB = 0;
    P.aF1 = 0.14 + Math.sin(t * 1.3 + L.breath) * 0.04; P.aF2 = P.aF1 + 0.18;
    P.aB1 = -0.12 - Math.sin(t * 1.3 + L.breath) * 0.04; P.aB2 = P.aB1 + 0.2;
    P.tilt = 0; P.look = 0; P.lookY = 0; P.mouth = 0; P.smile = 1;

    // blink
    const bp = (t + L.blinkOff) % L.blinkPeriod;
    P.blink = bp < 0.14 ? Math.sin(bp / 0.14 * Math.PI) : 0;

    if (state === 'idle' || state === 'wave') {
      // idle fidgets: glance around, little hop, or weight shift
      const fc = (t + L.fidgetOff) % 7;
      if (fc < 1.6) {
        const u = fc / 1.6, env = Math.sin(u * Math.PI);
        if (L.fidgetKind === 0) { P.look = Math.sin(u * TAU) * 2.2 * env; }
        else if (L.fidgetKind === 1) { const h = Math.max(0, Math.sin(u * Math.PI * 2)); P.bob = -h * 4; P.sy = 1 + (u > 0.45 && u < 0.55 ? -0.06 : h * 0.04); }
        else { P.tilt = env * 0.12; P.legF = env * 0.15; P.aF1 += env * 0.2; }
      }
      if (state === 'wave') {
        P.aF1 = 2.5 + Math.sin(t * 9) * 0.05; P.aF2 = 2.9 + Math.sin(t * 9) * 0.45; P.smile = 1.4; P.tilt = 0.06;
      }
      return;
    }

    if (state === 'walk') {
      const ph = o.phase != null ? o.phase : t * 9;
      const amp = o.speed != null ? o.speed : 1;
      const s = Math.sin(ph), c = Math.cos(ph);
      P.legF = s * 0.62 * amp; P.legB = -s * 0.62 * amp;
      P.kneeF = Math.max(0, -c) * 0.7 * amp; P.kneeB = Math.max(0, c) * 0.7 * amp;
      P.bob = -Math.abs(c) * 2.0 * amp;
      P.sy = 1 + Math.cos(ph * 2) * 0.035 * amp;
      P.aF1 = lerp(P.aF1, -s * 0.75, amp); P.aF2 = P.aF1 + 0.35;
      P.aB1 = lerp(P.aB1, s * 0.75, amp); P.aB2 = P.aB1 + 0.35;
      P.lean = 0.06 * amp;
      return;
    }

    if (state === 'cheer') {
      const j = Math.abs(Math.sin(t * 4.6));
      P.bob = -j * 7; P.sy = 1 + (j < 0.2 ? -0.08 * (1 - j / 0.2) : j * 0.05);
      P.aF1 = 2.65 + Math.sin(t * 9.2) * 0.22; P.aF2 = P.aF1 + 0.15;
      P.aB1 = -2.65 - Math.sin(t * 9.2 + 1) * 0.22; P.aB2 = P.aB1 - 0.15;
      P.legF = 0.18 * j; P.legB = -0.18 * j; P.kneeF = 0.5 * j; P.kneeB = 0.5 * j;
      P.mouth = 0.8; P.smile = 1.5;
      return;
    }

    // --- target pose for work / wait / talk, blended by mix
    T.bob = 0; T.lean = 0; T.legF = 0; T.legB = 0; T.tilt = 0; T.look = 0; T.lookY = 0; T.mouth = 0;
    T.aF1 = P.aF1; T.aF2 = P.aF2; T.aB1 = P.aB1; T.aB2 = P.aB2;
    if (state === 'talk') {
      const speaking = o.speaking !== false;
      if (speaking) {
        T.aF1 = 0.7 + Math.sin(t * 3.1) * 0.45; T.aF2 = T.aF1 + 0.9 + Math.sin(t * 5.3) * 0.35;
        T.aB1 = 0.25 + Math.sin(t * 2.3 + 1) * 0.25; T.aB2 = T.aB1 + 0.5;
        T.bob = Math.sin(t * 6) * 0.7; T.tilt = Math.sin(t * 1.7) * 0.06;
        const m = Math.abs(Math.sin(t * 11)) * (0.6 + 0.4 * Math.sin(t * 3.7));
        T.mouth = m > 0.25 ? m : 0;
      } else {
        T.aF1 = 0.25; T.aF2 = 1.2; T.aB1 = 0.4; T.aB2 = 1.4; // arms folded-ish, listening
        T.tilt = Math.sin(t * 2.4) * 0.05; T.bob = Math.max(0, Math.sin(t * 2.4)) * 0.8; // nodding
      }
      P.smile = 1.2;
    } else if (state === 'wait') {
      T.aF1 = 0.9; T.aF2 = Math.PI + 0.9; // hand under chin
      T.aB1 = 0.55; T.aB2 = 1.55;
      T.tilt = 0.09; T.lookY = -1.1; T.look = 0.8 + Math.sin(t * 0.9) * 0.6;
      T.legF = Math.max(0, Math.sin(t * 7)) * 0.12; // foot tap
      P.smile = 0.6;
    } else if (state === 'work') {
      const st = o.station | 0;
      if (st === 0) { // gift wrapping
        T.aF1 = 0.95 + Math.sin(t * 5) * 0.16; T.aF2 = 1.75 + Math.sin(t * 5 + 0.7) * 0.25;
        T.aB1 = 0.85 + Math.sin(t * 5 + Math.PI) * 0.16; T.aB2 = 1.55 + Math.sin(t * 5 + 2) * 0.2;
        T.bob = Math.sin(t * 5) * 0.5; T.lookY = 1.2; T.look = 1.4;
      } else if (st === 1) { // mixing / kneading dough
        T.aB1 = 0.75; T.aB2 = 1.65;
        T.aF1 = 0.8 + Math.sin(t * 7) * 0.2; T.aF2 = 1.25 + Math.cos(t * 7) * 0.32;
        T.bob = Math.sin(t * 7) * 0.5; T.lookY = 1.2; T.look = 1.2;
      } else if (st === 2) { // hanging ornaments
        T.aF1 = 2.45 + Math.sin(t * 2.2) * 0.18; T.aF2 = 2.85 + Math.sin(t * 2.2 + 0.5) * 0.22;
        T.aB1 = 0.3; T.aB2 = 0.6;
        T.bob = -2 - Math.sin(t * 2.2) * 1.4; T.lookY = -1.5; T.look = 1.4;
      } else if (st === 3) { // rolling a snowball
        T.lean = 0.26; T.aF1 = 1.15 + Math.sin(t * 3) * 0.14; T.aF2 = 1.35 + Math.sin(t * 3) * 0.12;
        T.aB1 = 1.0 + Math.sin(t * 3) * 0.14; T.aB2 = 1.25;
        T.legF = Math.sin(t * 3) * 0.22; T.legB = -Math.sin(t * 3) * 0.22; T.lookY = 1.5; T.look = 1.3;
      } else { // feeding reindeer
        T.aF1 = 1.4 + Math.sin(t * 4) * 0.08; T.aF2 = 1.55 + Math.sin(t * 6) * 0.12;
        T.aB1 = -0.5; T.aB2 = 0.9; T.look = 1.6; T.tilt = Math.sin(t * 1.5) * 0.05;
      }
      P.smile = 1.1;
    }
    const k = o.mix != null ? clamp01(o.mix) : 1;
    P.bob = lerp(P.bob, T.bob, k); P.lean = lerp(P.lean, T.lean, k);
    P.aF1 = lerp(P.aF1, T.aF1, k); P.aF2 = lerp(P.aF2, T.aF2, k);
    P.aB1 = lerp(P.aB1, T.aB1, k); P.aB2 = lerp(P.aB2, T.aB2, k);
    P.legF = lerp(P.legF, T.legF, k); P.legB = lerp(P.legB, T.legB, k);
    P.tilt = lerp(P.tilt, T.tilt, k); P.look = lerp(P.look, T.look, k);
    P.lookY = lerp(P.lookY, T.lookY, k); P.mouth = T.mouth * k;
  }

  // ---------- body parts ----------
  function leg(ctx, hx, hy, a, knee, L) {
    const kx = hx + Math.sin(a) * 6.5, ky = hy + Math.cos(a) * 6.5;
    const a2 = a - knee;
    const fx = kx + Math.sin(a2) * 6.8, fy = ky + Math.cos(a2) * 6.8;
    ctx.strokeStyle = L.tights; ctx.lineWidth = 4.4;
    ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(kx, ky); ctx.lineTo(fx, fy); ctx.stroke();
    // curly-toed boot
    ctx.fillStyle = L.boots;
    ctx.beginPath();
    ctx.moveTo(fx - 3, fy - 2.6);
    ctx.quadraticCurveTo(fx + 4, fy - 3.2, fx + 6.2, fy - 1.2);
    ctx.quadraticCurveTo(fx + 8.6, fy - 3.8, fx + 7.4, fy - 5.2);
    ctx.quadraticCurveTo(fx + 9.6, fy - 4, fx + 7.8, fy + 0.4);
    ctx.quadraticCurveTo(fx + 3, fy + 1.8, fx - 3, fy + 1.2);
    ctx.closePath(); ctx.fill();
  }

  function arm(ctx, sx, sy, a1, a2, sleeve, skin, out) {
    const ex = sx + Math.sin(a1) * 7.2, ey = sy + Math.cos(a1) * 7.2;
    const hx = ex + Math.sin(a2) * 6.6, hy = ey + Math.cos(a2) * 6.6;
    ctx.strokeStyle = sleeve; ctx.lineWidth = 4.3;
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.lineTo(hx, hy); ctx.stroke();
    ctx.fillStyle = skin;
    ctx.beginPath(); ctx.arc(hx, hy, 2.45, 0, TAU); ctx.fill();
    out.x = hx; out.y = hy;
  }

  function star(ctx, x, y, r1, r2, n, rot) {
    ctx.beginPath();
    for (let i = 0; i < n * 2; i++) {
      const r = i & 1 ? r2 : r1, a = rot + i * Math.PI / n;
      if (i) ctx.lineTo(x + Math.sin(a) * r, y - Math.cos(a) * r); else ctx.moveTo(x + Math.sin(a) * r, y - Math.cos(a) * r);
    }
    ctx.closePath();
  }

  function drawTorso(ctx, L) {
    // tunic
    ctx.fillStyle = L.body;
    ctx.beginPath();
    ctx.moveTo(-6.5, -32);
    ctx.quadraticCurveTo(-8.5, -24, -11, -15.5);
    ctx.lineTo(-7.3, -12.6); ctx.lineTo(-3.7, -15.2); ctx.lineTo(0, -12.4); ctx.lineTo(3.7, -15.2); ctx.lineTo(7.3, -12.6);
    ctx.lineTo(11, -15.5);
    ctx.quadraticCurveTo(8.5, -24, 6.5, -32);
    ctx.quadraticCurveTo(0, -34.5, -6.5, -32);
    ctx.fill();
    // shading on the back side
    ctx.fillStyle = L.bodyDark; ctx.globalAlpha *= 0.45;
    ctx.beginPath(); ctx.moveTo(-6.5, -32); ctx.quadraticCurveTo(-8.5, -24, -11, -15.5); ctx.lineTo(-7.3, -12.6); ctx.lineTo(-4.5, -14.8);
    ctx.quadraticCurveTo(-5.5, -24, -3.5, -32.6); ctx.fill();
    ctx.globalAlpha /= 0.45;
    // belt
    ctx.fillStyle = '#1b1420'; ctx.fillRect(-9.6, -19.6, 19.2, 3.1);
    ctx.fillStyle = '#f2c14e'; ctx.fillRect(1, -20.2, 4.4, 4.2);
    ctx.fillStyle = '#1b1420'; ctx.fillRect(2.2, -19.1, 2, 2);
    // zig-zag collar
    ctx.fillStyle = L.bodyLight;
    ctx.beginPath();
    ctx.moveTo(-7.2, -32.4); ctx.lineTo(-5, -28.6); ctx.lineTo(-2.5, -31.2); ctx.lineTo(0, -28); ctx.lineTo(2.5, -31.2); ctx.lineTo(5, -28.6); ctx.lineTo(7.2, -32.4);
    ctx.quadraticCurveTo(0, -35, -7.2, -32.4); ctx.fill();
    // agent badge
    ctx.fillStyle = '#ffd166'; star(ctx, 4.6, -24.4, 2.3, 1, 5, 0); ctx.fill();
  }

  function drawScarf(ctx, L, t, speed) {
    const flap = Math.sin(t * 8) * 1.6 * (0.3 + speed), back = 4 + speed * 6;
    ctx.fillStyle = L.scarfColor;
    ctx.beginPath();
    ctx.moveTo(-3, -31); ctx.quadraticCurveTo(-3 - back * 0.6, -29 + flap * 0.4, -3 - back, -25 + flap);
    ctx.lineTo(-1 - back, -22.5 + flap); ctx.quadraticCurveTo(-1 - back * 0.4, -27, 1, -29.5); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(-7.8, -33.5); ctx.quadraticCurveTo(0, -30.4, 7.8, -33.5); ctx.lineTo(7.4, -30.2);
    ctx.quadraticCurveTo(0, -27.4, -7.4, -30.2); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = L.scarfStripe; ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.moveTo(-3.5, -33); ctx.lineTo(-3.5, -29); ctx.moveTo(2.5, -32.6); ctx.lineTo(2.5, -28.8); ctx.stroke();
  }

  function drawHead(ctx, L, o, t) {
    const hx = 0, hy = -43.5, fx = 1.6 + P.look, fy = P.lookY * 0.5;
    // ears
    ctx.fillStyle = L.skin;
    ctx.beginPath(); ctx.moveTo(-9.5, -46.5); ctx.quadraticCurveTo(-17, -50, -19.5, -53.5); ctx.quadraticCurveTo(-15, -43, -9.8, -40.2); ctx.fill();
    ctx.beginPath(); ctx.moveTo(9.5, -46.5); ctx.quadraticCurveTo(17, -50, 19.5, -53.5); ctx.quadraticCurveTo(15, -43, 9.8, -40.2); ctx.fill();
    ctx.fillStyle = 'rgba(232,120,120,0.45)';
    ctx.beginPath(); ctx.moveTo(-10.5, -45.5); ctx.quadraticCurveTo(-15.5, -48.4, -17, -50.6); ctx.quadraticCurveTo(-14, -44, -10.5, -42.4); ctx.fill();
    ctx.beginPath(); ctx.moveTo(10.5, -45.5); ctx.quadraticCurveTo(15.5, -48.4, 17, -50.6); ctx.quadraticCurveTo(14, -44, 10.5, -42.4); ctx.fill();
    // braids/pigtails sit behind the head
    if (L.hairStyle === 3) {
      ctx.fillStyle = L.hair;
      ctx.beginPath(); ctx.ellipse(-10.5, -38, 3.4, 5.5, 0.2, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.ellipse(10.5, -38, 3.4, 5.5, -0.2, 0, TAU); ctx.fill();
    }
    // face
    ctx.fillStyle = L.skin;
    ctx.beginPath(); ctx.ellipse(hx, hy, 11.2, 11.6, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = L.skinShade; ctx.globalAlpha *= 0.35;
    ctx.beginPath(); ctx.ellipse(hx - 4.5, hy + 1, 6.5, 10, 0, Math.PI * 0.5, Math.PI * 1.5); ctx.fill();
    ctx.globalAlpha /= 0.35;

    const ex = fx, ey = hy + 0.5 + fy;
    const hideEyes = L.acc === 7 && !(o.unmask != null && o.unmask < 0.55);
    if (!hideEyes) {
      const ry = 2.3 * (1 - P.blink * 0.92);
      ctx.fillStyle = '#1d1a2b';
      ctx.beginPath(); ctx.ellipse(ex - 4.1, ey, 1.75, ry, 0, 0, TAU); ctx.ellipse(ex + 4.1, ey, 1.75, ry, 0, 0, TAU); ctx.fill();
      if (P.blink < 0.5) {
        ctx.fillStyle = '#fff';
        ctx.beginPath(); ctx.arc(ex - 3.6, ey - 0.9, 0.65, 0, TAU); ctx.arc(ex + 4.6, ey - 0.9, 0.65, 0, TAU); ctx.fill();
      }
    }
    // cheeks
    ctx.fillStyle = 'rgba(255,105,120,0.38)';
    ctx.beginPath(); ctx.ellipse(ex - 6.6, hy + 4, 2.4, 1.5, 0, 0, TAU); ctx.ellipse(ex + 6.6, hy + 4, 2.4, 1.5, 0, 0, TAU); ctx.fill();
    // nose
    ctx.fillStyle = L.skinShade;
    ctx.beginPath(); ctx.ellipse(ex + 0.7, hy + 2.8 + fy * 0.5, 1.8, 1.4, 0, 0, TAU); ctx.fill();
    // mouth
    const my = hy + 6.2 + fy * 0.4;
    if (P.mouth > 0.05) {
      ctx.fillStyle = '#5b1a2a';
      ctx.beginPath(); ctx.ellipse(ex + 0.4, my + 0.4, 2.3, 0.6 + P.mouth * 1.9, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = '#ff8fa3';
      ctx.beginPath(); ctx.ellipse(ex + 0.4, my + 0.9 + P.mouth * 0.9, 1.3, 0.4 + P.mouth * 0.5, 0, 0, TAU); ctx.fill();
    } else {
      ctx.strokeStyle = '#5b1a2a'; ctx.lineWidth = 1.05;
      ctx.beginPath(); ctx.arc(ex + 0.4, my - 1.6, 2.6, Math.PI * (0.5 - 0.22 * P.smile), Math.PI * (0.5 + 0.22 * P.smile)); ctx.stroke();
    }
    drawHair(ctx, L);
  }

  function drawHair(ctx, L) {
    ctx.fillStyle = L.hair;
    switch (L.hairStyle) {
      case 0: // straight bangs
        ctx.beginPath(); ctx.moveTo(-10.8, -48); ctx.quadraticCurveTo(-8, -41, -5, -46); ctx.quadraticCurveTo(-2, -41.5, 1, -46.2);
        ctx.quadraticCurveTo(4, -41.5, 7, -46); ctx.quadraticCurveTo(9.5, -42, 10.8, -48); ctx.lineTo(10.8, -51); ctx.lineTo(-10.8, -51); ctx.fill(); break;
      case 1: // side swoop
        ctx.beginPath(); ctx.moveTo(-11, -49); ctx.quadraticCurveTo(-4, -51, 9, -42.5); ctx.quadraticCurveTo(10.5, -47, 11, -51); ctx.lineTo(-11, -51.5); ctx.fill(); break;
      case 2: // curls
        for (let i = 0; i < 6; i++) { ctx.beginPath(); ctx.arc(-9 + i * 3.6, -48.3 + (i & 1) * 1.2, 2.6, 0, TAU); ctx.fill(); }
        break;
      case 3: // pigtails fringe
        ctx.beginPath(); ctx.moveTo(-11, -47); ctx.quadraticCurveTo(0, -43.5, 11, -47); ctx.lineTo(11, -51); ctx.lineTo(-11, -51); ctx.fill(); break;
      default: // short crop + sideburns
        ctx.fillRect(-11, -49, 2.2, 6); ctx.fillRect(8.8, -49, 2.2, 6);
    }
  }

  function drawHat(ctx, L, t, speed) {
    const sway = Math.sin(t * 3.1) * 1.2 + speed * 3;
    switch (L.hat) {
      case 0: { // classic floppy elf hat
        ctx.fillStyle = L.hatColor;
        ctx.beginPath(); ctx.moveTo(-11.5, -50);
        ctx.quadraticCurveTo(-8, -66, 2, -71);
        ctx.quadraticCurveTo(-9 - sway, -72, -17 - sway, -63 + sway * 0.4);
        ctx.quadraticCurveTo(-5 - sway * 0.4, -66, -3, -60);
        ctx.quadraticCurveTo(3, -63, 11.5, -50); ctx.closePath(); ctx.fill();
        ctx.fillStyle = L.hatDark; ctx.globalAlpha *= 0.5;
        ctx.beginPath(); ctx.moveTo(-3, -60); ctx.quadraticCurveTo(3, -63, 11.5, -50); ctx.lineTo(5, -50); ctx.quadraticCurveTo(2, -58, -3, -60); ctx.fill();
        ctx.globalAlpha /= 0.5;
        ctx.fillStyle = L.trim;
        ctx.beginPath(); ctx.arc(-17 - sway, -63 + sway * 0.4, 3.3, 0, TAU); ctx.fill();
        rr(ctx, -12.8, -53.5, 25.6, 5.6, 2.8); ctx.fill();
        break;
      }
      case 1: { // striped beanie
        ctx.fillStyle = L.hatColor;
        ctx.beginPath(); ctx.ellipse(0, -51, 11.8, 10, 0, Math.PI, TAU); ctx.fill();
        ctx.fillStyle = L.trim;
        ctx.fillRect(-10.4, -56.5, 20.8, 2.2);
        ctx.fillRect(-7, -59.8, 14, 1.8);
        ctx.fillStyle = L.hatDark; rr(ctx, -12.6, -53.5, 25.2, 5.5, 2.4); ctx.fill();
        ctx.fillStyle = L.trim; ctx.beginPath(); ctx.arc(Math.sin(t * 3) * 0.8, -62.5, 3.7, 0, TAU); ctx.fill();
        break;
      }
      case 2: { // tall cone with bell
        const tipx = 2 - sway * 0.6;
        ctx.fillStyle = L.hatColor;
        ctx.beginPath(); ctx.moveTo(-11.4, -50); ctx.quadraticCurveTo(-3, -66, tipx, -78); ctx.quadraticCurveTo(5, -64, 11.4, -50); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = L.trim; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(-7, -58); ctx.quadraticCurveTo(0, -56, 7.4, -59); ctx.moveTo(-3.6, -66); ctx.quadraticCurveTo(1, -64.5, 4.6, -67); ctx.stroke();
        ctx.fillStyle = L.trim; rr(ctx, -12.8, -53.5, 25.6, 5.4, 2.6); ctx.fill();
        ctx.fillStyle = '#f2c14e'; ctx.beginPath(); ctx.arc(tipx, -78.5, 2.8, 0, TAU); ctx.fill();
        ctx.fillStyle = '#fff6c9'; ctx.beginPath(); ctx.arc(tipx - 0.8, -79.4, 0.9, 0, TAU); ctx.fill();
        break;
      }
      case 3: { // aviator / trapper with goggles
        ctx.fillStyle = '#6b4226';
        ctx.beginPath(); ctx.ellipse(0, -50.5, 12.4, 10.4, 0, Math.PI, TAU); ctx.fill();
        ctx.beginPath(); ctx.moveTo(-12.4, -50.5); ctx.lineTo(-12.6, -40); ctx.quadraticCurveTo(-10, -37.5, -8.6, -40.5); ctx.lineTo(-8.4, -50); ctx.fill();
        ctx.beginPath(); ctx.moveTo(12.4, -50.5); ctx.lineTo(12.6, -40); ctx.quadraticCurveTo(10, -37.5, 8.6, -40.5); ctx.lineTo(8.4, -50); ctx.fill();
        ctx.fillStyle = '#f3e6cf'; rr(ctx, -12.8, -52.5, 25.6, 3.6, 1.8); ctx.fill();
        ctx.fillStyle = '#2b2b33'; ctx.fillRect(-11.5, -57.6, 23, 2.2);
        ctx.fillStyle = '#c9963a';
        ctx.beginPath(); ctx.arc(-4.2, -57, 4, 0, TAU); ctx.arc(4.8, -57, 4, 0, TAU); ctx.fill();
        ctx.fillStyle = '#7fe3ff';
        ctx.beginPath(); ctx.arc(-4.2, -57, 2.7, 0, TAU); ctx.arc(4.8, -57, 2.7, 0, TAU); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.8)';
        ctx.beginPath(); ctx.arc(-5.2, -58, 0.9, 0, TAU); ctx.arc(3.8, -58, 0.9, 0, TAU); ctx.fill();
        break;
      }
      case 4: { // spy beret
        ctx.fillStyle = L.hatDark;
        ctx.beginPath(); ctx.ellipse(1.5, -52.5, 13.4, 5.6, -0.16, 0, TAU); ctx.fill();
        ctx.fillStyle = L.hatColor;
        ctx.beginPath(); ctx.ellipse(1.8, -54, 12.6, 4.8, -0.16, Math.PI * 1.02, Math.PI * 2.02); ctx.fill();
        ctx.fillStyle = L.hatDark; ctx.fillRect(1.3, -60.4, 1.8, 3.4);
        break;
      }
      default: { // mini top hat with holly
        ctx.fillStyle = '#1f1d2b';
        ctx.beginPath(); ctx.ellipse(0, -51.6, 13.8, 2.9, 0, 0, TAU); ctx.fill();
        rr(ctx, -8.2, -68, 16.4, 16.8, 1.6); ctx.fill();
        ctx.fillStyle = '#c8102e'; ctx.fillRect(-8.2, -56.6, 16.4, 3);
        ctx.fillStyle = '#2f8f4e';
        ctx.beginPath(); ctx.ellipse(3.6, -56.4, 3, 1.4, 0.5, 0, TAU); ctx.ellipse(6.2, -55.8, 3, 1.4, -0.4, 0, TAU); ctx.fill();
        ctx.fillStyle = '#ff3b4e'; ctx.beginPath(); ctx.arc(4.8, -55.2, 1.3, 0, TAU); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(-6.5, -67, 2.6, 10);
      }
    }
  }

  function drawAccessory(ctx, L, t) {
    const ex = 1.6 + P.look, ey = -43 + P.lookY * 0.5;
    switch (L.acc) {
      case 1: { // sunglasses
        ctx.fillStyle = '#121222';
        rr(ctx, ex - 8.2, ey - 2.6, 6.6, 4.8, 2); ctx.fill();
        rr(ctx, ex + 1.6, ey - 2.6, 6.6, 4.8, 2); ctx.fill();
        ctx.fillRect(ex - 1.8, ey - 2, 3.6, 1.1);
        ctx.strokeStyle = 'rgba(160,220,255,0.75)'; ctx.lineWidth = 0.8;
        ctx.beginPath(); ctx.moveTo(ex - 6.6, ey - 1.3); ctx.lineTo(ex - 4.6, ey - 1.3); ctx.moveTo(ex + 3.2, ey - 1.3); ctx.lineTo(ex + 5.2, ey - 1.3); ctx.stroke();
        break;
      }
      case 2: { // headset with mic
        ctx.fillStyle = '#26262f';
        ctx.beginPath(); ctx.ellipse(-10.6, -43.5, 2.6, 3.8, 0, 0, TAU); ctx.fill();
        ctx.strokeStyle = '#26262f'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(-10.4, -40.5); ctx.quadraticCurveTo(-8, -34.5, ex - 2, -36.6); ctx.stroke();
        ctx.fillStyle = '#3ddc97'; ctx.beginPath(); ctx.arc(ex - 2, -36.6, 1.3, 0, TAU); ctx.fill();
        ctx.fillStyle = (Math.sin(t * 6) > 0) ? '#ff4d6d' : '#7a1f2e'; ctx.beginPath(); ctx.arc(-10.6, -44.5, 0.8, 0, TAU); ctx.fill();
        break;
      }
      case 3: { // bowtie
        ctx.fillStyle = '#c8102e';
        ctx.beginPath(); ctx.moveTo(0, -31.5); ctx.lineTo(-5, -34); ctx.lineTo(-5, -29); ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.moveTo(0, -31.5); ctx.lineTo(5, -34); ctx.lineTo(5, -29); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#8a0b20'; ctx.beginPath(); ctx.arc(0, -31.5, 1.4, 0, TAU); ctx.fill();
        break;
      }
      case 4: { // secret-service earpiece
        ctx.strokeStyle = 'rgba(230,240,255,0.85)'; ctx.lineWidth = 0.7;
        ctx.beginPath(); ctx.moveTo(-10, -42);
        for (let i = 1; i <= 8; i++) ctx.lineTo(-10.5 - (i & 1 ? 1.2 : -0.6), -42 + i * 1.3);
        ctx.stroke();
        ctx.fillStyle = '#1d1d26'; ctx.beginPath(); ctx.arc(-10.4, -42.5, 1.5, 0, TAU); ctx.fill();
        break;
      }
      case 5: { // monocle
        ctx.strokeStyle = '#e0b040'; ctx.lineWidth = 1.1;
        ctx.beginPath(); ctx.arc(ex + 4.1, ey + 0.4, 3.4, 0, TAU); ctx.stroke();
        ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(ex + 7.2, ey + 1.6); ctx.quadraticCurveTo(ex + 9, ey + 8, ex + 5, ey + 12); ctx.stroke();
        ctx.fillStyle = 'rgba(200,240,255,0.25)'; ctx.beginPath(); ctx.arc(ex + 4.1, ey + 0.4, 3, 0, TAU); ctx.fill();
        break;
      }
      case 6: { // handlebar mustache
        ctx.fillStyle = L.hairStyle === 4 ? '#3a2a20' : L.hairDark;
        const mx = ex + 0.6, my = -38.6 + P.lookY * 0.25;
        ctx.beginPath(); ctx.moveTo(mx, my - 0.8);
        ctx.quadraticCurveTo(mx - 3, my - 2.4, mx - 5.6, my - 0.2); ctx.quadraticCurveTo(mx - 7.2, my - 2.2, mx - 6.6, my - 3.2);
        ctx.quadraticCurveTo(mx - 7.8, my + 1.6, mx - 3.2, my + 0.8); ctx.quadraticCurveTo(mx - 1, my + 0.6, mx, my + 0.2);
        ctx.quadraticCurveTo(mx + 1, my + 0.6, mx + 3.2, my + 0.8); ctx.quadraticCurveTo(mx + 7.8, my + 1.6, mx + 6.6, my - 3.2);
        ctx.quadraticCurveTo(mx + 7.2, my - 2.2, mx + 5.6, my - 0.2); ctx.quadraticCurveTo(mx + 3, my - 2.4, mx, my - 0.8); ctx.fill();
        break;
      }
      case 7: { // night-vision goggles
        ctx.fillStyle = '#20232b'; ctx.fillRect(-11.2, ey - 1.8, 22.4, 3.2);
        rr(ctx, ex - 8.6, ey - 3.4, 7.4, 6.6, 2.2); ctx.fill();
        rr(ctx, ex + 1.2, ey - 3.4, 7.4, 6.6, 2.2); ctx.fill();
        const g = 0.65 + Math.sin(t * 3) * 0.2;
        ctx.fillStyle = 'rgba(80,255,140,' + g + ')';
        ctx.beginPath(); ctx.arc(ex - 4.9, ey, 2.3, 0, TAU); ctx.arc(ex + 4.9, ey, 2.3, 0, TAU); ctx.fill();
        ctx.fillStyle = '#eaffef'; ctx.beginPath(); ctx.arc(ex - 5.6, ey - 0.8, 0.7, 0, TAU); ctx.arc(ex + 4.2, ey - 0.8, 0.7, 0, TAU); ctx.fill();
        break;
      }
      default: break;
    }
  }

  // disguise pieces (fedora, groucho glasses, trench collar) with pop-off progress p
  function drawDisguise(ctx, p) {
    const a = p < 0.6 ? 1 : clamp01(1 - (p - 0.6) / 0.4);
    if (a <= 0) return;
    const ga = ctx.globalAlpha; ctx.globalAlpha = ga * a;
    // trench collar
    ctx.save(); ctx.translate(-p * 14, p * p * 50); ctx.rotate(-p * 1.4);
    ctx.fillStyle = '#c2a26b';
    ctx.beginPath(); ctx.moveTo(-8.5, -34); ctx.lineTo(-1, -27); ctx.lineTo(-3, -24); ctx.lineTo(-10, -26); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(8.5, -34); ctx.lineTo(1, -27); ctx.lineTo(3, -24); ctx.lineTo(10, -26); ctx.closePath(); ctx.fill();
    ctx.restore();
    // groucho glasses
    ctx.save(); ctx.translate(-p * 46, -p * 30 + p * p * 70); ctx.rotate(-p * 5);
    ctx.strokeStyle = '#111'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(-2.5, -43, 3.6, 0, TAU); ctx.moveTo(10.2, -43); ctx.arc(6.6, -43, 3.6, 0, TAU); ctx.moveTo(1.1, -43.5); ctx.lineTo(3, -43.5); ctx.stroke();
    ctx.fillStyle = '#ffb3a7'; ctx.beginPath(); ctx.ellipse(2.4, -39.6, 2.6, 3.2, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#1a1210';
    ctx.beginPath(); ctx.moveTo(-4, -36.2); ctx.quadraticCurveTo(2.4, -39.2, 8.8, -36.2); ctx.quadraticCurveTo(2.4, -34.4, -4, -36.2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(-3, -47.6, 3.6, 1, 0.1, 0, TAU); ctx.ellipse(7.4, -47.6, 3.6, 1, -0.1, 0, TAU); ctx.fill();
    ctx.restore();
    // fedora
    ctx.save(); ctx.translate(p * 34, -p * 120 + p * p * 30); ctx.rotate(p * 3.2);
    ctx.fillStyle = '#2b2e3b';
    ctx.beginPath(); ctx.ellipse(0, -52, 17, 4, -0.05, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.moveTo(-10, -52); ctx.lineTo(-9, -63); ctx.quadraticCurveTo(-4, -66, 0, -63); ctx.quadraticCurveTo(4, -66, 9, -63); ctx.lineTo(10, -52); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#121218'; ctx.fillRect(-10, -56, 20, 3.2);
    ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fillRect(-8, -62, 3, 6);
    ctx.restore();
    ctx.globalAlpha = ga;
  }

  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  function drawProp(ctx, L, o, t, k) {
    if (k < 0.35) return;
    const ga = ctx.globalAlpha; ctx.globalAlpha = ga * clamp01((k - 0.35) / 0.4);
    const st = o.station | 0;
    if (st === 0) { // present between the hands
      const x = (HAND.x + HANDB.x) / 2 + 1, y = (HAND.y + HANDB.y) / 2 + 2.5;
      ctx.save(); ctx.translate(x, y); ctx.rotate(Math.sin(t * 2.5) * 0.12);
      ctx.fillStyle = L.prop; ctx.fillRect(-5, -4.5, 10, 8.5);
      ctx.fillStyle = 'rgba(0,0,0,0.18)'; ctx.fillRect(1, -4.5, 4, 8.5);
      ctx.fillStyle = L.prop2 === L.prop ? '#ffd166' : L.prop2; ctx.fillRect(-1, -4.5, 2, 8.5); ctx.fillRect(-5, -1, 10, 2);
      ctx.beginPath(); ctx.ellipse(-2.2, -5.5, 2.4, 1.4, 0.5, 0, TAU); ctx.ellipse(2.2, -5.5, 2.4, 1.4, -0.5, 0, TAU); ctx.fill();
      ctx.restore();
    } else if (st === 1) { // mixing bowl + whisk
      const bx = HANDB.x + 3, by = HANDB.y + 1;
      ctx.strokeStyle = '#c9ced8'; ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.moveTo(HAND.x, HAND.y); ctx.lineTo(bx + Math.cos(t * 7) * 2, by - 1); ctx.stroke();
      ctx.fillStyle = '#f2e3c6'; ctx.beginPath(); ctx.ellipse(bx, by - 1.4, 6.6, 1.8, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = '#4f9dde';
      ctx.beginPath(); ctx.moveTo(bx - 7, by - 1.6); ctx.quadraticCurveTo(bx, by + 9, bx + 7, by - 1.6); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ffffff'; ctx.fillRect(bx - 6, by + 0.6, 12, 1.1);
    } else if (st === 2) { // ornament on a string
      const sw = Math.sin(t * 4) * 1.5;
      ctx.strokeStyle = '#e8d9a8'; ctx.lineWidth = 0.6;
      ctx.beginPath(); ctx.moveTo(HAND.x, HAND.y); ctx.lineTo(HAND.x + sw, HAND.y + 4); ctx.stroke();
      ctx.fillStyle = L.prop; ctx.beginPath(); ctx.arc(HAND.x + sw, HAND.y + 7, 3.2, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.beginPath(); ctx.arc(HAND.x + sw - 1.1, HAND.y + 5.9, 0.9, 0, TAU); ctx.fill();
    } else if (st === 3) { // snowball on the ground
      const roll = Math.sin(t * 3) * 2.4;
      const sx = 17 + roll, r = 6.8;
      ctx.fillStyle = '#f4f8ff'; ctx.beginPath(); ctx.arc(sx, -r + 0.6, r, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(120,150,210,0.35)'; ctx.beginPath(); ctx.arc(sx + 1.2, -r + 1.6, r - 0.6, 0.3, 2.6); ctx.fill();
      ctx.strokeStyle = 'rgba(140,165,215,0.6)'; ctx.lineWidth = 0.8;
      const a = roll * 0.5;
      ctx.beginPath(); ctx.arc(sx, -r + 0.6, r * 0.6, a, a + 1.4); ctx.stroke();
    } else { // carrot
      ctx.save(); ctx.translate(HAND.x, HAND.y); ctx.rotate(-0.25 + Math.sin(t * 6) * 0.15);
      ctx.fillStyle = '#ff8c1a';
      ctx.beginPath(); ctx.moveTo(0, -1.8); ctx.lineTo(10, 0); ctx.lineTo(0, 1.8); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#3fae5a';
      ctx.beginPath(); ctx.moveTo(-0.5, 0); ctx.lineTo(-4, -2.6); ctx.lineTo(-3.4, 0); ctx.lineTo(-4, 2.6); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = ga;
  }

  // ---------- main draw ----------
  function draw(ctx, x, y, o) {
    o = o || {};
    const L = getLook(o.seed, o.color);
    const t = o.t != null ? o.t : performance.now() / 1000;
    const s = o.scale || 1, facing = o.facing < 0 ? -1 : 1;
    computePose(L, o, t);
    const state = o.state || 'idle';
    const speed = state === 'walk' ? (o.speed != null ? o.speed : 1) : 0;
    const lift = o.lift || 0;

    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    if (o.shadow !== false) {
      const h = Math.max(0, -P.bob) + lift;
      const sh = 1 / (1 + h * 0.04);
      ctx.fillStyle = 'rgba(12,20,52,0.30)';
      ctx.beginPath(); ctx.ellipse(0, 0.5, 13.5 * sh, 3.6 * sh, 0, 0, TAU); ctx.fill();
    }
    ctx.translate(0, -lift);
    ctx.scale(facing, 1);
    // squash & stretch around the feet (volume preserving)
    const sx = 1 + (1 - P.sy) * 0.7;
    ctx.scale(sx, P.sy);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';

    // legs
    leg(ctx, -3.3, -14.5, P.legB, P.kneeB, L);
    leg(ctx, 3.3, -14.5, P.legF, P.kneeF, L);

    ctx.translate(0, P.bob);
    // upper body leans around the hips
    if (P.lean) { ctx.translate(0, -15); ctx.rotate(P.lean); ctx.translate(0, 15); }

    arm(ctx, -6, -29.5, P.aB1, P.aB2, L.bodyDark, L.skin, HANDB);
    const mixK = (state === 'work') ? (o.mix != null ? clamp01(o.mix) : 1) : 0;
    if (state === 'work' && (o.station | 0) === 3) drawProp(ctx, L, o, t, mixK);
    drawTorso(ctx, L);
    if (L.scarf) drawScarf(ctx, L, t, speed);

    // head
    ctx.save();
    if (P.tilt) { ctx.translate(0, -33); ctx.rotate(P.tilt); ctx.translate(0, 33); }
    drawHead(ctx, L, o, t);
    const um = o.unmask;
    const disguised = um != null && um < 1;
    if (um == null || um >= 0.5) {
      if (um != null && um < 1) {
        const k = easeOutBack(clamp01((um - 0.5) / 0.5));
        ctx.save(); ctx.translate(0, -50); ctx.scale(k, k); ctx.translate(0, 50);
        drawHat(ctx, L, t, speed); drawAccessory(ctx, L, t); ctx.restore();
      } else { drawHat(ctx, L, t, speed); drawAccessory(ctx, L, t); }
    }
    if (disguised) drawDisguise(ctx, um);
    ctx.restore();

    arm(ctx, 6, -29.5, P.aF1, P.aF2, L.body, L.skin, HAND);
    if (state === 'work' && (o.station | 0) !== 3) drawProp(ctx, L, o, t, mixK);
    ctx.restore();
  }

  // ---------- portrait ----------
  function portrait(canvas, opts) {
    opts = opts || {};
    const ctx = canvas.getContext('2d');
    const t0 = performance.now();
    let raf = 0, stopped = false, wasConnected = false;
    const flakes = [];
    const r = rng(hash((opts.seed || '') + 'flakes'));
    for (let i = 0; i < 18; i++) flakes.push({ x: r(), y: r(), s: 0.5 + r() * 1.5, v: 0.03 + r() * 0.05, p: r() * TAU });

    function frame(now) {
      if (stopped) return;
      if (!canvas.isConnected) {
        if (wasConnected || now - t0 > 10000) { stopped = true; return; }
        raf = requestAnimationFrame(frame); return;
      }
      wasConnected = true;
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const cw = canvas.clientWidth || canvas.width, ch = canvas.clientHeight || canvas.height;
      const pw = Math.round(cw * dpr), ph = Math.round(ch * dpr);
      if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
      const t = (now - t0) / 1000;
      const w = cw, h = ch, m = Math.min(w, h);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.save();
      ctx.beginPath(); ctx.arc(w / 2, h / 2, m / 2, 0, TAU); ctx.clip();
      if (opts.background !== false) {
        const g = ctx.createRadialGradient(w / 2, h * 0.38, m * 0.05, w / 2, h / 2, m * 0.6);
        g.addColorStop(0, shade(opts.color || '#e63946', 0.45));
        g.addColorStop(0.55, shade(opts.color || '#e63946', -0.25));
        g.addColorStop(1, '#0b1430');
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = 'rgba(255,255,255,0.75)';
        for (const f of flakes) {
          const fy = ((f.y + t * f.v) % 1) * h, fx = (f.x + Math.sin(t + f.p) * 0.02) * w;
          ctx.beginPath(); ctx.arc(fx, fy, f.s * m / 160, 0, TAU); ctx.fill();
        }
      }
      const sc = m / 54;
      const cyc = t % 9;
      draw(ctx, w / 2, h * 0.56 + 43.5 * sc, { color: opts.color, seed: opts.seed, scale: sc, t, state: cyc > 6.8 && cyc < 8.6 ? 'wave' : 'idle', shadow: false });
      ctx.restore();
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
    return { stop() { stopped = true; cancelAnimationFrame(raf); } };
  }

  window.ElfArt = { draw, portrait, look: getLook, shade, hash, rng };
})();
