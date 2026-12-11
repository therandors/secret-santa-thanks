/* Secret Santa Thanks — big-screen renderer.
 * Logical world 1600×900, letterboxed. Canvas 2D, everything procedural. */
(() => {
  'use strict';
  const W = 1600, H = 900, TAU = Math.PI * 2;
  const FONT = '"Avenir Next", "Segoe UI", "Helvetica Neue", Roboto, Arial, sans-serif';
  const $ = id => document.getElementById(id);
  const DEBUG = /debug/.test(location.search);

  // ------------------------------------------------------------------ utils
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const lerp = (a, b, k) => a + (b - a) * k;
  const easeOutCubic = x => 1 - Math.pow(1 - x, 3);
  const easeInOutCubic = x => x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  const easeOutBack = x => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
  const easeOutBounce = x => {
    const n1 = 7.5625, d1 = 2.75;
    if (x < 1 / d1) return n1 * x * x;
    if (x < 2 / d1) return n1 * (x -= 1.5 / d1) * x + 0.75;
    if (x < 2.5 / d1) return n1 * (x -= 2.25 / d1) * x + 0.9375;
    return n1 * (x -= 2.625 / d1) * x + 0.984375;
  };
  function mulberry(a) {
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const R = mulberry(20261224);
  const rand = (a, b) => a + Math.random() * (b - a);
  const hashStr = s => window.ElfArt ? ElfArt.hash(s) : 1;
  function rr(g, x, y, w, h, r) {
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }
  function heartPath(g, x, y, s) {
    g.beginPath(); g.moveTo(x, y + s * 0.35);
    g.bezierCurveTo(x - s * 1.1, y - s * 0.35, x - s * 0.45, y - s * 1.1, x, y - s * 0.45);
    g.bezierCurveTo(x + s * 0.45, y - s * 1.1, x + s * 1.1, y - s * 0.35, x, y + s * 0.35);
    g.closePath();
  }
  function starPath(g, x, y, r1, r2, n, rot) {
    g.beginPath();
    for (let i = 0; i < n * 2; i++) {
      const r = i & 1 ? r2 : r1, a = rot + i * Math.PI / n;
      if (i) g.lineTo(x + Math.sin(a) * r, y - Math.cos(a) * r); else g.moveTo(x + Math.sin(a) * r, y - Math.cos(a) * r);
    }
    g.closePath();
  }
  const hasLS = 'letterSpacing' in CanvasRenderingContext2D.prototype;
  function spacing(g, px) { if (hasLS) g.letterSpacing = px + 'px'; }

  // ------------------------------------------------------------------ canvas / scaling
  const cv = $('world'), ctx = cv.getContext('2d');
  const ui = $('ui');
  let dpr = 1, S = 1, OX = 0, OY = 0, PS = 1, CW = 0, CH = 0;

  function canvasEl(w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; }
  // A sprite drawn in world coordinates, rasterised at exact device resolution.
  function sprite(x0, y0, w, h, fn) {
    const c = canvasEl(w * PS, h * PS), g = c.getContext('2d');
    g.setTransform(PS, 0, 0, PS, -x0 * PS, -y0 * PS);
    fn(g);
    return { c, x: x0, y: y0, w: c.width / PS, h: c.height / PS };
  }
  const blit = (g, sp) => g.drawImage(sp.c, sp.x, sp.y, sp.w, sp.h);

  // resolution-independent glow sprites
  function glow(r, g, b, size = 96, hard = 0.22) {
    const c = canvasEl(size, size), x = c.getContext('2d');
    const gr = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gr.addColorStop(0, `rgba(${r},${g},${b},1)`); gr.addColorStop(hard, `rgba(${r},${g},${b},0.55)`);
    gr.addColorStop(0.6, `rgba(${r},${g},${b},0.12)`); gr.addColorStop(1, `rgba(${r},${g},${b},0)`);
    x.fillStyle = gr; x.fillRect(0, 0, size, size); return c;
  }
  const GW = glow(255, 255, 255), GWARM = glow(255, 186, 92), GGOLD = glow(255, 214, 102), GRED = glow(255, 70, 90),
    GGREEN = glow(80, 255, 170), GBLUE = glow(90, 200, 255), GPINK = glow(255, 120, 200), GVIOLET = glow(180, 120, 255);
  const SPARK_SPRITES = [GRED, GGOLD, GGREEN, GBLUE, GPINK, GVIOLET, GW];
  const PUFF = (() => {
    const c = canvasEl(64, 64), x = c.getContext('2d');
    const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 64, 64); return c;
  })();
  const SNOWBALL = (() => {
    const c = canvasEl(128, 128), x = c.getContext('2d');
    const gr = x.createRadialGradient(48, 44, 6, 64, 64, 64);
    gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.6, '#e9f0ff'); gr.addColorStop(0.9, '#b7c6ec'); gr.addColorStop(1, '#9fb0de');
    x.fillStyle = gr; x.beginPath(); x.arc(64, 64, 63, 0, TAU); x.fill(); return c;
  })();
  const CURTAINS = [[90, 255, 180, 150, 110, 255], [120, 255, 230, 255, 110, 200], [70, 220, 255, 90, 255, 170]].map(([r1, g1, b1, r2, g2, b2]) => {
    const c = canvasEl(2, 64), x = c.getContext('2d');
    const gr = x.createLinearGradient(0, 0, 0, 64);
    gr.addColorStop(0, `rgba(${r2},${g2},${b2},0)`); gr.addColorStop(0.45, `rgba(${r2},${g2},${b2},0.35)`);
    gr.addColorStop(0.85, `rgba(${r1},${g1},${b1},0.95)`); gr.addColorStop(0.93, `rgba(230,255,240,1)`); gr.addColorStop(1, `rgba(${r1},${g1},${b1},0)`);
    x.fillStyle = gr; x.fillRect(0, 0, 2, 64); return c;
  });
  const CONE = (() => { // spotlight cone, apex at top centre
    const c = canvasEl(256, 512), x = c.getContext('2d');
    const gr = x.createLinearGradient(0, 0, 0, 512);
    gr.addColorStop(0, 'rgba(255,248,225,0.55)'); gr.addColorStop(1, 'rgba(255,240,210,0.10)');
    x.fillStyle = gr; x.beginPath(); x.moveTo(112, 0); x.lineTo(144, 0); x.lineTo(256, 512); x.lineTo(0, 512); x.closePath(); x.fill();
    // soften edges
    x.globalCompositeOperation = 'destination-out';
    const e = x.createLinearGradient(0, 0, 256, 0);
    e.addColorStop(0, 'rgba(0,0,0,1)'); e.addColorStop(0.3, 'rgba(0,0,0,0)'); e.addColorStop(0.7, 'rgba(0,0,0,0)'); e.addColorStop(1, 'rgba(0,0,0,1)');
    x.fillStyle = e; x.fillRect(0, 0, 256, 512); return c;
  })();
  const aur = canvasEl(400, 110), actx = aur.getContext('2d');
  const VIG = (() => {
    const c = canvasEl(480, 270), x = c.getContext('2d');
    const gr = x.createRadialGradient(240, 125, 60, 240, 135, 300);
    gr.addColorStop(0, 'rgba(2,4,16,0)'); gr.addColorStop(0.6, 'rgba(2,4,16,0.12)'); gr.addColorStop(1, 'rgba(2,4,16,0.62)');
    x.fillStyle = gr; x.fillRect(0, 0, 480, 270); return c;
  })();

  // ------------------------------------------------------------------ world geometry
  let STATIONS = [
    { id: 'gifts', name: 'Gift Workshop', x: 300, y: 300 }, { id: 'cookies', name: 'Cookie Bakery', x: 800, y: 230 },
    { id: 'tree', name: 'The Great Tree', x: 1300, y: 300 }, { id: 'snowman', name: 'Snowman Field', x: 460, y: 690 },
    { id: 'reindeer', name: 'Reindeer Stable', x: 1140, y: 690 },
  ];
  const groundY = x => 252 + Math.sin(x * 0.0042 + 0.6) * 9 + Math.sin(x * 0.013 + 2) * 4;
  const hillY = x => 214 + Math.sin(x * 0.006 + 1) * 15 + Math.sin(x * 0.017) * 7;
  const PLAZA = { x: 800, y: 482 };

  let windows = [], emitters = [], lampGlows = [], bulbs = [], wires = [];
  let skyLayer = null, sceneLayer = null, statics = []; // depth-sorted static sprites {sp, depth}
  const stationById = id => STATIONS.find(s => s.id === id);

  // stars
  const STARS = [];
  for (let i = 0; i < 170; i++) STARS.push({ x: R() * W, y: 60 + Math.pow(R(), 1.4) * 190, s: 0.6 + R() * 1.5, p: R() * TAU, v: 0.6 + R() * 2.2, a: 0.35 + R() * 0.65 });

  // ---------------------------------------------------------------- painting helpers
  function woodSign(g, x, y, text, w, size = 15) {
    g.save();
    g.font = `800 ${size}px ${FONT}`; spacing(g, 2.2);
    const tw = g.measureText(text).width;
    w = w || tw + 34; const h = size + 17;
    // hangers
    g.strokeStyle = '#2a1a10'; g.lineWidth = 1.5;
    g.fillStyle = 'rgba(10,15,40,0.35)'; rr(g, x - w / 2 + 3, y - h / 2 + 4, w, h, 6); g.fill();
    const gr = g.createLinearGradient(0, y - h / 2, 0, y + h / 2);
    gr.addColorStop(0, '#9a6436'); gr.addColorStop(0.5, '#7b4a26'); gr.addColorStop(1, '#5d361b');
    g.fillStyle = gr; rr(g, x - w / 2, y - h / 2, w, h, 6); g.fill();
    g.strokeStyle = '#3d2412'; g.lineWidth = 2; g.stroke();
    g.strokeStyle = 'rgba(255,220,170,0.18)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(x - w / 2 + 6, y - 2); g.lineTo(x + w / 2 - 6, y - 2); g.stroke();
    // snow on top
    g.fillStyle = '#f4f8ff';
    g.beginPath(); g.moveTo(x - w / 2 - 1, y - h / 2 + 2);
    for (let i = 0; i <= 8; i++) { const xx = x - w / 2 + (w * i) / 8; g.quadraticCurveTo(xx - w / 16, y - h / 2 - 5, xx, y - h / 2 + (i % 2 ? 2.5 : 1)); }
    g.lineTo(x + w / 2 + 1, y - h / 2 - 2); g.lineTo(x - w / 2 - 1, y - h / 2 - 2); g.fill();
    // nails
    g.fillStyle = '#d8c3a0'; g.beginPath(); g.arc(x - w / 2 + 7, y, 1.6, 0, TAU); g.arc(x + w / 2 - 7, y, 1.6, 0, TAU); g.fill();
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#2b170a'; g.fillText(text, x + 1, y + 2.5);
    g.fillStyle = '#fff3d6'; g.fillText(text, x, y + 1.2);
    g.restore();
  }

  // a sign in its own sprite, sized from the measured text (with margin for shadow + snow cap)
  const measureCtx = canvasEl(4, 4).getContext('2d');
  function signSprite(x, y, text, size = 15) {
    measureCtx.save();
    measureCtx.font = `800 ${size}px ${FONT}`; spacing(measureCtx, 2.2);
    const tw = measureCtx.measureText(text).width;
    measureCtx.restore();
    const w = tw + 34, h = size + 17, pad = 12;
    return sprite(Math.floor(x - w / 2 - pad), Math.floor(y - h / 2 - pad), Math.ceil(w + pad * 2 + 4), Math.ceil(h + pad * 2 + 4), g => woodSign(g, x, y, text, 0, size));
  }

  function snowCap(g, x0, y0, x1, y1, thick, drip) {
    // snow lying on a sloped/flat edge from (x0,y0) to (x1,y1)
    const n = Math.max(3, Math.round(Math.abs(x1 - x0) / 12));
    g.fillStyle = '#f2f6ff';
    g.beginPath(); g.moveTo(x0 - 2, y0 + 1);
    g.quadraticCurveTo((x0 + x1) / 2, Math.min(y0, y1) - thick - 2, x1 + 2, y1 + 1);
    for (let i = n; i >= 0; i--) {
      const t = i / n, xx = lerp(x0, x1, t), yy = lerp(y0, y1, t);
      g.lineTo(xx, yy + (i % 2 ? drip : drip * 0.35));
    }
    g.closePath(); g.fill();
    g.fillStyle = 'rgba(150,170,225,0.35)';
    g.beginPath(); g.moveTo(x0, y0 + drip * 0.3); g.lineTo(x1, y1 + drip * 0.3); g.lineTo(x1, y1 + drip * 0.6); g.lineTo(x0, y0 + drip * 0.6); g.fill();
  }

  function icicles(g, x0, x1, y, n, len) {
    g.fillStyle = 'rgba(210,235,255,0.85)';
    for (let i = 0; i < n; i++) {
      const x = lerp(x0, x1, (i + 0.5) / n), l = len * (0.5 + ((i * 37) % 10) / 14);
      g.beginPath(); g.moveTo(x - 1.6, y); g.lineTo(x + 1.6, y); g.lineTo(x, y + l); g.fill();
    }
  }

  function windowPane(g, x, y, w, h, round) {
    g.fillStyle = '#3a2418'; rr(g, x - 2, y - 2, w + 4, h + 4, round ? w / 2 + 2 : 2); g.fill();
    const gr = g.createLinearGradient(0, y, 0, y + h);
    gr.addColorStop(0, '#ffe7a6'); gr.addColorStop(1, '#ffb347');
    g.fillStyle = gr; rr(g, x, y, w, h, round ? w / 2 : 1.5); g.fill();
    g.strokeStyle = '#3a2418'; g.lineWidth = 1.6;
    g.beginPath(); g.moveTo(x + w / 2, y + (round ? 2 : 0)); g.lineTo(x + w / 2, y + h); g.moveTo(x, y + h * 0.5); g.lineTo(x + w, y + h * 0.5); g.stroke();
    g.fillStyle = '#f2f6ff'; rr(g, x - 3, y + h + 1, w + 6, 3.4, 1.7); g.fill();
    windows.push({ x: x + w / 2, y: y + h / 2, r: Math.max(w, h) * 1.4, p: R() * TAU });
  }

  function house(g, x, base, s, wall, roof) {
    const w = 96 * s, h = 58 * s, rh = 46 * s, ov = 9 * s;
    // chimney
    const cx = x + w * 0.22, ctop = base - h - rh * 0.78;
    g.fillStyle = '#6d3a31'; g.fillRect(cx - 6 * s, ctop, 12 * s, rh * 0.6);
    g.fillStyle = '#f2f6ff'; rr(g, cx - 7.5 * s, ctop - 3 * s, 15 * s, 5 * s, 2.5 * s); g.fill();
    emitters.push({ x: cx, y: ctop - 3 * s, rate: 3 + R() * 1.5, acc: R(), s, steam: false });
    // walls
    g.fillStyle = wall; g.fillRect(x - w / 2, base - h, w, h);
    g.strokeStyle = 'rgba(0,0,0,0.16)'; g.lineWidth = 1;
    for (let yy = base - h + 7 * s; yy < base; yy += 7 * s) { g.beginPath(); g.moveTo(x - w / 2, yy); g.lineTo(x + w / 2, yy); g.stroke(); }
    g.fillStyle = 'rgba(10,15,45,0.25)'; g.fillRect(x - w / 2, base - h, w * 0.18, h);
    // roof
    g.fillStyle = roof;
    g.beginPath(); g.moveTo(x - w / 2 - ov, base - h + 2); g.lineTo(x, base - h - rh); g.lineTo(x + w / 2 + ov, base - h + 2); g.closePath(); g.fill();
    snowCap(g, x - w / 2 - ov, base - h + 2, x, base - h - rh, 7 * s, 6 * s);
    snowCap(g, x, base - h - rh, x + w / 2 + ov, base - h + 2, 7 * s, 6 * s);
    icicles(g, x - w / 2, x + w / 2, base - h + 3, 9, 6 * s);
    // door + windows
    g.fillStyle = '#4b2418'; rr(g, x - 9 * s, base - 30 * s, 18 * s, 30 * s, 8 * s); g.fill();
    g.strokeStyle = '#2f7a46'; g.lineWidth = 3 * s; g.beginPath(); g.arc(x, base - 21 * s, 4.5 * s, 0, TAU); g.stroke();
    g.fillStyle = '#e63946'; g.beginPath(); g.arc(x, base - 16.5 * s, 1.8 * s, 0, TAU); g.fill();
    windowPane(g, x - w / 2 + 12 * s, base - h + 16 * s, 18 * s, 18 * s);
    windowPane(g, x + w / 2 - 30 * s, base - h + 16 * s, 18 * s, 18 * s);
    // snow drift at base
    g.fillStyle = '#e8eefc';
    g.beginPath(); g.ellipse(x - w * 0.3, base + 1, w * 0.3, 5 * s, 0, Math.PI, TAU); g.ellipse(x + w * 0.32, base + 1, w * 0.26, 4 * s, 0, Math.PI, TAU); g.fill();
  }

  function pine(g, x, y, s, dark) {
    g.fillStyle = '#3b2616'; g.fillRect(x - 3 * s, y - 12 * s, 6 * s, 12 * s);
    const tiers = 4;
    for (let i = 0; i < tiers; i++) {
      const ty = y - 10 * s - i * 19 * s, tw = (34 - i * 6.5) * s, th = 30 * s;
      g.fillStyle = dark ? '#16352c' : (i % 2 ? '#1d4a3a' : '#215541');
      g.beginPath(); g.moveTo(x - tw, ty); g.quadraticCurveTo(x - tw * 0.4, ty - th * 0.45, x, ty - th); g.quadraticCurveTo(x + tw * 0.4, ty - th * 0.45, x + tw, ty);
      g.quadraticCurveTo(x, ty - 6 * s, x - tw, ty); g.fill();
      g.fillStyle = 'rgba(8,24,30,0.35)';
      g.beginPath(); g.moveTo(x, ty - th); g.quadraticCurveTo(x + tw * 0.4, ty - th * 0.45, x + tw, ty); g.quadraticCurveTo(x + tw * 0.5, ty - 4 * s, x + 2, ty - 5 * s); g.fill();
      // snow on tier
      g.fillStyle = '#eef3ff';
      g.beginPath(); g.moveTo(x - tw * 0.95, ty - 1);
      g.quadraticCurveTo(x - tw * 0.4, ty - th * 0.5, x, ty - th + 1);
      g.quadraticCurveTo(x - tw * 0.1, ty - th * 0.55, x - tw * 0.2, ty - th * 0.38);
      g.quadraticCurveTo(x - tw * 0.55, ty - 8 * s, x - tw * 0.95, ty - 1); g.fill();
    }
    g.fillStyle = '#eef3ff'; g.beginPath(); g.ellipse(x, y, 26 * s, 5 * s, 0, Math.PI, TAU); g.fill();
  }

  function lamp(g, x, y) {
    g.fillStyle = 'rgba(12,20,52,0.25)'; g.beginPath(); g.ellipse(x, y, 12, 3, 0, 0, TAU); g.fill();
    g.fillStyle = '#1d2238';
    g.fillRect(x - 5, y - 8, 10, 8); g.fillRect(x - 2, y - 74, 4, 70);
    g.strokeStyle = '#1d2238'; g.lineWidth = 2.2;
    g.beginPath(); g.moveTo(x, y - 60); g.quadraticCurveTo(x + 10, y - 62, x + 7, y - 54); g.moveTo(x, y - 60); g.quadraticCurveTo(x - 10, y - 62, x - 7, y - 54); g.stroke();
    g.fillStyle = '#1d2238'; g.beginPath(); g.moveTo(x - 9, y - 76); g.lineTo(x + 9, y - 76); g.lineTo(x, y - 86); g.fill();
    g.fillStyle = '#ffe9b0'; g.fillRect(x - 6, y - 92 + 16 - 14, 12, 14);
    g.strokeStyle = '#1d2238'; g.lineWidth = 1.5; g.strokeRect(x - 6, y - 90, 12, 14);
    g.fillStyle = '#1d2238'; g.beginPath(); g.moveTo(x - 9, y - 90); g.lineTo(x + 9, y - 90); g.lineTo(x, y - 99); g.fill();
    g.fillStyle = '#f2f6ff'; g.beginPath(); g.ellipse(x, y - 96, 7, 3.4, 0, Math.PI, TAU); g.fill();
    // holly wreath on the post
    g.strokeStyle = '#2f7a46'; g.lineWidth = 3; g.beginPath(); g.arc(x, y - 44, 5, 0, TAU); g.stroke();
    g.fillStyle = '#e63946'; g.beginPath(); g.arc(x, y - 39.5, 1.8, 0, TAU); g.fill();
    lampGlows.push({ x, y: y - 83, p: R() * TAU });
  }

  function northPole(g, x, y) {
    g.fillStyle = 'rgba(12,20,52,0.28)'; g.beginPath(); g.ellipse(x, y, 20, 5, 0, 0, TAU); g.fill();
    g.fillStyle = '#e8eefc'; g.beginPath(); g.ellipse(x, y - 2, 18, 6, 0, Math.PI, TAU); g.fill();
    g.save();
    g.beginPath(); g.rect(x - 4.5, y - 118, 9, 116); g.clip();
    g.fillStyle = '#fbf7ee'; g.fillRect(x - 5, y - 118, 10, 118);
    g.fillStyle = '#d62839';
    for (let i = -2; i < 16; i++) { g.beginPath(); g.moveTo(x - 6, y - i * 9); g.lineTo(x + 6, y - i * 9 - 8); g.lineTo(x + 6, y - i * 9 - 12); g.lineTo(x - 6, y - i * 9 - 4); g.fill(); }
    g.fillStyle = 'rgba(0,0,0,0.15)'; g.fillRect(x + 1.5, y - 118, 3, 118);
    g.restore();
    const gr = g.createRadialGradient(x - 3, y - 125, 1, x, y - 122, 9);
    gr.addColorStop(0, '#fff6c2'); gr.addColorStop(0.5, '#f2c14e'); gr.addColorStop(1, '#a8761c');
    g.fillStyle = gr; g.beginPath(); g.arc(x, y - 122, 8, 0, TAU); g.fill();
    const arrows = [['WORKSHOP', -1, 96], ['TREE', 1, 84], ['STABLE', 1, 66], ['SNOWMEN', -1, 56]];
    g.font = `800 8.5px ${FONT}`; spacing(g, 1); g.textBaseline = 'middle'; g.textAlign = 'center';
    for (const [t, d, h] of arrows) {
      const ax = x + d * 4, ay = y - h, w = Math.max(40, g.measureText(t).width + 20); // plank sized to its word
      g.fillStyle = '#7b4a26';
      g.beginPath(); g.moveTo(ax, ay - 6); g.lineTo(ax + d * (w - 7), ay - 6); g.lineTo(ax + d * w, ay); g.lineTo(ax + d * (w - 7), ay + 6); g.lineTo(ax, ay + 6); g.fill();
      g.fillStyle = '#fff3d6'; g.fillText(t, ax + d * (w / 2 - 2), ay + 0.5);
    }
    spacing(g, 0);
  }

  function candyCane(g, x, y, s) {
    g.lineCap = 'round';
    g.strokeStyle = '#fbf7ee'; g.lineWidth = 4.5 * s;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - 30 * s); g.arc(x + 6 * s, y - 30 * s, 6 * s, Math.PI, TAU); g.stroke();
    g.strokeStyle = '#e63946'; g.lineWidth = 4.5 * s; g.setLineDash([3.5 * s, 4 * s]);
    g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - 30 * s); g.arc(x + 6 * s, y - 30 * s, 6 * s, Math.PI, TAU); g.stroke();
    g.setLineDash([]);
  }

  function present(g, x, y, w, h, c1, c2) {
    g.fillStyle = c1; g.fillRect(x - w / 2, y - h, w, h);
    g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(x + w * 0.1, y - h, w * 0.4, h);
    g.fillStyle = c2; g.fillRect(x - 1.5, y - h, 3, h); g.fillRect(x - w / 2, y - h * 0.6, w, 3);
    g.beginPath(); g.ellipse(x - 3, y - h - 2, 3.4, 2, 0.5, 0, TAU); g.ellipse(x + 3, y - h - 2, 3.4, 2, -0.5, 0, TAU); g.fill();
  }

  // ---------------------------------------------------------------- static layers
  function paintSky(g) {
    const gr = g.createLinearGradient(0, 0, 0, 300);
    gr.addColorStop(0, '#040819'); gr.addColorStop(0.35, '#0a1434'); gr.addColorStop(0.72, '#1a2453'); gr.addColorStop(1, '#3d3572');
    g.fillStyle = gr; g.fillRect(-200, -200, W + 400, H + 400);
    const hz = g.createRadialGradient(800, 330, 40, 800, 330, 760);
    hz.addColorStop(0, 'rgba(255,150,130,0.26)'); hz.addColorStop(0.5, 'rgba(190,100,170,0.10)'); hz.addColorStop(1, 'rgba(120,80,160,0)');
    g.fillStyle = hz; g.fillRect(0, 0, W, 320);
    // milky way dust
    for (let i = 0; i < 700; i++) {
      const t = R(), x = t * W, y = 70 + t * 120 + (R() - 0.5) * 70 * (1 - Math.abs(t - 0.5));
      g.fillStyle = `rgba(220,225,255,${0.05 + R() * 0.25})`; g.fillRect(x, y, 0.8 + R(), 0.8 + R());
    }
    // moon
    const mx = 1235, my = 132;
    const halo = g.createRadialGradient(mx, my, 10, mx, my, 120);
    halo.addColorStop(0, 'rgba(230,235,255,0.35)'); halo.addColorStop(0.35, 'rgba(180,200,255,0.10)'); halo.addColorStop(1, 'rgba(180,200,255,0)');
    g.fillStyle = halo; g.beginPath(); g.arc(mx, my, 120, 0, TAU); g.fill();
    const md = g.createRadialGradient(mx - 8, my - 8, 2, mx, my, 24);
    md.addColorStop(0, '#fffdf0'); md.addColorStop(1, '#e4dfc8');
    g.fillStyle = md; g.beginPath(); g.arc(mx, my, 23, 0, TAU); g.fill();
    g.fillStyle = 'rgba(170,165,140,0.35)';
    g.beginPath(); g.arc(mx - 7, my - 3, 5, 0, TAU); g.arc(mx + 8, my + 7, 3.5, 0, TAU); g.arc(mx + 4, my - 10, 2.5, 0, TAU); g.fill();
  }

  function paintScene(g) {
    const r = mulberry(77);
    // far mountains
    const pts = []; let x = -80, up = true;
    while (x < W + 80) { pts.push(x, up ? 112 + r() * 72 : 192 + r() * 32); x += 70 + r() * 95; up = !up; }
    g.beginPath(); g.moveTo(-80, 320);
    for (let i = 0; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
    g.lineTo(W + 80, 320); g.closePath();
    let gr = g.createLinearGradient(0, 105, 0, 270);
    gr.addColorStop(0, '#6a7ab4'); gr.addColorStop(0.35, '#3a4a84'); gr.addColorStop(1, '#1a244f');
    g.fillStyle = gr; g.fill();
    for (let i = 0; i < pts.length; i += 2) {
      if (pts[i + 1] > 186 || i < 2 || i > pts.length - 4) continue;
      const px = pts[i], py = pts[i + 1], lx = pts[i - 2], ly = pts[i - 1], rx = pts[i + 2], ry = pts[i + 3];
      const f = 0.26 + r() * 0.14;
      const ax = lerp(px, lx, f), ay = lerp(py, ly, f), bx = lerp(px, rx, f), by = lerp(py, ry, f);
      g.fillStyle = 'rgba(226,233,255,0.62)';
      g.beginPath(); g.moveTo(px, py); g.lineTo(bx, by);
      for (let k = 1; k <= 4; k++) { const t = k / 5; g.lineTo(lerp(bx, ax, t), lerp(by, ay, t) - (k % 2 ? 7 : -3)); }
      g.lineTo(ax, ay); g.closePath(); g.fill();
      g.fillStyle = 'rgba(20,30,80,0.35)'; // shaded right face
      g.beginPath(); g.moveTo(px, py); g.lineTo(rx, ry); g.lineTo(px + (rx - px) * 0.15, ry); g.closePath(); g.fill();
    }
    // mid hills
    g.beginPath(); g.moveTo(0, 330);
    for (let xx = 0; xx <= W; xx += 16) g.lineTo(xx, hillY(xx));
    g.lineTo(W, 330); g.closePath();
    gr = g.createLinearGradient(0, 195, 0, 280); gr.addColorStop(0, '#46558e'); gr.addColorStop(1, '#222d5c');
    g.fillStyle = gr; g.fill();
    g.strokeStyle = 'rgba(190,205,255,0.35)'; g.lineWidth = 1.5;
    g.beginPath(); for (let xx = 0; xx <= W; xx += 16) xx ? g.lineTo(xx, hillY(xx)) : g.moveTo(xx, hillY(xx)); g.stroke();
    // pine silhouettes along the hills
    for (let xx = 0; xx < W; xx += 6 + r() * 14) {
      const y = hillY(xx) + 3, h = 9 + r() * 17;
      g.fillStyle = r() < 0.5 ? '#141c3e' : '#18224a';
      g.beginPath(); g.moveTo(xx - h * 0.32, y); g.lineTo(xx, y - h); g.lineTo(xx + h * 0.32, y); g.fill();
    }
    // distant cabin lights on the hills
    for (let i = 0; i < 9; i++) {
      const xx = 60 + r() * (W - 120), y = hillY(xx) + 8 + r() * 8;
      const gl = g.createRadialGradient(xx, y, 0, xx, y, 9);
      gl.addColorStop(0, 'rgba(255,200,110,0.9)'); gl.addColorStop(1, 'rgba(255,200,110,0)');
      g.fillStyle = gl; g.fillRect(xx - 9, y - 9, 18, 18);
    }
    // snowfield
    g.beginPath(); g.moveTo(0, H + 10);
    for (let xx = 0; xx <= W; xx += 10) g.lineTo(xx, groundY(xx));
    g.lineTo(W, H + 10); g.closePath();
    gr = g.createLinearGradient(0, 240, 0, H);
    gr.addColorStop(0, '#8797cb'); gr.addColorStop(0.18, '#a9b7e2'); gr.addColorStop(0.55, '#c9d4f2'); gr.addColorStop(1, '#dbe3f8');
    g.fillStyle = gr; g.fill();
    // horizon haze
    gr = g.createLinearGradient(0, 230, 0, 300);
    gr.addColorStop(0, 'rgba(190,180,235,0)'); gr.addColorStop(0.5, 'rgba(200,190,240,0.28)'); gr.addColorStop(1, 'rgba(200,190,240,0)');
    g.fillStyle = gr; g.fillRect(0, 230, W, 70);
    // drift undulation
    for (let i = 0; i < 46; i++) {
      const xx = r() * W, y = 300 + r() * 600, rx = 80 + r() * 200, ry = 10 + r() * 22;
      g.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(90,110,180,0.07)';
      g.beginPath(); g.ellipse(xx, y, rx, ry, 0, 0, TAU); g.fill();
    }
    // paths of packed snow from the plaza
    const targets = [[300, 335], [800, 275], [1300, 300], [460, 722], [1140, 722], [-40, 560], [W + 40, 560], [800, H + 30]];
    for (const pass of [0, 1]) {
      g.lineCap = 'round';
      g.strokeStyle = pass ? 'rgba(176,192,236,0.55)' : 'rgba(110,128,190,0.22)';
      g.lineWidth = pass ? 22 : 34;
      for (const [tx, ty] of targets) {
        g.beginPath(); g.moveTo(PLAZA.x, PLAZA.y);
        g.quadraticCurveTo((PLAZA.x + tx) / 2 + (ty - PLAZA.y) * 0.18, (PLAZA.y + ty) / 2 + 20, tx, ty); g.stroke();
      }
    }
    g.fillStyle = 'rgba(110,128,190,0.2)'; g.beginPath(); g.ellipse(PLAZA.x, PLAZA.y + 6, 150, 56, 0, 0, TAU); g.fill();
    g.fillStyle = 'rgba(190,204,242,0.5)'; g.beginPath(); g.ellipse(PLAZA.x, PLAZA.y + 6, 136, 46, 0, 0, TAU); g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 1.5; g.setLineDash([2, 7]);
    g.beginPath(); g.ellipse(PLAZA.x, PLAZA.y + 6, 120, 38, 0, 0, TAU); g.stroke(); g.setLineDash([]);
    // glitter
    for (let i = 0; i < 520; i++) {
      const xx = r() * W, y = 260 + r() * 640;
      g.fillStyle = `rgba(255,255,255,${0.25 + r() * 0.6})`; g.fillRect(xx, y, 1.1, 1.1);
    }
    // background cottages along the horizon
    house(g, 70, 268, 0.78, '#7a2f3a', '#3b2030');
    house(g, 560, 246, 0.52, '#2f5a4a', '#2a2030');
    house(g, 1045, 247, 0.55, '#5a3a6a', '#2b1f35');
    house(g, 1545, 274, 0.82, '#3a4f7a', '#2a2238');
    house(g, 660, 238, 0.36, '#6a4a2a', '#2b1f2a');
    house(g, 955, 238, 0.36, '#2a4a6a', '#2b1f2a');
  }

  // ---------------------------------------------------------------- stations (static parts)
  function buildStations() {
    const out = [];
    const st = id => stationById(id);
    let s;
    if ((s = st('gifts'))) {
      const x = s.x, base = s.y - 52;
      out.push({ depth: base, sp: sprite(x - 130, base - 175, 260, 190, g => {
        const w = 170, h = 82, rh = 58;
        g.fillStyle = 'rgba(12,20,52,0.25)'; g.beginPath(); g.ellipse(x, base + 2, 100, 10, 0, 0, TAU); g.fill();
        // chimney
        g.fillStyle = '#6d3a31'; g.fillRect(x + 42, base - h - rh + 8, 16, 40);
        g.fillStyle = '#f2f6ff'; rr(g, x + 40, base - h - rh + 4, 20, 7, 3); g.fill();
        emitters.push({ x: x + 50, y: base - h - rh + 4, rate: 4, acc: 0, s: 1.1, steam: false });
        // walls: red timber workshop
        const gr = g.createLinearGradient(0, base - h, 0, base);
        gr.addColorStop(0, '#9c3b2c'); gr.addColorStop(1, '#7a2b22');
        g.fillStyle = gr; g.fillRect(x - w / 2, base - h, w, h);
        g.strokeStyle = 'rgba(0,0,0,0.18)'; g.lineWidth = 1;
        for (let xx = x - w / 2 + 10; xx < x + w / 2; xx += 10) { g.beginPath(); g.moveTo(xx, base - h); g.lineTo(xx, base); g.stroke(); }
        g.fillStyle = '#e9d8b0'; g.fillRect(x - w / 2, base - h, w, 4); g.fillRect(x - w / 2, base - 5, w, 5);
        g.fillRect(x - w / 2, base - h, 5, h); g.fillRect(x + w / 2 - 5, base - h, 5, h);
        // roof
        g.fillStyle = '#2a3b2f';
        g.beginPath(); g.moveTo(x - w / 2 - 14, base - h + 3); g.lineTo(x, base - h - rh); g.lineTo(x + w / 2 + 14, base - h + 3); g.closePath(); g.fill();
        g.strokeStyle = '#e9d8b0'; g.lineWidth = 3;
        g.beginPath(); g.moveTo(x - w / 2 - 14, base - h + 3); g.lineTo(x, base - h - rh); g.lineTo(x + w / 2 + 14, base - h + 3); g.stroke();
        snowCap(g, x - w / 2 - 14, base - h + 3, x, base - h - rh, 9, 7);
        snowCap(g, x, base - h - rh, x + w / 2 + 14, base - h + 3, 9, 7);
        icicles(g, x - w / 2, x + w / 2, base - h + 4, 16, 8);
        // gable round window
        windowPane(g, x - 9, base - h - 30, 18, 18, true);
        // big shop windows with toy silhouettes
        windowPane(g, x - 74, base - 62, 40, 30);
        windowPane(g, x + 34, base - 62, 40, 30);
        g.fillStyle = 'rgba(90,40,20,0.55)';
        g.fillRect(x - 70, base - 38, 8, 6); g.beginPath(); g.arc(x - 50, base - 36, 4, 0, TAU); g.fill(); g.fillRect(x + 40, base - 40, 6, 8); g.fillRect(x + 60, base - 37, 9, 5);
        // double door
        g.fillStyle = '#3d1d12'; rr(g, x - 20, base - 52, 40, 52, 18); g.fill();
        g.fillStyle = '#5b2c1a'; rr(g, x - 17, base - 49, 16, 49, 14); g.fill(); rr(g, x + 1, base - 49, 16, 49, 14); g.fill();
        g.fillStyle = '#f2c14e'; g.beginPath(); g.arc(x - 4, base - 24, 1.8, 0, TAU); g.arc(x + 4, base - 24, 1.8, 0, TAU); g.fill();
        g.strokeStyle = '#2f7a46'; g.lineWidth = 5; g.beginPath(); g.arc(x, base - 62, 8, 0, TAU); g.stroke();
        g.fillStyle = '#e63946'; g.beginPath(); g.arc(x, base - 54, 3, 0, TAU); g.fill();
        // garland
        g.strokeStyle = '#2f7a46'; g.lineWidth = 4;
        g.beginPath(); g.moveTo(x - w / 2, base - h + 8); g.quadraticCurveTo(x - w / 4, base - h + 22, x, base - h + 8); g.quadraticCurveTo(x + w / 4, base - h + 22, x + w / 2, base - h + 8); g.stroke();
        for (let i = 0; i <= 12; i++) bulbs.push({ x: x - w / 2 + (w * i) / 12, y: base - h + 8 + Math.sin((i / 6) * Math.PI) * 11 + 2, c: i % 4, p: i * 0.7 });
        // presents piled by the door
        present(g, x - 92, base + 4, 16, 14, '#2a9d8f', '#ffd166'); present(g, x - 78, base + 6, 12, 10, '#e63946', '#fbf7ee');
        present(g, x + 88, base + 5, 15, 16, '#9b5de5', '#ffd166');
      }) });
      out.push({ depth: base + 0.5, sp: signSprite(x, base - 82 - 58 - 4, 'GIFT WORKSHOP', 15) });
      // conveyor belt (yard)
      const cy = s.y + 22;
      out.push({ depth: cy + 6, key: 'conveyor', sp: sprite(x - 80, cy - 30, 160, 52, g => {
        g.fillStyle = 'rgba(12,20,52,0.25)'; g.beginPath(); g.ellipse(x, cy + 14, 72, 6, 0, 0, TAU); g.fill();
        g.fillStyle = '#4a5068'; g.fillRect(x - 58, cy - 2, 5, 16); g.fillRect(x + 53, cy - 2, 5, 16); g.fillRect(x - 3, cy - 2, 5, 16);
        g.fillStyle = '#2b2f3e'; rr(g, x - 66, cy - 12, 132, 12, 6); g.fill();
        g.fillStyle = '#5a6382'; rr(g, x - 66, cy - 14, 132, 4, 2); g.fill();
        // wrapping machine on the right end
        g.fillStyle = '#c8102e'; rr(g, x + 46, cy - 36, 30, 30, 4); g.fill();
        g.fillStyle = '#ffd166'; g.fillRect(x + 46, cy - 26, 30, 4);
        g.fillStyle = '#1b1b26'; rr(g, x + 42, cy - 22, 8, 14, 2); g.fill();
        g.fillStyle = '#f2f6ff'; rr(g, x + 44, cy - 40, 34, 6, 3); g.fill();
      }) });
    }
    if ((s = st('cookies'))) {
      const x = s.x, base = s.y - 46;
      out.push({ depth: base, sp: sprite(x - 130, base - 125, 260, 140, g => {
        const w = 150, h = 58, rh = 34;
        g.fillStyle = 'rgba(12,20,52,0.25)'; g.beginPath(); g.ellipse(x, base + 2, 96, 9, 0, 0, TAU); g.fill();
        g.fillStyle = '#7a4a2a'; g.fillRect(x - 52, base - h - rh + 2, 14, 32);
        g.fillStyle = '#f2f6ff'; rr(g, x - 54, base - h - rh - 2, 18, 6, 3); g.fill();
        emitters.push({ x: x - 45, y: base - h - rh - 2, rate: 4, acc: 0, s: 1, steam: false });
        const gr = g.createLinearGradient(0, base - h, 0, base);
        gr.addColorStop(0, '#c47a3c'); gr.addColorStop(1, '#a35f2c');
        g.fillStyle = gr; g.fillRect(x - w / 2, base - h, w, h);
        // icing squiggles
        g.strokeStyle = '#fff8ef'; g.lineWidth = 2.6;
        g.beginPath(); for (let i = 0; i <= 15; i++) { const xx = x - w / 2 + i * 10; g.quadraticCurveTo(xx - 5, base - 12 + (i % 2 ? 5 : -2), xx, base - 10); } g.stroke();
        // roof: frosting with gumdrops
        g.fillStyle = '#6b3b1f';
        g.beginPath(); g.moveTo(x - w / 2 - 14, base - h + 2); g.lineTo(x - w / 2 + 16, base - h - rh); g.lineTo(x + w / 2 - 16, base - h - rh); g.lineTo(x + w / 2 + 14, base - h + 2); g.closePath(); g.fill();
        g.fillStyle = '#fff8ef';
        g.beginPath(); g.moveTo(x - w / 2 - 14, base - h + 2); g.lineTo(x - w / 2 + 16, base - h - rh - 4); g.lineTo(x + w / 2 - 16, base - h - rh - 4); g.lineTo(x + w / 2 + 14, base - h + 2);
        for (let i = 12; i >= 0; i--) { const xx = x - w / 2 - 14 + (w + 28) * i / 12; g.lineTo(xx, base - h + 2 + (i % 2 ? 9 : 3)); }
        g.closePath(); g.fill();
        const gum = ['#e63946', '#06d6a0', '#ffd166', '#4cc9f0', '#f15bb5'];
        for (let i = 0; i < 9; i++) { g.fillStyle = gum[i % 5]; g.beginPath(); g.arc(x - w / 2 + 6 + i * 17.5, base - h - rh + 10 + (i % 2) * 12, 3.6, Math.PI, TAU); g.fill(); }
        windowPane(g, x - 62, base - 50, 26, 22, true);
        windowPane(g, x + 36, base - 50, 26, 22, true);
        g.fillStyle = '#4b2418'; rr(g, x - 13, base - 40, 26, 40, 13); g.fill();
        g.fillStyle = '#ffd166'; g.beginPath(); g.arc(x + 6, base - 20, 1.6, 0, TAU); g.fill();
        // candy-cane pillars
        candyCane(g, x - w / 2 - 6, base, 1.2); candyCane(g, x + w / 2 + 6, base, 1.2);
        for (let i = 0; i <= 10; i++) bulbs.push({ x: x - w / 2 + (w * i) / 10, y: base - h + 6 + Math.sin(i / 10 * Math.PI) * 6, c: (i + 1) % 4, p: i * 0.9 });
      }) });
      out.push({ depth: base + 0.5, sp: signSprite(x, base - 58 - 34 + 12, 'COOKIE BAKERY', 15) });
      // brick oven (yard)
      const ob = s.y + 30;
      out.push({ depth: ob, key: 'oven', sp: sprite(x - 70, ob - 80, 140, 92, g => {
        g.fillStyle = 'rgba(12,20,52,0.3)'; g.beginPath(); g.ellipse(x, ob + 2, 60, 7, 0, 0, TAU); g.fill();
        // pipe
        g.fillStyle = '#4a4f63'; g.fillRect(x + 18, ob - 74, 10, 30);
        g.fillStyle = '#2f3345'; g.fillRect(x + 15, ob - 76, 16, 5);
        emitters.push({ x: x + 23, y: ob - 76, rate: 6, acc: 0, s: 0.8, steam: true });
        const gr = g.createRadialGradient(x - 12, ob - 40, 5, x, ob - 20, 60);
        gr.addColorStop(0, '#d0674a'); gr.addColorStop(1, '#8a3424');
        g.fillStyle = gr;
        g.beginPath(); g.moveTo(x - 48, ob); g.bezierCurveTo(x - 50, ob - 62, x + 50, ob - 62, x + 48, ob); g.closePath(); g.fill();
        g.strokeStyle = 'rgba(60,20,10,0.35)'; g.lineWidth = 1;
        for (let row = 0; row < 5; row++) {
          const yy = ob - 8 - row * 9;
          g.beginPath(); g.moveTo(x - 46 + row * 4, yy); g.lineTo(x + 46 - row * 4, yy); g.stroke();
          for (let k = -4; k <= 4; k++) { const xx = x + k * 11 + (row % 2) * 5.5; if (Math.abs(xx - x) < 44 - row * 5) { g.beginPath(); g.moveTo(xx, yy); g.lineTo(xx, yy + 9); g.stroke(); } }
        }
        g.fillStyle = '#f2f6ff';
        g.beginPath(); g.moveTo(x - 30, ob - 40); g.bezierCurveTo(x - 20, ob - 52, x + 20, ob - 52, x + 30, ob - 40); g.quadraticCurveTo(x, ob - 44, x - 30, ob - 40); g.fill();
        // mouth
        g.fillStyle = '#2a0f08'; g.beginPath(); g.moveTo(x - 20, ob); g.bezierCurveTo(x - 20, ob - 30, x + 20, ob - 30, x + 20, ob); g.closePath(); g.fill();
        // tray of cookies at front
        g.fillStyle = '#8a8fa6'; rr(g, x - 36, ob - 2, 72, 6, 2); g.fill();
        g.fillStyle = '#c98a4b';
        for (let i = 0; i < 6; i++) { g.beginPath(); g.ellipse(x - 28 + i * 11.2, ob - 2, 4.4, 2.2, 0, 0, TAU); g.fill(); }
        g.fillStyle = '#4b2418'; for (let i = 0; i < 6; i++) { g.fillRect(x - 29 + i * 11.2, ob - 3, 1.2, 1.2); g.fillRect(x - 27 + i * 11.2, ob - 2, 1.2, 1.2); }
      }) });
    }
    if ((s = st('tree'))) {
      const x = s.x, base = s.y - 40;
      TREE.length = 0;
      out.push({ depth: base, key: 'tree', sp: sprite(x - 110, base - 200, 220, 215, g => {
        g.fillStyle = 'rgba(12,20,52,0.28)'; g.beginPath(); g.ellipse(x, base + 2, 80, 10, 0, 0, TAU); g.fill();
        g.fillStyle = '#4b2e1a'; g.fillRect(x - 8, base - 22, 16, 22);
        const tiers = [[base - 14, 70, 52], [base - 50, 58, 50], [base - 86, 46, 46], [base - 118, 33, 42], [base - 146, 20, 34]];
        tiers.forEach(([ty, tw, th], i) => {
          const gr = g.createLinearGradient(x - tw, 0, x + tw, 0);
          gr.addColorStop(0, '#1a4a37'); gr.addColorStop(0.45, '#23664a'); gr.addColorStop(1, '#123629');
          g.fillStyle = gr;
          g.beginPath(); g.moveTo(x - tw, ty);
          g.quadraticCurveTo(x - tw * 0.45, ty - th * 0.5, x, ty - th);
          g.quadraticCurveTo(x + tw * 0.45, ty - th * 0.5, x + tw, ty);
          for (let k = 6; k >= 0; k--) g.quadraticCurveTo(x - tw + (2 * tw) * (k + 0.5) / 7, ty + 7, x - tw + (2 * tw) * k / 7, ty);
          g.fill();
          g.fillStyle = 'rgba(240,246,255,0.92)';
          for (let k = 0; k < 7; k++) { g.beginPath(); g.ellipse(x - tw + (2 * tw) * (k + 0.5) / 7, ty + 1.5, tw / 9, 2.6, 0, Math.PI, TAU); g.fill(); }
          // garland swoop
          g.strokeStyle = 'rgba(255,214,102,0.9)'; g.lineWidth = 1.8;
          g.beginPath(); g.moveTo(x - tw * 0.8, ty - th * 0.32); g.quadraticCurveTo(x, ty - th * 0.05, x + tw * 0.8, ty - th * 0.42); g.stroke();
          // ornament / light anchors
          const n = 3 + (4 - i);
          for (let k = 0; k < n; k++) {
            const u = (k + 0.5) / n, ox = x - tw * 0.82 + tw * 1.64 * u, oy = ty - th * 0.18 - Math.sin(u * Math.PI) * 6 + ((k * 13) % 7) - 3;
            TREE.push({ x: ox, y: oy, c: (k + i) % 6, p: R() * TAU, kind: (k + i) % 2 });
          }
        });
        // presents under the tree
        present(g, x - 44, base + 6, 20, 15, '#e63946', '#ffd166'); present(g, x - 22, base + 9, 15, 12, '#2a9d8f', '#fbf7ee');
        present(g, x + 30, base + 7, 22, 17, '#9b5de5', '#ffd166'); present(g, x + 52, base + 8, 13, 10, '#4cc9f0', '#e63946');
      }) });
      out.push({ depth: base + 40, sp: sprite(x - 175, base - 20, 90, 70, g => { // sign post
        g.fillStyle = '#5d361b'; g.fillRect(x - 152, base + 10, 4, 30); g.fillRect(x - 112, base + 10, 4, 30);
      }) });
      out.push({ depth: base + 40.5, sp: signSprite(x - 130, base + 12, 'THE GREAT TREE', 13) });
    }
    if ((s = st('snowman'))) {
      const x = s.x, y = s.y;
      out.push({ depth: y - 58, sp: sprite(x - 140, y - 110, 280, 70, g => {
        // picket fence behind the field
        g.fillStyle = 'rgba(12,20,52,0.18)'; g.fillRect(x - 120, y - 52, 240, 6);
        g.fillStyle = '#8a5a3a'; g.fillRect(x - 122, y - 74, 244, 4); g.fillRect(x - 122, y - 62, 244, 4);
        for (let i = 0; i <= 20; i++) {
          const px = x - 120 + i * 12;
          g.fillStyle = '#9c6a45'; g.beginPath(); g.moveTo(px - 3, y - 54); g.lineTo(px - 3, y - 82); g.lineTo(px, y - 86); g.lineTo(px + 3, y - 82); g.lineTo(px + 3, y - 54); g.fill();
          g.fillStyle = '#f2f6ff'; g.beginPath(); g.ellipse(px, y - 85, 3.6, 2, 0, 0, TAU); g.fill();
        }
        g.fillStyle = '#e8eefc'; g.beginPath(); g.ellipse(x, y - 54, 130, 6, 0, Math.PI, TAU); g.fill();
      }) });
      out.push({ depth: y - 57.5, sp: signSprite(x, y - 92, 'SNOWMAN FIELD', 15) });
      out.push({ depth: y + 60, sp: sprite(x - 130, y + 20, 260, 60, g => { // snowball piles + sled
        for (const [dx, dy, r] of [[-96, 48, 8], [-84, 50, 6], [-90, 42, 5], [92, 44, 7], [104, 48, 5]]) {
          g.drawImage(SNOWBALL, x + dx - r, y + dy - r * 2, r * 2, r * 2);
        }
        g.fillStyle = '#b5302a'; rr(g, x + 50, y + 44, 30, 6, 3); g.fill();
        g.strokeStyle = '#c9963a'; g.lineWidth = 2; g.beginPath(); g.moveTo(x + 48, y + 52); g.lineTo(x + 82, y + 52); g.quadraticCurveTo(x + 88, y + 52, x + 86, y + 46); g.stroke();
      }) });
    }
    if ((s = st('reindeer'))) {
      const x = s.x, base = s.y - 50;
      out.push({ depth: base, sp: sprite(x - 130, base - 140, 260, 156, g => {
        const w = 196, h = 72, rh = 46;
        g.fillStyle = 'rgba(12,20,52,0.25)'; g.beginPath(); g.ellipse(x, base + 2, 110, 9, 0, 0, TAU); g.fill();
        const gr = g.createLinearGradient(0, base - h, 0, base);
        gr.addColorStop(0, '#8f2f2a'); gr.addColorStop(1, '#6e221f');
        g.fillStyle = gr; g.fillRect(x - w / 2, base - h, w, h);
        g.strokeStyle = 'rgba(0,0,0,0.2)'; g.lineWidth = 1;
        for (let xx = x - w / 2 + 9; xx < x + w / 2; xx += 9) { g.beginPath(); g.moveTo(xx, base - h); g.lineTo(xx, base); g.stroke(); }
        // open stalls
        g.fillStyle = '#2a1712'; g.fillRect(x - 84, base - 52, 70, 52); g.fillRect(x + 14, base - 52, 70, 52);
        g.fillStyle = '#d9b25a'; g.beginPath(); g.ellipse(x - 49, base - 2, 34, 8, 0, Math.PI, TAU); g.ellipse(x + 49, base - 2, 34, 8, 0, Math.PI, TAU); g.fill();
        g.strokeStyle = '#efe0c0'; g.lineWidth = 3;
        for (const ox of [-84, 14]) { g.strokeRect(x + ox, base - 52, 70, 52); g.beginPath(); g.moveTo(x + ox, base - 52); g.lineTo(x + ox + 70, base); g.moveTo(x + ox + 70, base - 52); g.lineTo(x + ox, base); g.stroke(); }
        // hay loft
        g.fillStyle = '#efe0c0'; g.fillRect(x - w / 2, base - h, w, 4);
        g.fillStyle = '#2a1712'; g.beginPath(); g.moveTo(x - 14, base - h - 4); g.lineTo(x, base - h - 22); g.lineTo(x + 14, base - h - 4); g.fill();
        // roof
        g.fillStyle = '#3a2a30';
        g.beginPath(); g.moveTo(x - w / 2 - 14, base - h + 3); g.lineTo(x - w / 4, base - h - rh * 0.8); g.lineTo(x, base - h - rh); g.lineTo(x + w / 4, base - h - rh * 0.8); g.lineTo(x + w / 2 + 14, base - h + 3); g.closePath(); g.fill();
        snowCap(g, x - w / 2 - 14, base - h + 3, x - w / 4, base - h - rh * 0.8, 6, 6);
        snowCap(g, x - w / 4, base - h - rh * 0.8, x, base - h - rh, 6, 5);
        snowCap(g, x, base - h - rh, x + w / 4, base - h - rh * 0.8, 6, 5);
        snowCap(g, x + w / 4, base - h - rh * 0.8, x + w / 2 + 14, base - h + 3, 6, 6);
        icicles(g, x - w / 2, x + w / 2, base - h + 4, 18, 7);
        g.fillStyle = '#f2c14e'; g.beginPath(); g.arc(x, base - h - rh - 4, 3, 0, TAU); g.fill();
        // hay bales
        for (const ox of [-112, 104]) {
          g.fillStyle = '#d9b25a'; rr(g, x + ox, base - 16, 24, 16, 3); g.fill();
          g.strokeStyle = '#a07a2a'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(x + ox + 7, base - 16); g.lineTo(x + ox + 7, base); g.moveTo(x + ox + 17, base - 16); g.lineTo(x + ox + 17, base); g.stroke();
          g.fillStyle = '#f2f6ff'; g.beginPath(); g.ellipse(x + ox + 12, base - 16, 13, 3, 0, Math.PI, TAU); g.fill();
        }
        for (let i = 0; i <= 12; i++) bulbs.push({ x: x - w / 2 + (w * i) / 12, y: base - h + 9 + Math.sin(i / 12 * Math.PI) * 8, c: (i + 2) % 4, p: i * 0.6 });
      }) });
      out.push({ depth: base + 0.5, sp: signSprite(x, base - 72 - 46 - 18, 'REINDEER STABLE', 15) });
      out.push({ depth: s.y + 40, sp: sprite(x - 30, s.y + 14, 60, 34, g => { // hay pile + trough
        g.fillStyle = '#7b4a26'; rr(g, x - 22, s.y + 30, 44, 12, 3); g.fill();
        g.fillStyle = '#e4bf62';
        g.beginPath(); g.ellipse(x, s.y + 30, 22, 8, 0, Math.PI, TAU); g.fill();
        g.strokeStyle = '#b38a35'; g.lineWidth = 1;
        for (let i = 0; i < 9; i++) { g.beginPath(); g.moveTo(x - 16 + i * 4, s.y + 30); g.lineTo(x - 18 + i * 4.4, s.y + 24 - (i % 3) * 2); g.stroke(); }
      }) });
    }
    return out;
  }
  const TREE = [];

  function buildProps() {
    const out = [];
    const lamps = [[600, 446], [1000, 446], [240, 560], [1360, 560], [800, 792]];
    for (const [x, y] of lamps) out.push({ depth: y, sp: sprite(x - 14, y - 104, 28, 110, g => lamp(g, x, y)) });
    out.push({ depth: PLAZA.y, sp: sprite(PLAZA.x - 110, PLAZA.y - 132, 220, 140, g => northPole(g, PLAZA.x, PLAZA.y)) });
    for (const [x, y, s] of [[48, 430, 1.0], [1556, 420, 1.1], [120, 560, 0.75], [26, 700, 1.25], [1590, 600, 0.9], [640, 610, 0.55], [968, 612, 0.58]]) {
      out.push({ depth: y, sp: sprite(x - 40 * s, y - 100 * s, 80 * s, 108 * s, g => pine(g, x, y, s)) });
    }
    for (const [x, y] of [[700, 400], [905, 402], [690, 572], [915, 574]]) out.push({ depth: y, sp: sprite(x - 6, y - 40, 20, 44, g => candyCane(g, x, y, 1)) });
    // string-light wires between lamps & pole
    wires = [[600, 360, 800, 372], [800, 372, 1000, 360], [240, 474, 600, 360], [1000, 360, 1360, 474]];
    for (const [x0, y0, x1, y1] of wires) {
      const n = Math.round(Math.hypot(x1 - x0, y1 - y0) / 22);
      for (let i = 1; i < n; i++) {
        const t = i / n, sag = 4 * t * (1 - t) * 26;
        bulbs.push({ x: lerp(x0, x1, t), y: lerp(y0, y1, t) + sag + 3, c: i % 4, p: i * 0.45 + x0 });
      }
    }
    return out;
  }

  function rebuildStatic() {
    windows = []; emitters = []; lampGlows = []; bulbs = [];
    skyLayer = sprite(0, 0, W, H, paintSky);
    sceneLayer = sprite(0, 0, W, H, paintScene);
    statics = [...buildStations(), ...buildProps()];
    tagCache.clear();
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    CW = window.innerWidth; CH = window.innerHeight;
    S = Math.min(CW / W, CH / H);
    OX = (CW - W * S) / 2; OY = (CH - H * S) / 2;
    PS = S * dpr;
    cv.width = Math.round(CW * dpr); cv.height = Math.round(CH * dpr);
    cv.style.width = CW + 'px'; cv.style.height = CH + 'px';
    ui.style.transform = `translate(${OX}px, ${OY}px) scale(${S})`;
    rebuildStatic();
  }
  let resizeTimer = 0;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(resize, 120); });

  // ---------------------------------------------------------------- particles
  const PMAX = 1600;
  const parts = []; for (let i = 0; i < PMAX; i++) parts.push({ on: false, type: 0, layer: 0, x: 0, y: 0, vx: 0, vy: 0, g: 0, drag: 0, life: 0, max: 1, size: 1, size2: 1, rot: 0, vr: 0, col: 0, a: 1 });
  let pIdx = 0;
  // types: 0 smoke, 1 heart, 2 sparkle, 3 confetti, 4 spark, 5 snow puff, 6 rocket, 7 question mark
  function spawn(type, layer, x, y, vx, vy, life, size, col) {
    for (let n = 0; n < PMAX; n++) {
      pIdx = (pIdx + 1) % PMAX;
      const p = parts[pIdx];
      if (p.on) continue;
      p.on = true; p.type = type; p.layer = layer; p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.life = 0; p.max = life;
      p.size = size; p.size2 = size; p.col = col || 0; p.rot = Math.random() * TAU; p.vr = rand(-3, 3); p.g = 0; p.drag = 0; p.a = 1;
      return p;
    }
    return null;
  }
  const CONFETTI = ['#e63946', '#ffd166', '#06d6a0', '#4cc9f0', '#f15bb5', '#fbf7ee', '#9b5de5', '#ff8c1a'];
  const HEARTS = ['#ff4d6d', '#ff7aa2', '#ff2e63', '#ffb3c6'];

  function heartBurst(x, y, n) {
    for (let i = 0; i < n; i++) {
      const p = spawn(1, 0, x + rand(-14, 14), y + rand(-6, 6), rand(-40, 40), rand(-80, -35), rand(1.4, 2.4), rand(5, 9), i % HEARTS.length);
      if (p) { p.drag = 0.6; p.g = -6; }
    }
    for (let i = 0; i < n; i++) { const a = rand(0, TAU), v = rand(30, 90); const p = spawn(2, 0, x, y, Math.cos(a) * v, Math.sin(a) * v - 20, rand(0.6, 1.1), rand(6, 11), 1); if (p) p.drag = 2.5; }
  }
  function confettiBurst(x, y, n, layer = 1) {
    for (let i = 0; i < n; i++) {
      const a = rand(-Math.PI * 0.95, -Math.PI * 0.05), v = rand(200, 620);
      const p = spawn(3, layer, x, y, Math.cos(a) * v, Math.sin(a) * v, rand(2.2, 3.6), rand(5, 10), i % CONFETTI.length);
      if (p) { p.g = 420; p.drag = 1.6; p.vr = rand(-12, 12); }
    }
  }
  function snowPuff(x, y, n = 8, layer = 0) {
    for (let i = 0; i < n; i++) {
      const a = rand(Math.PI, TAU), v = rand(15, 55);
      const p = spawn(5, layer, x + rand(-6, 6), y - 3, Math.cos(a) * v, Math.sin(a) * v * 0.5, rand(0.5, 0.9), rand(5, 10));
      if (p) p.drag = 3;
    }
  }
  function firework(x, y) {
    const col = Math.floor(Math.random() * SPARK_SPRITES.length), n = 72;
    const ring = Math.random() < 0.35;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rand(-0.05, 0.05), v = ring ? 230 : rand(50, 270);
      const p = spawn(4, 1, x, y, Math.cos(a) * v, Math.sin(a) * v, rand(1.3, 2.2), rand(11, 18), (i % 5 === 0) ? 6 : col);
      if (p) { p.g = 70; p.drag = 1.3; }
    }
    const f = spawn(2, 1, x, y, 0, 0, 0.35, 90, 0); if (f) f.drag = 0;
  }

  function updateParticles(dt) {
    for (let i = 0; i < PMAX; i++) {
      const p = parts[i]; if (!p.on) continue;
      p.life += dt;
      if (p.life >= p.max) {
        if (p.type === 6) firework(p.x, p.y);
        p.on = false; continue;
      }
      const dr = 1 - Math.min(1, p.drag * dt);
      p.vx *= dr; p.vy *= dr; p.vy += p.g * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
      if (p.type === 0) p.vx += wind * 0.25 * dt;
      if (p.type === 6 && Math.random() < 0.7) { const q = spawn(4, 1, p.x, p.y, rand(-15, 15), rand(10, 40), 0.5, 6, 1); if (q) q.g = 60; }
    }
  }

  function drawParticles(g, layer) {
    // additive types first
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < PMAX; i++) {
      const p = parts[i]; if (!p.on || p.layer !== layer) continue;
      const k = p.life / p.max;
      if (p.type === 4 || p.type === 6) {
        const s = p.size * (p.type === 6 ? 1 : (1 - k * 0.6));
        g.globalAlpha = p.type === 6 ? 1 : Math.min(1, (1 - k) * 1.6) * (0.75 + 0.25 * Math.sin(p.life * 40 + i));
        g.drawImage(SPARK_SPRITES[p.col], p.x - s / 2, p.y - s / 2, s, s);
      } else if (p.type === 2) {
        const s = p.size * (1 - k);
        g.globalAlpha = 1 - k;
        g.drawImage(p.col === 1 ? GPINK : GW, p.x - s, p.y - s, s * 2, s * 2);
      }
    }
    g.globalCompositeOperation = 'source-over';
    for (let i = 0; i < PMAX; i++) {
      const p = parts[i]; if (!p.on || p.layer !== layer) continue;
      const k = p.life / p.max;
      if (p.type === 0) {
        const s = lerp(p.size, p.size * 3.6, k);
        g.globalAlpha = (k < 0.15 ? k / 0.15 : 1 - (k - 0.15) / 0.85) * (p.col ? 0.38 : 0.22);
        g.drawImage(PUFF, p.x - s, p.y - s, s * 2, s * 2);
      } else if (p.type === 5) {
        const s = lerp(p.size, p.size * 2, k);
        g.globalAlpha = (1 - k) * 0.85; g.drawImage(PUFF, p.x - s, p.y - s, s * 2, s * 2);
      } else if (p.type === 1) {
        g.globalAlpha = k > 0.7 ? (1 - k) / 0.3 : Math.min(1, k * 8);
        g.fillStyle = HEARTS[p.col];
        const s = p.size * (k < 0.15 ? easeOutBack(k / 0.15) : 1);
        heartPath(g, p.x + Math.sin(p.life * 5 + i) * 4, p.y, s); g.fill();
      } else if (p.type === 3) {
        g.globalAlpha = k > 0.8 ? (1 - k) / 0.2 : 1;
        g.fillStyle = CONFETTI[p.col];
        const c = Math.cos(p.rot), sn = Math.sin(p.rot), fl = Math.cos(p.life * 9 + i);
        g.setTransform(c * PS, sn * PS, -sn * PS * fl, c * PS * fl, (p.x * S + OX + shakeX * S) * dpr, (p.y * S + OY + shakeY * S) * dpr);
        g.fillRect(-p.size / 2, -p.size * 0.3, p.size, p.size * 0.6);
        setWorld(g);
      } else if (p.type === 7) {
        g.globalAlpha = Math.sin(k * Math.PI);
        g.font = `900 ${p.size}px ${FONT}`; g.textAlign = 'center'; g.fillStyle = '#ffd166';
        g.fillText('?', p.x, p.y);
      }
    }
    g.globalAlpha = 1;
  }

  // ---------------------------------------------------------------- snow
  const NF = 380, fx = new Float32Array(NF), fy = new Float32Array(NF), fz = new Float32Array(NF), fp = new Float32Array(NF);
  for (let i = 0; i < NF; i++) { fx[i] = Math.random() * W; fy[i] = Math.random() * H; fz[i] = i < 210 ? 0 : i < 345 ? 1 : 2; fp[i] = Math.random() * TAU; }
  let wind = 10;
  function updateSnow(dt, t) {
    wind = 10 + Math.sin(t * 0.13) * 14 + Math.sin(t * 0.41) * 5;
    for (let i = 0; i < NF; i++) {
      const z = fz[i], sp = z === 0 ? 16 : z === 1 ? 32 : 62;
      fy[i] += (sp + Math.sin(fp[i]) * 4) * dt;
      fx[i] += (wind * (0.4 + z * 0.4) + Math.sin(t * 0.9 + fp[i]) * (6 + z * 6)) * dt;
      if (fy[i] > H + 12) { fy[i] = -12; fx[i] = Math.random() * W; }
      if (fx[i] > W + 12) fx[i] -= W + 24; else if (fx[i] < -12) fx[i] += W + 24;
    }
  }
  function drawSnow(g) {
    g.fillStyle = '#ffffff';
    g.globalAlpha = 0.55; g.beginPath();
    for (let i = 0; i < NF; i++) if (fz[i] === 0) { g.moveTo(fx[i] + 1, fy[i]); g.arc(fx[i], fy[i], 1, 0, TAU); }
    g.fill();
    g.globalAlpha = 0.85; g.beginPath();
    for (let i = 0; i < NF; i++) if (fz[i] === 1) { g.moveTo(fx[i] + 1.9, fy[i]); g.arc(fx[i], fy[i], 1.9, 0, TAU); }
    g.fill();
    g.globalAlpha = 0.7;
    for (let i = 0; i < NF; i++) if (fz[i] === 2) { const s = 5 + (i % 4); g.drawImage(PUFF, fx[i] - s, fy[i] - s, s * 2, s * 2); }
    g.globalAlpha = 1;
  }

  // ---------------------------------------------------------------- footprints
  const FPN = 900, fpx = new Float32Array(FPN), fpy = new Float32Array(FPN), fpt = new Float32Array(FPN).fill(-99);
  let fpI = 0;
  function footprint(x, y, t) { fpx[fpI] = x; fpy[fpI] = y; fpt[fpI] = t; fpI = (fpI + 1) % FPN; }
  function drawFootprints(g, t) {
    g.fillStyle = '#5d6fa8';
    for (let i = 0; i < FPN; i++) {
      const age = t - fpt[i]; if (age > 7 || age < 0) continue;
      g.globalAlpha = 0.32 * (1 - age / 7);
      g.fillRect(fpx[i] - 2.2, fpy[i] - 1, 4.4, 2.2);
    }
    g.globalAlpha = 1;
  }

  // ---------------------------------------------------------------- dynamic station parts
  const PRESENT_COLS = [['#e63946', '#ffd166'], ['#2a9d8f', '#fbf7ee'], ['#9b5de5', '#ffd166'], ['#4cc9f0', '#e63946'], ['#ffd166', '#c8102e'], ['#06d6a0', '#f15bb5']];
  function drawConveyorDyn(g, s, t) {
    const x = s.x, cy = s.y + 22;
    for (let i = 0; i < 6; i++) {
      const u = ((t * 24 + i * 22) % 132) / 132;
      const px = x - 62 + u * 110, w = 12 + (i % 3) * 3, h = 10 + (i % 2) * 4;
      g.globalAlpha = u < 0.08 ? u / 0.08 : u > 0.92 ? (1 - u) / 0.08 : 1;
      const c = PRESENT_COLS[i];
      present(g, px, cy - 14, w, h, c[0], c[1]);
    }
    g.globalAlpha = 1;
    g.strokeStyle = '#7d86a6'; g.lineWidth = 1.2;
    for (let i = 0; i < 7; i++) {
      const rx = x - 58 + i * 19, a = t * 6 + i;
      g.beginPath(); g.moveTo(rx + Math.cos(a) * 3.5, cy - 6 + Math.sin(a) * 3.5); g.lineTo(rx - Math.cos(a) * 3.5, cy - 6 - Math.sin(a) * 3.5); g.stroke();
    }
    // machine light
    g.globalCompositeOperation = 'lighter';
    const on = Math.sin(t * 5) > 0;
    g.globalAlpha = on ? 0.9 : 0.25; g.drawImage(GGREEN, x + 52, cy - 40, 18, 18);
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    g.fillStyle = on ? '#7dffb0' : '#2a6a45'; g.beginPath(); g.arc(x + 61, cy - 31, 2.4, 0, TAU); g.fill();
  }
  function drawOvenDyn(g, s, t) {
    const x = s.x, ob = s.y + 30;
    const fl = 0.75 + Math.sin(t * 13) * 0.08 + Math.sin(t * 7.3) * 0.08 + Math.sin(t * 23) * 0.05;
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = 0.55 * fl; g.drawImage(GWARM, x - 60, ob - 70, 120, 90);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    for (let i = 0; i < 4; i++) {
      const fxx = x - 12 + i * 8, h = 9 + Math.sin(t * 9 + i * 1.7) * 4 + Math.sin(t * 15 + i) * 2;
      g.fillStyle = i % 2 ? '#ffb347' : '#ff7b29';
      g.beginPath(); g.moveTo(fxx - 4.5, ob - 4); g.quadraticCurveTo(fxx - 3, ob - 4 - h * 0.6, fxx + Math.sin(t * 6 + i) * 1.5, ob - 4 - h); g.quadraticCurveTo(fxx + 3, ob - 4 - h * 0.6, fxx + 4.5, ob - 4); g.fill();
    }
    g.fillStyle = '#ffe7a6'; g.beginPath(); g.ellipse(x, ob - 4, 10, 3, 0, 0, TAU); g.fill();
  }
  const ORN_COLS = ['#e63946', '#ffd166', '#06d6a0', '#4cc9f0', '#f15bb5', '#fbf7ee'];
  const ORN_GLOW = [GRED, GGOLD, GGREEN, GBLUE, GPINK, GW];
  function drawTreeDyn(g, s, t) {
    for (let i = 0; i < TREE.length; i++) {
      const o = TREE[i];
      if (o.kind) { // ornament ball
        g.fillStyle = ORN_COLS[o.c]; g.beginPath(); g.arc(o.x, o.y, 3.6, 0, TAU); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.75)'; g.beginPath(); g.arc(o.x - 1.2, o.y - 1.2, 1.1, 0, TAU); g.fill();
      }
    }
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < TREE.length; i++) {
      const o = TREE[i], tw = 0.5 + 0.5 * Math.sin(t * 2.6 + o.p);
      g.globalAlpha = o.kind ? 0.25 + tw * 0.35 : 0.35 + tw * 0.65;
      const r = o.kind ? 10 : 7 + tw * 5;
      g.drawImage(ORN_GLOW[o.c], o.x - r, o.y - r, r * 2, r * 2);
    }
    // star topper
    const sx = s.x, sy = s.y - 40 - 186;
    const pulse = 0.8 + 0.2 * Math.sin(t * 3);
    g.globalAlpha = 0.6 * pulse; g.drawImage(GGOLD, sx - 46, sy - 46, 92, 92);
    g.globalAlpha = 0.25; g.save(); g.translate(sx, sy); g.rotate(t * 0.4);
    g.fillStyle = '#fff1b8';
    for (let i = 0; i < 6; i++) { g.rotate(Math.PI / 3); g.beginPath(); g.moveTo(-2, 0); g.lineTo(0, -44 * pulse); g.lineTo(2, 0); g.fill(); }
    g.restore();
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    g.fillStyle = '#ffd166'; starPath(g, sx, sy, 13, 5.5, 5, Math.sin(t * 0.8) * 0.15); g.fill();
    g.fillStyle = '#fff6c9'; starPath(g, sx - 1, sy - 1, 6, 2.5, 5, Math.sin(t * 0.8) * 0.15); g.fill();
    if (Math.random() < 0.06) { const p = spawn(2, 0, sx + rand(-14, 14), sy + rand(-12, 12), rand(-10, 10), rand(-20, 5), 0.8, rand(5, 9), 0); if (p) p.drag = 1; }
  }

  function drawSnowmanDyn(g, s, t) {
    const x = s.x, y = s.y + 24;
    const u = t % 24;
    const k = (a, b) => clamp((u - a) / (b - a), 0, 1);
    let melt = 1, fade = 1;
    if (u > 21.5) { const m = k(21.5, 23.2); melt = 1 - m * 0.65; fade = 1 - k(22.6, 23.4); }
    if (fade <= 0) return;
    g.globalAlpha = fade;
    g.fillStyle = 'rgba(12,20,52,0.22)'; g.beginPath(); g.ellipse(x, y, 34, 7, 0, 0, TAU); g.fill();
    const r0 = lerp(6, 25, easeOutCubic(k(0, 3.2))) * (u > 21.5 ? 1 + (1 - melt) * 0.3 : 1);
    const bx = x - (1 - easeOutCubic(k(0, 3.2))) * 34;
    g.drawImage(SNOWBALL, bx - r0, y - r0 * 2 * melt, r0 * 2, r0 * 2 * melt);
    if (u < 3.2) { g.strokeStyle = 'rgba(140,165,215,0.7)'; g.lineWidth = 1.2; const a = u * 5; g.beginPath(); g.arc(bx, y - r0, r0 * 0.6, a, a + 1.3); g.stroke(); }
    const top0 = y - r0 * 2 * melt + 6;
    if (u > 3.5) {
      const kk = k(3.5, 5.6), r1 = 18, drop = (1 - easeOutBounce(kk)) * 80;
      g.drawImage(SNOWBALL, x - r1, top0 - r1 * 2 * melt - drop, r1 * 2, r1 * 2 * melt);
      if (u > 3.5 && u < 3.7) { /* placeholder */ }
      // buttons
      if (u > 8.3) { g.fillStyle = '#1d1a2b'; for (let i = 0; i < 3; i++) { g.beginPath(); g.arc(x + 1, top0 - 9 * melt - i * 9 * melt - drop, 2, 0, TAU); g.fill(); } }
      const top1 = top0 - r1 * 2 * melt + 5 - drop;
      if (u > 5.9) {
        const k2 = k(5.9, 8), r2 = 13, d2 = (1 - easeOutBounce(k2)) * 80;
        const hy = top1 - r2 * melt - d2;
        g.drawImage(SNOWBALL, x - r2, top1 - r2 * 2 * melt - d2, r2 * 2, r2 * 2 * melt);
        if (u > 8.6) { // face
          const pp = easeOutBack(k(8.6, 9.1));
          g.fillStyle = '#1d1a2b'; g.beginPath(); g.arc(x - 4.5, hy - 2, 1.8 * pp, 0, TAU); g.arc(x + 4.5, hy - 2, 1.8 * pp, 0, TAU); g.fill();
          for (let i = 0; i < 5; i++) { g.beginPath(); g.arc(x - 5 + i * 2.5, hy + 5 + Math.sin(i / 4 * Math.PI) * 1.8, 0.9 * pp, 0, TAU); g.fill(); }
        }
        if (u > 9.4) { // carrot
          const pp = easeOutBack(k(9.4, 10));
          g.fillStyle = '#ff8c1a'; g.beginPath(); g.moveTo(x, hy - 0.5); g.lineTo(x + 14 * pp, hy + 2); g.lineTo(x, hy + 2.5); g.fill();
        }
        if (u > 11.6) { // scarf
          const pp = k(11.6, 12.6);
          g.fillStyle = '#e63946';
          g.beginPath(); g.ellipse(x, top1 + 1, 13 * pp, 4, 0, 0, TAU); g.fill();
          g.fillRect(x + 4, top1 + 1, 5 * pp, 13 * pp);
          g.fillStyle = '#ffd166'; g.fillRect(x + 4, top1 + 8, 5 * pp, 2);
        }
        if (u > 10.3) { // top hat dropping in
          const kh = k(10.3, 11.4), hd = (1 - easeOutBounce(kh)) * 120;
          const ht = hy - r2 * melt + 3 - hd;
          g.fillStyle = '#1f1d2b'; g.beginPath(); g.ellipse(x, ht, 14, 3, -0.08, 0, TAU); g.fill();
          g.fillRect(x - 9, ht - 16, 18, 16);
          g.fillStyle = '#c8102e'; g.fillRect(x - 9, ht - 5, 18, 3);
        }
        if (u > 12.8) { // stick arms, waving when complete
          const pp = k(12.8, 13.6), wave = u > 13.8 ? Math.sin(t * 6) * 0.3 : 0;
          g.strokeStyle = '#5b3a1e'; g.lineWidth = 2; g.lineCap = 'round';
          const ay = top0 - 22 * melt - drop;
          g.save(); g.translate(x + 15, ay); g.rotate(-0.7 + wave); g.beginPath(); g.moveTo(0, 0); g.lineTo(22 * pp, 0); g.moveTo(15 * pp, 0); g.lineTo(20 * pp, -6 * pp); g.stroke(); g.restore();
          g.save(); g.translate(x - 15, ay); g.rotate(Math.PI + 0.5); g.beginPath(); g.moveTo(0, 0); g.lineTo(20 * pp, 0); g.moveTo(14 * pp, 0); g.lineTo(19 * pp, 5 * pp); g.stroke(); g.restore();
        }
      }
    }
    if (u > 13.8 && u < 13.9 && Math.random() < 0.6) for (let i = 0; i < 3; i++) { const p = spawn(2, 0, x + rand(-30, 30), y - rand(20, 80), 0, -15, 0.8, 9, 0); if (p) p.drag = 1; }
    if (u > 22.5 && u < 22.6 && Math.random() < 0.5) snowPuff(x, y - 20, 4);
    g.globalAlpha = 1;
  }

  function drawReindeer(g, x, y, f, t, nose, seed) {
    g.save(); g.translate(x, y); g.scale(f * 1.15, 1.15);
    g.fillStyle = 'rgba(12,20,52,0.25)'; g.beginPath(); g.ellipse(0, 0, 24, 4.5, 0, 0, TAU); g.fill();
    const cyc = (t + seed) % 7;
    let head = 0; // 0 up … 1 down eating
    if (cyc < 0.8) head = easeInOutCubic(cyc / 0.8); else if (cyc < 3) head = 1; else if (cyc < 3.8) head = 1 - easeInOutCubic((cyc - 3) / 0.8);
    const chew = head > 0.9 ? Math.sin(t * 14) * 0.6 : Math.sin(t * 7) * 0.3;
    const breathe = Math.sin(t * 2 + seed) * 0.6;
    g.strokeStyle = '#4a2c1a'; g.lineWidth = 3.2; g.lineCap = 'round';
    g.beginPath(); for (const lx of [-14, -8, 9, 15]) { g.moveTo(lx, -20); g.lineTo(lx + (lx > 0 ? 1 : -1) * 0.5, -1); } g.stroke();
    g.fillStyle = '#1d140d'; for (const lx of [-14, -8, 9, 15]) g.fillRect(lx - 2, -2.2, 4, 2.4);
    g.fillStyle = '#9a6a45'; g.beginPath(); g.ellipse(0, -27 + breathe * 0.3, 21, 10.5 + breathe * 0.2, 0, 0, TAU); g.fill();
    g.fillStyle = '#e8cfa6'; g.beginPath(); g.ellipse(2, -21, 13, 4.2, 0, 0, TAU); g.fill();
    // tail
    const tf = Math.sin(t * 9 + seed) > 0.7 ? 0.6 : 0;
    g.fillStyle = '#f4ead8'; g.save(); g.translate(-20, -32); g.rotate(-0.6 - tf); g.beginPath(); g.ellipse(0, -3, 2.6, 4.2, 0, 0, TAU); g.fill(); g.restore();
    // neck + head
    const nb = [13, -32], ang = -0.25 + head * 1.55;
    const hx = nb[0] + Math.sin(ang + 0.6) * 15, hy = nb[1] - Math.cos(ang + 0.6) * 15;
    g.strokeStyle = '#9a6a45'; g.lineWidth = 9; g.beginPath(); g.moveTo(nb[0] - 2, nb[1] + 3); g.lineTo(hx, hy); g.stroke();
    g.strokeStyle = '#c8102e'; g.lineWidth = 3; g.beginPath(); g.moveTo(nb[0] + 1, nb[1] - 3); g.lineTo(nb[0] + 7, nb[1] - 1); g.stroke();
    g.fillStyle = '#f2c14e'; g.beginPath(); g.arc(nb[0] + 5, nb[1] + 1.5, 2.3, 0, TAU); g.fill();
    g.save(); g.translate(hx, hy); g.rotate(ang * 0.9 - 0.15);
    // antlers
    g.strokeStyle = '#e2cfa6'; g.lineWidth = 2; g.lineCap = 'round';
    g.beginPath(); g.moveTo(-1, -5); g.quadraticCurveTo(-8, -14, -4, -22); g.moveTo(-5, -12); g.lineTo(-11, -15); g.moveTo(-5, -18); g.lineTo(0, -21);
    g.moveTo(2, -5); g.quadraticCurveTo(0, -13, 5, -19); g.moveTo(2, -11); g.lineTo(7, -12); g.stroke();
    // ear
    const ew = Math.sin(t * 5 + seed * 3) > 0.92 ? 0.6 : 0;
    g.fillStyle = '#8a5a38'; g.save(); g.translate(-4, -4); g.rotate(-0.9 - ew); g.beginPath(); g.ellipse(0, -4, 2.2, 5, 0, 0, TAU); g.fill(); g.restore();
    g.fillStyle = '#9a6a45'; g.beginPath(); g.ellipse(0, 0, 7.5, 6, 0, 0, TAU); g.fill();
    g.fillStyle = '#b98a62'; g.beginPath(); g.ellipse(7, 2.5 + chew * 0.3, 5.5, 4, 0.1, 0, TAU); g.fill();
    g.fillStyle = '#1d140d'; g.beginPath(); g.arc(1.5, -1.5, 1.3, 0, TAU); g.fill();
    g.fillStyle = '#fff'; g.beginPath(); g.arc(1.9, -1.9, 0.45, 0, TAU); g.fill();
    if (nose) {
      const nb2 = 0.7 + 0.3 * Math.sin(t * 4);
      g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.8 * nb2; g.drawImage(GRED, 12 - 11, 1.5 - 11, 22, 22); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
      g.fillStyle = '#ff2e3c';
    } else g.fillStyle = '#2a1a12';
    g.beginPath(); g.arc(12, 1.5, 2.6, 0, TAU); g.fill();
    g.restore();
    g.restore();
    if (head > 0.95 && Math.random() < 0.01) { const p = spawn(5, 0, x + f * 30, y - 4, f * rand(5, 15), -10, 0.6, 3); if (p) p.drag = 2; }
  }

  // ---------------------------------------------------------------- agents
  const info = new Map();   // agentId → {codename, color}
  const agents = new Map(); // agentId → village sprite state
  const partner = new Map();
  const thinking = new Map(); // agentId → since
  const convos = new Map();
  let lastTickAt = 0, tickDt = 150;
  const STATE_NAMES = ['walk', 'work', 'wait', 'talk'];

  function onTick(list) {
    const tr = performance.now();
    if (lastTickAt) tickDt = clamp(lerp(tickDt, tr - lastTickAt, 0.2), 90, 320);
    lastTickAt = tr;
    for (let i = 0; i < list.length; i++) {
      const [id, x, y, code, st] = list[i];
      let a = agents.get(id);
      if (!a) {
        a = { id, x, y, px: x, py: y, tx: x, ty: y, t0: tr, code, st, facing: x > W / 2 ? -1 : 1, fv: 1, phase: Math.random() * TAU, mix: 0, speed: 0,
          vis: 0, born: tr, lastSeen: tr, stepN: 0, gone: false };
        a.fv = a.facing;
        agents.set(id, a);
      }
      const jump = Math.hypot(x - a.x, y - a.y) > 260;
      a.px = jump ? x : a.x; a.py = jump ? y : a.y; a.tx = x; a.ty = y; a.t0 = tr;
      a.code = code; a.st = st; a.lastSeen = tr; a.gone = false;
    }
  }

  function updateAgents(dt, nowMs, t) {
    for (const a of agents.values()) {
      if (nowMs - a.lastSeen > 1500) a.gone = true;
      a.vis = clamp(a.vis + (a.gone ? -dt * 2.5 : dt * 2.5), 0, 1);
      if (a.gone && a.vis <= 0) { agents.delete(a.id); continue; }
      const k = clamp((nowMs - a.t0) / tickDt, 0, a.code === 0 ? 1.25 : 1);
      const nx = a.px + (a.tx - a.px) * k, ny = a.py + (a.ty - a.py) * k;
      const dx = nx - a.x, dy = ny - a.y, d = Math.hypot(dx, dy);
      a.x = nx; a.y = ny;
      const v = dt > 0 ? d / dt : 0;
      a.speed = lerp(a.speed, clamp(v / 80, 0, 1.2), Math.min(1, dt * 10));
      if (d > 0.01) {
        const prev = Math.floor(a.phase / Math.PI);
        a.phase += d * (TAU / 26);
        if (Math.floor(a.phase / Math.PI) !== prev && a.vis > 0.5) {
          a.stepN++;
          const side = a.stepN & 1 ? 1 : -1, inv = 1 / d;
          footprint(a.x - dy * inv * 3.2 * side, a.y - dx * inv * 1.6 * side + 1, t);
        }
      }
      // facing
      if (v > 6 && Math.abs(dx) > d * 0.2) a.facing = dx > 0 ? 1 : -1;
      else if (a.code === 2 || a.code === 3) {
        const p = agents.get(partner.get(a.id));
        if (p && Math.abs(p.x - a.x) > 3) a.facing = p.x > a.x ? 1 : -1;
      } else if (a.code === 1 && STATIONS[a.st] && a.speed < 0.2) {
        const sx = STATIONS[a.st].x;
        if (Math.abs(sx - a.x) > 6) a.facing = sx > a.x ? 1 : -1;
      }
      a.fv += (a.facing - a.fv) * Math.min(1, dt * 14);
      const wantMix = (a.code !== 0 && a.speed < 0.25) ? 1 : 0;
      a.mix = clamp(a.mix + (wantMix ? dt * 3 : -dt * 5), 0, 1);
    }
  }

  const EOPT = { color: '', seed: '', scale: 0.95, state: 'idle', station: 0, t: 0, facing: 1, phase: 0, speed: 1, mix: 1, speaking: true, unmask: undefined, shadow: true, lift: 0 };
  function drawAgent(g, a, t) {
    const inf = info.get(a.id);
    EOPT.color = inf ? inf.color : '#8899aa'; EOPT.seed = a.id; EOPT.t = t + (a.id.charCodeAt(0) % 7) * 0.37;
    EOPT.scale = 0.95; EOPT.shadow = true; EOPT.facing = a.fv >= 0 ? 1 : -1; EOPT.phase = a.phase; EOPT.mix = a.mix; EOPT.station = a.st < 0 ? 0 : a.st; EOPT.unmask = undefined; EOPT.lift = 0;
    if (a.speed > 0.18 && (a.code === 0 || a.mix < 0.3)) { EOPT.state = 'walk'; EOPT.speed = clamp(a.speed, 0.3, 1); }
    else if (a.code === 1) EOPT.state = 'work';
    else if (a.code === 2) EOPT.state = 'wait';
    else if (a.code === 3) { EOPT.state = 'talk'; EOPT.speaking = speakerNow.has(a.id); }
    else EOPT.state = 'idle';
    const pop = clamp((performance.now() - a.born) / 450, 0, 1);
    const sc = (pop < 1 ? easeOutBack(pop) : 1);
    g.globalAlpha = a.vis;
    const fx = Math.max(0.12, Math.abs(a.fv));
    if (fx < 0.999 || sc !== 1) {
      g.save(); g.translate(a.x, a.y); g.scale(fx * sc, sc);
      ElfArt.draw(g, 0, 0, EOPT); g.restore();
    } else ElfArt.draw(g, a.x, a.y, EOPT);
    g.globalAlpha = 1;
  }

  // codename tags, cached as tiny sprites
  const tagCache = new Map();
  function tagSprite(id) {
    const inf = info.get(id); if (!inf) return null;
    const key = id + inf.codename + inf.color;
    let tg = tagCache.get(key);
    if (tg) return tg;
    const m = ctx; m.save(); m.font = `800 12.5px ${FONT}`; spacing(m, 0.6); const tw = m.measureText(inf.codename.toUpperCase()).width; m.restore();
    const w = tw + 26, h = 20;
    tg = sprite(-w / 2, -h, w, h + 6, g => {
      g.fillStyle = 'rgba(8,14,38,0.72)'; rr(g, -w / 2, -h, w, h, 10); g.fill();
      g.strokeStyle = inf.color; g.lineWidth = 1.5; rr(g, -w / 2 + 0.75, -h + 0.75, w - 1.5, h - 1.5, 9.25); g.stroke();
      g.fillStyle = inf.color; g.beginPath(); g.arc(-w / 2 + 10, -h / 2, 3.4, 0, TAU); g.fill();
      g.font = `800 12.5px ${FONT}`; spacing(g, 0.6); g.textBaseline = 'middle'; g.textAlign = 'left';
      g.fillStyle = '#f4f7ff'; g.fillText(inf.codename.toUpperCase(), -w / 2 + 17, -h / 2 + 0.5);
    });
    tagCache.set(key, tg);
    return tg;
  }

  // tags of elves nearer the camera win; overlapped tags behind them fade back
  const TAGS = [], TPL = []; for (let i = 0; i < 120; i++) TPL.push({ x: 0, y: 0, w: 0, h: 0 });
  function drawTags(g, dt, alpha) {
    TAGS.length = 0;
    for (const a of agents.values()) if (a.vis > 0.05 && info.has(a.id)) TAGS.push(a);
    TAGS.sort((p, q) => (q.code === 3 || q.code === 2 ? 1 : 0) - (p.code === 3 || p.code === 2 ? 1 : 0) || q.y - p.y);
    let np = 0;
    for (const a of TAGS) {
      const tg = tagSprite(a.id); if (!tg) continue;
      const x = a.x + tg.x, y = a.y - 78 + tg.y;
      let free = true;
      for (let j = 0; j < np; j++) { const p = TPL[j]; if (x < p.x + p.w - 6 && x + tg.w - 6 > p.x && y < p.y + p.h - 4 && y + tg.h - 10 > p.y) { free = false; break; } }
      if (free && np < TPL.length) { const p = TPL[np++]; p.x = x; p.y = y; p.w = tg.w; p.h = tg.h; }
      const want = free ? 1 : 0.14;
      a.tagA = a.tagA == null ? want : a.tagA + (want - a.tagA) * Math.min(1, dt * 6);
      g.globalAlpha = a.vis * alpha * a.tagA;
      g.drawImage(tg.c, x, y, tg.w, tg.h);
    }
    g.globalAlpha = 1;
  }

  // ---------------------------------------------------------------- conversations / bubbles
  const speakerNow = new Set();
  const BFONT = `650 15.5px ${FONT}`, BLINE = 19.5, BMAXW = 245;
  function wrapText(text, maxW) {
    ctx.save(); ctx.font = BFONT; spacing(ctx, 0);
    const words = String(text).split(/\s+/), lines = [];
    let cur = '';
    for (const w of words) {
      const test = cur ? cur + ' ' + w : w;
      if (ctx.measureText(test).width > maxW && cur) { lines.push(cur); cur = w; } else cur = test;
    }
    if (cur) lines.push(cur);
    if (lines.length > 4 && maxW < 340) { ctx.restore(); return wrapText(text, 340); }   // long lines (a human's own clue) get a wider bubble
    if (lines.length > 7) { lines.length = 7; lines[6] = lines[6].replace(/\s*\S*$/, '') + '…'; }
    let mw = 0; for (const l of lines) mw = Math.max(mw, ctx.measureText(l).width);
    ctx.restore();
    return { lines, w: mw };
  }

  function onConvoStart(m) {
    const n = performance.now();
    thinking.set(m.a, n); thinking.set(m.b, n);
    partner.set(m.a, m.b); partner.set(m.b, m.a);
  }
  function onConvo(m) {
    const n = performance.now();
    thinking.delete(m.a); thinking.delete(m.b);
    partner.set(m.a, m.b); partner.set(m.b, m.a);
    convos.set(m.cid, { cid: m.cid, a: m.a, b: m.b, lines: m.lines || [], lineMs: m.lineMs || 3200, start: n, compat: m.compat || 0,
      li: -1, bx: 0, by: 0, tx: 0, ty: 0, bw: 0, bh: 0, wrap: null, pop: n, hearts: false });
  }

  const activeBubbles = [];
  function updateConvos(nowMs) {
    speakerNow.clear();
    activeBubbles.length = 0;
    for (const c of convos.values()) {
      const el = Math.max(0, nowMs - c.start);
      const li = Math.floor(el / c.lineMs);
      if (li >= c.lines.length) {
        if (el > c.lines.length * c.lineMs + 900) {
          convos.delete(c.cid);
          if (partner.get(c.a) === c.b) partner.delete(c.a);
          if (partner.get(c.b) === c.a) partner.delete(c.b);
        }
        continue;
      }
      if (!c.hearts && c.compat >= 7) {
        const A = agents.get(c.a), B = agents.get(c.b);
        if (A && B) heartBurst((A.x + B.x) / 2, Math.min(A.y, B.y) - 60, 6 + (c.compat - 7) * 4);
        c.hearts = true;
      }
      const line = c.lines[li];
      const sp = agents.get(line.who);
      if (!sp) continue;
      speakerNow.add(line.who);
      if (c.li !== li) {
        c.li = li; c.wrap = wrapText(line.text, BMAXW); c.pop = nowMs; c.fresh = true;
        c.bw = Math.max(c.wrap.w, 90) + 24; c.bh = 18 + 12 + c.wrap.lines.length * BLINE;
        c.speaker = line.who; c.elapsedLine = 0;
        if (c.compat >= 9 && li === c.lines.length - 1) { heartBurst(sp.x, sp.y - 70, 5); }
      }
      c.lineEl = el - li * c.lineMs;
      c.ax = sp.x; c.ay = sp.y - 98;
      c.tx = c.ax - c.bw / 2; c.ty = c.ay - 12 - c.bh;
      activeBubbles.push(c);
    }
    // greedy, stable placement: earlier conversations keep their spot, later ones search nearby free space
    B_SORT(activeBubbles);
    let np = 0;
    for (const b of activeBubbles) {
      let bx = 0, by = 0, bestD = 1e9;
      for (let k = 0; k < CANDS.length; k += 2) {
        const x = clamp(b.tx + CANDS[k] * (b.bw * 0.55 + 6), 10, W - 10 - b.bw), y = clamp(b.ty + CANDS[k + 1] * (b.bh + 10), 74, H - 12 - b.bh);
        const d = Math.abs(x - b.tx) + Math.abs(y - b.ty) * 1.4;
        if (d >= bestD) continue;
        let ok = true;
        for (let j = 0; j < np; j++) { const p = PLACED[j]; if (x < p.x + p.w + 8 && x + b.bw + 8 > p.x && y < p.y + p.h + 8 && y + b.bh + 8 > p.y) { ok = false; break; } }
        if (ok) { bestD = d; bx = x; by = y; }
      }
      // too crowded: this one collapses to a compact "speaking" badge until space frees up
      b.mini = bestD > 340 || np >= MAX_FULL;
      if (b.mini) { b.fresh = true; continue; }
      b.tx = bx; b.ty = by;
      const p = PLACED[np++]; p.x = bx; p.y = by; p.w = b.bw; p.h = b.bh;
    }
  }
  const MAX_FULL = 8;
  const PLACED = []; for (let i = 0; i < 40; i++) PLACED.push({ x: 0, y: 0, w: 0, h: 0 });
  const CANDS = [];
  for (const dy of [0, -1, 1, -2, 2, -3]) for (const dx of [0, -1, 1, -2, 2, -3, 3]) CANDS.push(dx, dy);
  const B_SORT = arr => arr.sort((p, q) => p.start - q.start);

  function drawBubbles(g, nowMs, dt) {
    // pass 1: settle positions + leader lines (under every bubble)
    for (const c of activeBubbles) {
      if (c.mini) { drawMini(g, c, nowMs); continue; }
      if (c.fresh) { c.bx = c.tx; c.by = c.ty; c.fresh = false; }
      else { const k = Math.min(1, dt * 7); c.bx += (c.tx - c.bx) * k; c.by += (c.ty - c.by) * k; }
      const x = c.bx, y = c.by, w = c.bw, h = c.bh;
      c.near = c.ax > x + 10 && c.ax < x + w - 10 && c.ay > y + h - 4 && c.ay < y + h + 46;
      if (c.near) continue;
      const inf = info.get(c.speaker); if (!inf) continue;
      const age = (nowMs - c.pop) / 1000;
      const k = clamp(age / 0.3, 0, 1);
      // attach to the closest point on the bubble edge
      const ex = clamp(c.ax, x + 14, x + w - 14), ey = c.ay < y ? y : y + h;
      g.globalAlpha = k * 0.9;
      g.strokeStyle = inf.color; g.lineWidth = 2.2; g.setLineDash(DASH); g.lineDashOffset = -nowMs / 40;
      g.beginPath(); g.moveTo(ex, ey); g.quadraticCurveTo(ex, (ey + c.ay) / 2, lerp(ex, c.ax, k), lerp(ey, c.ay, k)); g.stroke();
      g.setLineDash(NODASH);
      g.fillStyle = inf.color; g.beginPath(); g.arc(c.ax, c.ay, 3.4 * k, 0, TAU); g.fill();
      g.fillStyle = '#fffaf0'; g.beginPath(); g.arc(c.ax, c.ay, 1.4 * k, 0, TAU); g.fill();
    }
    g.globalAlpha = 1;
    // pass 2: bubble bodies + typewriter text
    for (const c of activeBubbles) {
      if (c.mini) continue;
      const x = c.bx, y = c.by, w = c.bw, h = c.bh;
      const age = (nowMs - c.pop) / 1000, left = (c.lineMs - c.lineEl) / 1000;
      const isLast = c.li === c.lines.length - 1;
      const sc = easeOutBack(clamp(age / 0.28, 0, 1));
      const out = (!isLast && left < 0.18) ? clamp(left / 0.18, 0, 1) : 1;
      const inf = info.get(c.speaker) || { color: '#8899aa', codename: 'Agent' };
      const tailX = c.near ? c.ax : clamp(c.ax, x + 18, x + w - 18);
      const pivotY = c.ay < y ? y : y + h;
      g.save();
      g.globalAlpha = out;
      g.translate(tailX, pivotY); g.scale(sc, sc); g.translate(-tailX, -pivotY);
      g.fillStyle = 'rgba(5,10,30,0.28)'; rr(g, x + 3, y + 5, w, h, 13); g.fill();
      g.fillStyle = '#fffaf0'; g.strokeStyle = inf.color; g.lineWidth = 2.5;
      if (c.near) {
        g.beginPath(); g.moveTo(tailX - 8, y + h - 2); g.lineTo(c.ax, c.ay - 2); g.lineTo(tailX + 8, y + h - 2); g.closePath(); g.fill(); g.stroke();
      }
      rr(g, x, y, w, h, 13); g.fill(); g.stroke();
      if (c.near) { g.fillStyle = '#fffaf0'; g.fillRect(tailX - 6.5, y + h - 4, 13, 5); }
      g.fillStyle = inf.color; g.font = `900 11px ${FONT}`; spacing(g, 1.4); g.textBaseline = 'top'; g.textAlign = 'left';
      g.fillText(inf.codename.toUpperCase(), x + 12, y + 9);
      spacing(g, 0);
      g.fillStyle = '#14213d'; g.font = BFONT;
      let chars = Math.floor(c.lineEl / 1000 * 42);
      const L = c.wrap.lines;
      for (let i = 0; i < L.length && chars > 0; i++) {
        const s = chars >= L[i].length ? L[i] : L[i].slice(0, chars);
        g.fillText(s, x + 12, y + 25 + i * BLINE);
        chars -= L[i].length + 1;
      }
      g.restore();
    }
  }
  const DASH = [5, 5], NODASH = [];
  function drawMini(g, c, nowMs) {
    const inf = info.get(c.speaker); if (!inf) return;
    const k = easeOutBack(clamp((nowMs - c.pop) / 280, 0, 1));
    const x = c.ax, y = c.ay - 4;
    g.save(); g.translate(x, y); g.scale(k, k);
    g.fillStyle = 'rgba(5,10,30,0.25)'; rr(g, -17, -25, 36, 24, 10); g.fill();
    g.fillStyle = '#fffaf0'; g.strokeStyle = inf.color; g.lineWidth = 2;
    g.beginPath(); g.moveTo(-5, -4); g.lineTo(0, 3); g.lineTo(5, -4); g.closePath(); g.fill(); g.stroke();
    rr(g, -18, -27, 36, 24, 10); g.fill(); g.stroke();
    g.fillRect(-4, -5, 8, 3);
    g.fillStyle = inf.color;
    const w = 0.5 + 0.5 * Math.sin(nowMs / 120);
    g.fillRect(-11, -21, 22, 3); g.fillRect(-11, -16, 14 + w * 8, 3); g.fillRect(-11, -11, 10, 3);
    g.restore();
  }

  function drawThinking(g, nowMs, t) {
    for (const [id, since] of thinking) {
      if (nowMs - since > 60000) { thinking.delete(id); continue; }
      const a = agents.get(id); if (!a) continue;
      drawThinkBubble(g, a.x + a.facing * 14, a.y - 126, t + id.length, clamp((nowMs - since) / 300, 0, 1));
    }
    for (const a of agents.values()) {
      if (a.code === 2 && !thinking.has(a.id)) drawThinkBubble(g, a.x + a.facing * 14, a.y - 126, t + a.id.length, 1);
    }
  }
  function drawThinkBubble(g, x, y, t, k) {
    const s = easeOutBack(k);
    g.save(); g.translate(x, y); g.scale(s, s);
    g.fillStyle = 'rgba(5,10,30,0.25)'; rr(g, -21, -13, 44, 26, 13); g.fill();
    g.fillStyle = '#fffaf0';
    g.beginPath(); g.arc(-6, 18, 3.4, 0, TAU); g.arc(-10, 25, 2, 0, TAU); g.fill();
    rr(g, -22, -15, 44, 26, 13); g.fill();
    g.fillStyle = '#14213d';
    for (let i = 0; i < 3; i++) { const b = Math.max(0, Math.sin(t * 7 - i * 0.8)) * 3.5; g.beginPath(); g.arc(-10 + i * 10, -2 - b, 3, 0, TAU); g.fill(); }
    g.restore();
  }

  // ---------------------------------------------------------------- friendship threads
  let friendships = [];
  function drawThreads(g, t) {
    if (!friendships.length) return;
    g.globalCompositeOperation = 'lighter'; g.lineCap = 'round';
    for (let i = 0; i < friendships.length; i++) {
      const [ia, ib, score] = friendships[i];
      const A = agents.get(ia), B = agents.get(ib);
      if (!A || !B) continue;
      const vis = Math.min(A.vis, B.vis); if (vis <= 0.05) continue;
      const x0 = A.x, y0 = A.y - 26, x1 = B.x, y1 = B.y - 26;
      const d = Math.hypot(x1 - x0, y1 - y0); if (d < 30) continue;
      const mx = (x0 + x1) / 2, my = (y0 + y1) / 2 + 18 + d * 0.06 + Math.sin(t * 1.3 + i) * 5;
      const s = clamp((score - 7) / 25, 0, 1);
      g.globalAlpha = vis * (0.10 + s * 0.22) * (0.8 + 0.2 * Math.sin(t * 2 + i));
      g.strokeStyle = '#ff9ec8'; g.lineWidth = 1.4 + s * 1.4;
      g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(mx, my, x1, y1); g.stroke();
      // travelling bead of light
      const u = (t * 0.22 + i * 0.37) % 1, iu = 1 - u;
      const bx = iu * iu * x0 + 2 * iu * u * mx + u * u * x1, by = iu * iu * y0 + 2 * iu * u * my + u * u * y1;
      g.globalAlpha = vis * (0.4 + s * 0.5) * Math.sin(u * Math.PI);
      g.drawImage(GPINK, bx - 7, by - 7, 14, 14);
    }
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  }

  // ---------------------------------------------------------------- lobby arrivals
  const lobbyElves = new Map();
  let lobbyOrder = 0, lastArrival = 0;
  function lobbySlot(i, id) {
    const row = Math.floor(i / 12) % 4, col = i % 12, layer = Math.floor(i / 48);
    const h = hashStr(id);
    return { x: 100 + col * 124 + (row % 2) * 62 + ((h % 25) - 12) + layer * 31, y: 692 + row * 60 + ((h >> 5) % 13) - 6 + layer * 9 };
  }
  function syncLobbyElves(list, nowMs) {
    for (const a of list) {
      if (lobbyElves.has(a.agentId)) continue;
      const start = Math.max(nowMs + 150, lastArrival + 260);
      lastArrival = start;
      const slot = lobbySlot(lobbyOrder++, a.agentId);
      lobbyElves.set(a.agentId, { id: a.agentId, x: slot.x, y: slot.y, start, landed: false, drift: (hashStr(a.agentId) % 2) ? 1 : -1, facing: slot.x > 800 ? -1 : 1 });
    }
    // drop elves that left
    const ids = new Set(list.map(a => a.agentId));
    for (const id of lobbyElves.keys()) if (!ids.has(id)) lobbyElves.delete(id);
  }
  const DROP = 2.6;
  function drawLobbyElves(g, nowMs, t, alpha) {
    if (alpha <= 0) return;
    const arr = drawList; arr.length = 0;
    for (const e of lobbyElves.values()) if (nowMs >= e.start) arr.push(e);
    arr.sort((p, q) => p.y - q.y);
    let landed = 0;
    for (const e of arr) {
      const k = (nowMs - e.start) / 1000 / DROP;
      const inf = info.get(e.id); if (!inf) continue;
      EOPT.color = inf.color; EOPT.seed = e.id; EOPT.t = t + (e.id.charCodeAt(1) % 9) * 0.31; EOPT.unmask = undefined; EOPT.mix = 1; EOPT.lift = 0;
      EOPT.facing = e.facing; EOPT.station = 0;
      g.globalAlpha = alpha;
      if (k < 1) {
        const kk = 1 - Math.pow(1 - k, 1.7);
        const y = lerp(-40, e.y, kk), sw = Math.sin(k * TAU * 1.3) * (1 - k);
        const x = e.x + sw * 34 * e.drift;
        const rot = Math.cos(k * TAU * 1.3) * 0.28 * (1 - k) * e.drift;
        // shadow on ground growing
        g.fillStyle = `rgba(12,20,52,${0.25 * kk})`; g.beginPath(); g.ellipse(e.x, e.y, 13 * kk, 3.5 * kk, 0, 0, TAU); g.fill();
        g.save(); g.translate(x, y - 125); g.rotate(rot); g.translate(0, 125);
        g.save(); g.scale(1.3, 1.3); drawChute(g, 0, 0, 1, t); g.restore();
        EOPT.state = 'idle'; EOPT.scale = 1.3; EOPT.shadow = false;
        ElfArt.draw(g, 0, 0, EOPT);
        g.restore();
        EOPT.shadow = true;
      } else {
        if (!e.landed) { e.landed = true; snowPuff(e.x, e.y, 10); }
        landed++;
        const since = (nowMs - e.start) / 1000 - DROP;
        // collapsing canopy
        if (since < 0.9) {
          const c = since / 0.9;
          g.save(); g.globalAlpha = alpha * (1 - c);
          g.translate(e.x + c * 40 * e.drift, e.y - 125 + c * 105); g.rotate(c * 1.2 * e.drift); g.scale(1.3 * (1 - c * 0.3), 1.3 * (1 - c * 0.7));
          drawChute(g, 0, 96, 0, t); g.restore(); g.globalAlpha = alpha;
        }
        const sq = since < 0.35 ? Math.sin(since / 0.35 * Math.PI) : 0;
        EOPT.state = (since > 0.4 && since < 2.2) ? 'wave' : 'idle'; EOPT.scale = 1.3; EOPT.shadow = true;
        g.save(); g.translate(e.x, e.y); g.scale(1 + sq * 0.18, 1 - sq * 0.22);
        ElfArt.draw(g, 0, 0, EOPT); g.restore();
        const tg = tagSprite(e.id);
        const ta = clamp((since - 0.3) / 0.4, 0, 1) * clamp((5 - since) / 0.8, 0, 1);
        if (tg && ta > 0) { g.globalAlpha = alpha * ta; g.drawImage(tg.c, e.x + tg.x, e.y - 104 - (1 - ta) * 8 + tg.y, tg.w, tg.h); }
      }
    }
    g.globalAlpha = 1;
    return landed;
  }
  function drawChute(g, x, y, strings, t) {
    const cy = y - 96, r = 30;
    if (strings) {
      g.strokeStyle = 'rgba(240,240,255,0.7)'; g.lineWidth = 0.8;
      g.beginPath(); g.moveTo(x - r + 2, cy); g.lineTo(x - 6, y - 30); g.moveTo(x - r * 0.35, cy + 2); g.lineTo(x - 4, y - 30);
      g.moveTo(x + r * 0.35, cy + 2); g.lineTo(x + 4, y - 30); g.moveTo(x + r - 2, cy); g.lineTo(x + 6, y - 30); g.stroke();
    }
    const segs = 6;
    for (let i = 0; i < segs; i++) {
      const a0 = Math.PI + (i / segs) * Math.PI, a1 = Math.PI + ((i + 1) / segs) * Math.PI;
      g.fillStyle = i % 2 ? '#fbf7ee' : '#d62839';
      g.beginPath(); g.moveTo(x, cy); g.arc(x, cy, r, a0, a1); g.closePath(); g.fill();
    }
    g.fillStyle = 'rgba(0,0,0,0.12)'; g.beginPath(); g.moveTo(x, cy); g.arc(x, cy, r, Math.PI * 1.5, TAU); g.closePath(); g.fill();
    g.fillStyle = '#fbf7ee';
    for (let i = 0; i < segs; i++) { const a = Math.PI + ((i + 0.5) / segs) * Math.PI; g.beginPath(); g.arc(x + Math.cos(a) * r * 0.98, cy + 1, 4.4, 0, Math.PI); g.fill(); }
  }

  // ---------------------------------------------------------------- reveal
  const rv = { index: -2, card: null, start: 0, prev: null, prevStart: 0, token: 0 };
  function startCard(rev, nowMs) {
    if (rv.card) { rv.prev = rv.card; rv.prevStart = nowMs; }
    rv.card = rev.card; rv.index = rev.index; rv.start = nowMs;
    const tok = ++rv.token;
    const R_ = $('reveal');
    $('rvCount').textContent = rev.index >= 0 ? `${rev.index + 1} / ${rev.total}` : `${rev.total} agents`;
    R_.classList.toggle('intro', rev.index < 0);
    const nm = $('rvName'), code = $('rvCode'), stat = $('rvStat');
    nm.className = ''; code.className = ''; stat.className = '';
    if (!rev.card) return;
    const c = rev.card;
    code.innerHTML = `Agent <b style="color:${esc(c.color)}">${esc(c.codename)}</b><span class="q">Who is behind the disguise?</span>`;
    nm.textContent = c.realName; fitText(nm, 132, 60, innerWidthOf(nm) * 0.94);
    let st;
    if (!c.metBy) st = 'Nobody even met this agent… a true ghost 👻';
    else if (!c.identifiedBy) st = `Perfect disguise! <b>0</b> of <b>${c.metBy}</b> agent${c.metBy === 1 ? '' : 's'} who met them figured it out 🥷`;
    else st = `Identified by <b>${c.identifiedBy}</b> of <b>${c.metBy}</b> agent${c.metBy === 1 ? '' : 's'} who met them`;
    stat.innerHTML = st;
    requestAnimationFrame(() => { if (tok === rv.token) code.className = 'in'; });
    setTimeout(() => { if (tok === rv.token) code.className = 'in drum'; }, 1200);
    setTimeout(() => { if (tok === rv.token) { code.className = 'in was'; nm.className = 'in'; } }, 2400);
    setTimeout(() => { if (tok === rv.token) stat.className = 'in'; }, 3000);
  }
  const STAGE = { x: 800, y: 712 };
  function drawReveal(g, nowMs, t, A) {
    if (A <= 0.01) return;
    // spotlight cone
    g.globalCompositeOperation = 'lighter';
    const sway = Math.sin(t * 0.7) * 6;
    g.globalAlpha = 0.5 * A; g.drawImage(CONE, STAGE.x - 230 + sway, -10, 460, STAGE.y + 40);
    g.globalAlpha = 0.65 * A; g.drawImage(GWARM, STAGE.x - 230, STAGE.y - 60, 460, 120);
    // sweeping coloured beams
    const sweep = rv.card ? 1 : 1.6;
    for (let i = 0; i < 2; i++) {
      const ang = Math.sin(t * 0.9 * sweep + i * 2.4) * 0.5 + (i ? 0.25 : -0.25);
      g.save(); g.translate(i ? 1500 : 100, H + 30); g.rotate(ang + (i ? -0.6 : 0.6));
      g.globalAlpha = 0.22 * A; g.drawImage(CONE, -150, -1000, 300, 1000);
      g.restore();
    }
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = A;
    // stage
    g.fillStyle = '#5a1020'; g.beginPath(); g.ellipse(STAGE.x, STAGE.y + 8, 190, 36, 0, 0, TAU); g.fill();
    g.fillStyle = '#c9963a'; g.beginPath(); g.ellipse(STAGE.x, STAGE.y, 190, 34, 0, 0, TAU); g.fill();
    const sg = g.createRadialGradient(STAGE.x, STAGE.y - 6, 20, STAGE.x, STAGE.y, 190);
    sg.addColorStop(0, '#d23a4f'); sg.addColorStop(1, '#7a1426');
    g.fillStyle = sg; g.beginPath(); g.ellipse(STAGE.x, STAGE.y - 2, 182, 30, 0, 0, TAU); g.fill();
    g.globalAlpha = 1;
    if (A < 0.5) return;
    // exiting previous agent
    if (rv.prev) {
      const e = (nowMs - rv.prevStart) / 1000;
      if (e < 1.8) {
        const k = e / 1.8;
        setE(rv.prev, t, 'walk', 1, 3.1 - k * 0.8);
        EOPT.phase = e * 11; EOPT.speed = 1;
        g.globalAlpha = A * (1 - clamp((k - 0.6) / 0.4, 0, 1));
        ElfArt.draw(g, STAGE.x + easeInOutCubic(k) * 640, STAGE.y - 4, EOPT);
        g.globalAlpha = 1;
      } else rv.prev = null;
    }
    if (!rv.card) return;
    const e = (nowMs - rv.start) / 1000;
    let x = STAGE.x, state = 'idle', unmask = 0, facing = 1;
    if (e < 1.2) { x = lerp(STAGE.x - 520, STAGE.x, easeOutCubic(e / 1.2)); state = 'walk'; }
    else if (e < 2.4) {
      const k = (e - 1.2) / 1.2;
      x = STAGE.x + Math.sin(e * 70) * 2.5 * k;
      shakeX = Math.sin(e * 83) * 2.2 * k; shakeY = Math.cos(e * 71) * 1.6 * k;
      if (Math.random() < 0.12) { const p = spawn(7, 1, STAGE.x + rand(-90, 90), STAGE.y - rand(120, 210), 0, -30, 1, rand(26, 40)); if (p) p.drag = 0; }
    } else {
      unmask = clamp((e - 2.4) / 0.9, 0, 1);
      if (!rv.popped) { rv.popped = true; confettiBurst(STAGE.x, STAGE.y - 190, 180); flashA = 0.55; for (let i = 0; i < 16; i++) { const a = rand(0, TAU), v = rand(80, 240); const p = spawn(2, 1, STAGE.x, STAGE.y - 190, Math.cos(a) * v, Math.sin(a) * v, rand(0.6, 1.2), rand(10, 18), 0); if (p) p.drag = 2; } }
      state = e > 3.0 && e < 4.6 ? 'cheer' : 'idle';
    }
    if (e < 2.4) rv.popped = false;
    setE(rv.card, t, state, facing, 3.1);
    EOPT.unmask = unmask; EOPT.phase = e * 11; EOPT.speed = 1;
    ElfArt.draw(g, x, STAGE.y - 4, EOPT);
    EOPT.unmask = undefined;
  }
  function setE(card, t, state, facing, scale) {
    EOPT.color = card.color; EOPT.seed = card.agentId; EOPT.t = t; EOPT.state = state; EOPT.facing = facing; EOPT.scale = scale;
    EOPT.mix = 1; EOPT.unmask = undefined; EOPT.shadow = true; EOPT.lift = 0; EOPT.station = 0;
  }

  // ---------------------------------------------------------------- results
  const rs = { start: 0, key: '', podium: [] };
  let fwAcc = 0;
  const POD = [{ x: 425, h: 200, col: ['#ffe08a', '#d4a017', '#8a6510'] }, { x: 215, h: 145, col: ['#eef2f8', '#aab4c4', '#6b7486'] }, { x: 635, h: 105, col: ['#f1b98a', '#c0763a', '#7a4520'] }];
  const POD_BASE = 640, POD_W = 178;
  function drawResults(g, nowMs, t, A) {
    if (A <= 0.01) return;
    const e = (nowMs - rs.start) / 1000;
    // fireworks
    fwAcc += 1 / 60;
    if (e > 0.8 && fwAcc > 0.55) {
      fwAcc = rand(-0.35, 0);
      const tx = Math.random() < 0.7 ? rand(60, 820) : rand(860, 1560), ty = rand(110, 330), gg = 300;
      const vy = -Math.sqrt(2 * gg * (H + 10 - ty));
      const p = spawn(6, 1, tx + rand(-60, 60), H + 10, 0, vy, -vy / gg, 14, 1); if (p) { p.g = gg; p.drag = 0; p.vx = (tx - p.x) / p.max; }
    }
    g.globalAlpha = A;
    // podium spotlight
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = 0.35 * A; g.drawImage(CONE, POD[0].x - 330, 40, 660, POD_BASE - 20);
    g.globalAlpha = 0.5 * A; g.drawImage(GWARM, POD[0].x - 320, POD_BASE - 50, 640, 100);
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = A;
    const order = [2, 1, 0];
    for (const i of order) {
      const P = POD[i], r = rs.podium[i];
      const delay = [1.0, 0.6, 0.2][i];
      const k = clamp((e - delay) / 0.8, 0, 1);
      if (k <= 0) continue;
      const h = P.h * easeOutBack(k);
      const x0 = P.x - POD_W / 2, y0 = POD_BASE - h;
      g.fillStyle = 'rgba(5,10,30,0.35)'; g.beginPath(); g.ellipse(P.x, POD_BASE + 4, POD_W * 0.6, 10, 0, 0, TAU); g.fill();
      const gr = g.createLinearGradient(x0, 0, x0 + POD_W, 0);
      gr.addColorStop(0, P.col[1]); gr.addColorStop(0.35, P.col[0]); gr.addColorStop(1, P.col[2]);
      g.fillStyle = gr; g.fillRect(x0, y0, POD_W, h);
      g.fillStyle = P.col[0]; g.fillRect(x0 - 6, y0 - 8, POD_W + 12, 10);
      g.fillStyle = '#f4f8ff'; rr(g, x0 - 8, y0 - 13, POD_W + 16, 8, 4); g.fill();
      g.save(); g.beginPath(); g.rect(x0, y0, POD_W, h); g.clip();
      g.font = `900 ${Math.min(90, h * 0.6)}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillText(String(i + 1), P.x + 3, y0 + Math.min(h / 2, 60) + 3);
      g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillText(String(i + 1), P.x, y0 + Math.min(h / 2, 60));
      g.restore();
      if (!r) continue;
      const ke = clamp((e - delay - 0.8) / 0.7, 0, 1);
      if (ke <= 0) continue;
      const ey = y0 - 13 - (1 - easeOutBounce(ke)) * 420;
      if (ke >= 1 && !r.landed) { r.landed = true; snowPuff(P.x, y0 - 12, 12, 1); if (i === 0) confettiBurst(P.x, y0 - 160, 90); }
      setE(r, t + i * 0.6, ke < 1 ? 'idle' : (i === 0 || Math.sin(t * 0.8 + i * 2) > 0) ? 'cheer' : 'wave', i === 1 ? 1 : i === 2 ? -1 : 1, 2.1);
      ElfArt.draw(g, P.x, ey, EOPT);
    }
    g.globalAlpha = 1;
  }

  // ---------------------------------------------------------------- string lights + glows
  const BULB_COLS = [GRED, GGOLD, GGREEN, GBLUE];
  const BULB_FILL = ['#ff6b7a', '#ffe08a', '#7dffb0', '#8fdcff'];
  function drawLights(g, t) {
    g.strokeStyle = 'rgba(20,24,40,0.75)'; g.lineWidth = 1.2;
    for (const [x0, y0, x1, y1] of wires) {
      g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo((x0 + x1) / 2, (y0 + y1) / 2 + 52, x1, y1); g.stroke();
    }
    const chase = Math.floor(t * 3);
    for (let i = 0; i < bulbs.length; i++) {
      const b = bulbs[i];
      const on = 0.55 + 0.45 * Math.sin(t * 3.2 + b.p) * ((i + chase) % 5 === 0 ? 1 : 0.4);
      g.fillStyle = BULB_FILL[b.c]; g.globalAlpha = 0.6 + on * 0.4;
      g.beginPath(); g.arc(b.x, b.y, 2.1, 0, TAU); g.fill();
    }
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < bulbs.length; i++) {
      const b = bulbs[i];
      const on = 0.55 + 0.45 * Math.sin(t * 3.2 + b.p) * ((i + chase) % 5 === 0 ? 1 : 0.4);
      g.globalAlpha = on * 0.75; g.drawImage(BULB_COLS[b.c], b.x - 10, b.y - 10, 20, 20);
    }
    for (const w of windows) {
      g.globalAlpha = 0.28 + 0.07 * Math.sin(t * 2.1 + w.p) + 0.04 * Math.sin(t * 7.3 + w.p * 2);
      g.drawImage(GWARM, w.x - w.r, w.y - w.r, w.r * 2, w.r * 2);
    }
    for (const l of lampGlows) {
      g.globalAlpha = 0.55 + 0.06 * Math.sin(t * 3 + l.p);
      g.drawImage(GWARM, l.x - 46, l.y - 46, 92, 92);
    }
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  }

  function updateEmitters(dt) {
    for (const e of emitters) {
      e.acc += dt * e.rate;
      while (e.acc > 1) {
        e.acc -= 1;
        const p = spawn(0, 0, e.x + rand(-2, 2), e.y, rand(-3, 3), -rand(14, 24) * (e.steam ? 1.3 : 1), rand(3.5, 5.5), 5 * e.s, e.steam ? 1 : 0);
        if (p) p.drag = 0.15;
      }
    }
  }

  // ---------------------------------------------------------------- aurora + stars
  function drawAurora(g, t) {
    actx.clearRect(0, 0, 400, 110);
    actx.globalCompositeOperation = 'lighter';
    for (let r = 0; r < 3; r++) {
      const sp = CURTAINS[r];
      for (let i = 0; i < 400; i += 2) {
        const base = 70 + Math.sin(i * 0.016 + t * 0.22 + r * 2.1) * 16 + Math.sin(i * 0.05 - t * 0.37 + r) * 6 - r * 8;
        const h = 26 + 18 * Math.sin(i * 0.03 + t * 0.5 + r * 1.3) + 8 * Math.sin(i * 0.11 - t * 0.9);
        const a = 0.5 + 0.5 * Math.sin(i * 0.021 - t * 0.6 + r * 3);
        actx.globalAlpha = (0.05 + a * a * 0.32) * (r === 1 ? 0.7 : 1);
        actx.drawImage(sp, i, base - h, 2.6, h + 6);
      }
    }
    actx.globalAlpha = 1;
    g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.95;
    g.drawImage(aur, 0, 20, W, 300);
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  }
  function drawStars(g, t) {
    g.fillStyle = '#fff';
    for (const s of STARS) {
      g.globalAlpha = s.a * (0.55 + 0.45 * Math.sin(t * s.v + s.p));
      g.fillRect(s.x, s.y, s.s, s.s);
    }
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 12; i++) {
      const s = STARS[i * 13];
      const k = 0.5 + 0.5 * Math.sin(t * 0.8 + s.p);
      g.globalAlpha = k * 0.7; g.drawImage(GW, s.x - 7, s.y - 7, 14, 14);
      g.globalAlpha = k * 0.5; g.fillRect(s.x - 6, s.y + 0.4, 12 + s.s, 0.6); g.fillRect(s.x + 0.4, s.y - 6, 0.6, 12 + s.s);
    }
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    // occasional shooting star
    const cyc = t % 11;
    if (cyc < 0.9) {
      const k = cyc / 0.9, sx = 200 + ((Math.floor(t / 11) * 397) % 900), sy = 80 + ((Math.floor(t / 11) * 131) % 70);
      const x = sx + k * 260, y = sy + k * 90;
      const gr = g.createLinearGradient(x - 90, y - 31, x, y);
      gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(1, `rgba(255,255,255,${0.9 * Math.sin(k * Math.PI)})`);
      g.strokeStyle = gr; g.lineWidth = 1.6; g.beginPath(); g.moveTo(x - 90, y - 31); g.lineTo(x, y); g.stroke();
    }
  }

  // ---------------------------------------------------------------- main loop
  let shakeX = 0, shakeY = 0, flashA = 0;
  const drawList = [];
  const A = { lobby: 0, village: 0, reveal: 0, results: 0, dim: 0 };
  let phase = 'connecting';
  function setWorld(g) { g.setTransform(PS, 0, 0, PS, (OX + shakeX * S) * dpr, (OY + shakeY * S) * dpr); }

  let lastT = performance.now(), fpsAcc = 0, fpsN = 0, fpsShow = 0;
  function frame(nowMs) {
    try { renderFrame(nowMs); } catch (err) { console.error(err); if (ctx.reset) ctx.reset(); }
    requestAnimationFrame(frame);
  }
  function renderFrame(nowMs) {
    const dt = Math.min(0.05, (nowMs - lastT) / 1000); lastT = nowMs;
    const t = nowMs / 1000;
    if (DEBUG) { fpsAcc += dt; fpsN++; if (fpsAcc > 0.5) { fpsShow = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; $('fps').textContent = fpsShow.toFixed(0) + ' fps · ' + agents.size + ' elves'; } }
    const ap = (k, on, sp = 2) => { A[k] = clamp(A[k] + (on ? dt * sp : -dt * sp), 0, 1); };
    ap('lobby', phase === 'lobby' || phase === 'connecting' || phase === 'closed', 1.5);
    ap('village', ['village', 'interrogation', 'finalcall'].includes(phase));
    ap('reveal', phase === 'reveal', 1.2);
    ap('results', phase === 'results', 1.2);
    A.dim = Math.max(A.reveal * 0.74, A.results * 0.62);
    shakeX *= 0.8; shakeY *= 0.8;

    updateSnow(dt, t);
    updateEmitters(dt);
    updateAgents(dt, nowMs, t);
    updateConvos(nowMs);
    updateParticles(dt);

    const g = ctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#03060f'; g.fillRect(0, 0, cv.width, cv.height);
    setWorld(g);
    g.save(); g.beginPath(); g.rect(0, 0, W, H); g.clip();
    blit(g, skyLayer);
    drawStars(g, t);
    drawAurora(g, t);
    blit(g, sceneLayer);
    drawFootprints(g, t);
    if (A.lobby < 1) drawThreads(g, t);

    // depth-sorted pass: static sprites, dynamic station parts, elves
    const L = drawList; L.length = 0;
    for (const s of statics) L.push(s);
    const showVillage = A.lobby < 0.999;
    if (showVillage) for (const a of agents.values()) L.push(a);
    const sm = stationById('snowman'), rd = stationById('reindeer');
    if (sm) { DYN_SNOWMAN.y = sm.y + 24; L.push(DYN_SNOWMAN); }
    if (rd) { DYN_DEER1.y = rd.y + 26; DYN_DEER2.y = rd.y + 30; L.push(DYN_DEER1, DYN_DEER2); }
    L.sort(depthCmp);
    const villageAlpha = 1 - A.lobby;
    for (let i = 0; i < L.length; i++) {
      const d = L[i];
      if (d.sp) {
        blit(g, d.sp);
        if (d.key === 'conveyor') drawConveyorDyn(g, stationById('gifts'), t);
        else if (d.key === 'oven') drawOvenDyn(g, stationById('cookies'), t);
        else if (d.key === 'tree') drawTreeDyn(g, stationById('tree'), t);
      } else if (d === DYN_SNOWMAN) drawSnowmanDyn(g, sm, t);
      else if (d === DYN_DEER1) drawReindeer(g, rd.x - 40, d.y, 1, t, true, 0);
      else if (d === DYN_DEER2) drawReindeer(g, rd.x + 42, d.y, -1, t, false, 2.3);
      else if (villageAlpha > 0) { const v = d.vis; d.vis *= villageAlpha; drawAgent(g, d, t); d.vis = v; }
    }
    drawLights(g, t);
    drawParticles(g, 0);
    let landed = 0;
    if (A.lobby > 0) landed = drawLobbyElves(g, nowMs, t, A.lobby);
    if (showVillage && A.dim < 0.5) {
      // tags, then letters on top of them (so the envelope is never hidden), then speech bubbles
      drawTags(g, dt, villageAlpha * (1 - A.dim * 2));
      drawLetters(g, nowMs, t);
      drawThinking(g, nowMs, t);
      drawBubbles(g, nowMs, dt);
    }
    if (A.dim > 0) { g.fillStyle = `rgba(3,6,20,${A.dim})`; g.fillRect(0, 0, W, H); }
    drawReveal(g, nowMs, t, A.reveal);
    drawResults(g, nowMs, t, A.results);
    drawParticles(g, 1);
    drawSnow(g);
    if (flashA > 0) { g.fillStyle = `rgba(255,250,235,${flashA})`; g.fillRect(0, 0, W, H); flashA = Math.max(0, flashA - dt * 1.6); }
    g.drawImage(VIG, 0, 0, W, H);
    g.restore();

    hudFrame(nowMs, landed);
  }
  // ---------------------------------------------------------------- 💌 letters
  const letters = [];
  const LETTER_MS = 3600;
  function drawEnvelope(g, x, y, s, rot, open, alpha) {
    g.save(); g.translate(x, y); g.rotate(rot); g.scale(s, s); g.globalAlpha = alpha;
    const w = 24, h = 16;
    g.fillStyle = 'rgba(10,15,40,0.25)'; rr(g, -w / 2 + 2, -h / 2 + 3, w, h, 2.5); g.fill();           // shadow
    g.fillStyle = '#fffaf0'; rr(g, -w / 2, -h / 2, w, h, 2.5); g.fill();
    g.strokeStyle = '#d9c7a8'; g.lineWidth = 1; g.stroke();
    g.beginPath(); g.moveTo(-w / 2, h / 2); g.lineTo(0, 1); g.lineTo(w / 2, h / 2); g.stroke();       // bottom folds
    // flap: closed = pointing down, open = flipped up
    const fy = -h / 2 + (1 - open) * (h * 0.62) - open * (h * 0.55);
    g.fillStyle = open > 0.5 ? '#f3e6cf' : '#fff3e0';
    g.beginPath(); g.moveTo(-w / 2, -h / 2); g.lineTo(0, fy); g.lineTo(w / 2, -h / 2); g.closePath(); g.fill(); g.stroke();
    if (open < 0.5) {                                                                                     // heart wax seal
      g.fillStyle = '#e63946';
      g.beginPath(); g.moveTo(0, 3.2); g.bezierCurveTo(-5, -1, -2.5, -5, 0, -2.2); g.bezierCurveTo(2.5, -5, 5, -1, 0, 3.2); g.fill();
    } else {                                                                                              // the note peeking out
      g.fillStyle = '#ffffff'; rr(g, -w / 2 + 3, -h / 2 - 7 * open, w - 6, 10, 1.5); g.fill();
      g.fillStyle = '#e63946'; g.font = `700 6px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('THANK YOU', 0, -h / 2 - 7 * open + 5);
    }
    g.restore();
  }
  function drawLetters(g, nowMs, t) {
    for (let i = letters.length - 1; i >= 0; i--) {
      const L = letters[i], e = nowMs - L.t0;
      const A = agents.get(L.from), B = agents.get(L.to);
      if (e > LETTER_MS || !A || !B) { letters.splice(i, 1); continue; }
      const ax = A.x + (B.x > A.x ? 12 : -12), ay = A.y - 34, bx = B.x + (A.x > B.x ? 8 : -8), by = B.y - 34;
      const topY = B.y - 82;                           // where the letter opens: above the recipient's head
      let x, y, s = 1, rot = 0, open = 0, alpha = 1;
      if (e < 600) {                                   // 1. pops out of the sender's hands
        const k = e / 600; s = easeOutBack(k) * 1.1; x = ax; y = ay - k * 10 + Math.sin(t * 8) * 1.5;
        if (!L.spark) { L.spark = true; for (let n = 0; n < 6; n++) { const p = spawn(2, 0, ax, ay, rand(-40, 40), rand(-60, -10), rand(0.5, 0.9), rand(5, 8), 1); if (p) p.drag = 2.5; } }
      } else if (e < 1700) {                           // 2. floats over in a little arc
        const k = (e - 600) / 1100, q = k * k * (3 - 2 * k);
        x = lerp(ax, bx, q); y = lerp(ay - 10, by - 6, q) - Math.sin(q * Math.PI) * 38; rot = Math.sin(k * Math.PI * 2) * 0.25; s = 1.1;
        if (Math.random() < 0.35) { const p = spawn(2, 0, x, y, rand(-12, 12), rand(-8, 8), rand(0.3, 0.6), rand(3, 5), 1); if (p) p.drag = 2; }
      } else {                                         // 3. rises above the recipient's head and opens → hearts
        const k = Math.min(1, (e - 1700) / 500), q = k * k * (3 - 2 * k);
        x = lerp(bx, B.x, q); y = lerp(by - 6, topY, q) - Math.sin(t * 6) * 1.2; s = 1.1 + q * 0.35; open = Math.max(0, (k - 0.4) / 0.6);
        alpha = e > LETTER_MS - 600 ? Math.max(0, (LETTER_MS - e) / 600) : 1;
        if (!L.burst && k >= 1) { L.burst = true; heartBurst(B.x, topY - 10, 16); }
      }
      drawEnvelope(g, x, y, s * 1.5, rot, open, alpha);   // big enough to spot in a crowd of 50
    }
  }

  const DYN_SNOWMAN = { y: 0 }, DYN_DEER1 = { y: 0 }, DYN_DEER2 = { y: 0 };
  const depthCmp = (p, q) => (p.depth != null ? p.depth : p.y) - (q.depth != null ? q.depth : q.y);

  // ---------------------------------------------------------------- HUD / DOM
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let skew = 0, game = null, shownCount = -1, lastTimerTxt = '';
  const PHASE_TITLE = { closed: 'Standing By', lobby: 'Recruitment', village: 'Village Life', interrogation: 'Live Group Chat', finalcall: 'Final Call', reveal: 'The Unmasking', results: 'Santa’s Results' };
  const CLUE_TXT = { 1: 'Vague whispers…', 2: 'Things are getting specific…', 3: 'Dead giveaways — trust no one!' };

  function joinUrl(st) { return ((st && st.publicUrl) || location.origin).replace(/\/+$/, '') + '/'; }

  function hudFrame(nowMs, landed) {
    if (!game) return;
    // lobby counter counts up with landings
    if (phase === 'lobby') {
      const n = Math.min(landed, game.agents.length);
      if (n !== shownCount) {
        shownCount = n;
        $('lbCount').textContent = n;
        const el = $('lbCountWrap'); el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump');
        $('lbLabel').textContent = n === 1 ? 'elf joined' : 'elves joined';
      }
    }
    // countdown
    let ends = null;
    if (game.round && game.round.endsAt) ends = game.round.endsAt;
    else if (game.phaseEndsAt && ['finalcall', 'village'].includes(game.phase)) ends = game.phaseEndsAt;
    else if (game.resultsAt && ['village', 'interrogation'].includes(game.phase)) { ends = game.resultsAt; if ($('timerLbl').textContent !== 'RESULTS IN') $('timerLbl').textContent = 'RESULTS IN'; }
    const tm = $('timer');
    if (ends) {
      const left = Math.max(0, ends - (Date.now() + skew));
      const sec = Math.ceil(left / 1000);
      const txt = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
      if (txt !== lastTimerTxt) { lastTimerTxt = txt; $('timerVal').textContent = txt; tm.classList.toggle('urgent', sec <= 10); }
      tm.classList.remove('hidden');
    } else tm.classList.add('hidden');
  }

  function updateHud(st) {
    let title = PHASE_TITLE[st.phase] || st.phase;
    if (st.phase === 'interrogation' && st.round) title = `Live Group Chat · Round ${st.round.n}`;
    $('phaseName').textContent = title;
    $('clueLvl').textContent = st.clueLevel;
    $('clueDesc').textContent = CLUE_TXT[st.clueLevel] || '';
    for (let i = 1; i <= 3; i++) $('pip' + i).classList.toggle('on', i <= st.clueLevel);
    $('nAgents').textContent = st.agents.length;
    $('nConvos').textContent = st.conversations || 0;
    $('timerLbl').textContent = st.phase === 'finalcall' ? 'LOCK IN' : st.phase === 'village' ? (st.clueLevel < 3 ? 'NEXT CLUE' : 'FINAL CALL IN') : 'ROUND';
    document.body.dataset.phase = st.phase;
    const url = joinUrl(st), qr = '/qr.svg?u=' + encodeURIComponent(url);
    for (const id of ['qrBig', 'qrSmall']) if ($(id).dataset.src !== qr) { $(id).dataset.src = qr; $(id).src = qr; }
    const pretty = url.replace(/^https?:\/\//, '').replace(/\/$/, '');
    $('urlBig').textContent = pretty; $('urlSmall').textContent = pretty;
    $('lbSession').textContent = st.session ? st.session.name : '';
    const left = st.joined - st.ready;
    $('lbJoined').textContent = st.phase !== 'lobby' || !left ? '' : st.qOpen ? `📝 ${left} still answering on their phones…` : '';
  }

  // banners
  const bannerQ = []; let bannerBusy = false;
  function banner(kicker, title, sub, theme) {
    bannerQ.push({ kicker, title, sub, theme });
    if (!bannerBusy) nextBanner();
  }
  function nextBanner() {
    const b = bannerQ.shift();
    if (!b) { bannerBusy = false; return; }
    bannerBusy = true;
    const el = document.createElement('div');
    el.className = 'banner ' + (b.theme || '');
    el.innerHTML = `<div class="bn-band"><div class="bn-kicker">${b.kicker}</div><div class="bn-title">${b.title}</div>${b.sub ? `<div class="bn-sub">${b.sub}</div>` : ''}</div>`;
    $('banners').appendChild(el);
    setTimeout(() => el.classList.add('out'), 3300);
    setTimeout(() => { el.remove(); nextBanner(); }, 3900);
  }

  function onPhaseChange(prev, st) {
    if (!prev) return;
    const p = st.phase;
    if (p === 'village' && prev.phase === 'lobby') banner('🎄 MISSION START', 'The Village Awakens', 'Blend in. Listen closely. Trust no elf.', 'gold');
    // (no banners when chat rounds open or close: the game just flows on)
    else if (p === 'finalcall' && prev.phase !== 'finalcall') banner('⏰ FINAL CALL', 'Lock Your Guesses', 'Time is running out, agents!', 'red');
    // reveal & results have their own full-screen intros, so no banner there
    if ((p === 'reveal' || p === 'results') && p !== prev.phase) { bannerQ.length = 0; for (const el of $('banners').children) el.classList.add('out'); flashA = 0.35; }
    if (st.clueLevel > prev.clueLevel && ['village', 'interrogation', 'finalcall'].includes(p)) {
      flashA = 0.45;
      banner('🔍 INTEL UPGRADE', `Clue Level ${st.clueLevel}`, CLUE_TXT[st.clueLevel], 'ice');
    }
  }

  const AW_PER_PAGE = 4;
  function showAwardPage(first) {
    const aw = $('awards'); aw.innerHTML = '';
    const pages = Math.ceil(rs.awards.length / AW_PER_PAGE);
    rs.awards.slice(rs.page * AW_PER_PAGE, rs.page * AW_PER_PAGE + AW_PER_PAGE).forEach((a, i) => {
      const d = document.createElement('div');
      d.className = 'award'; d.style.animationDelay = (first ? 3.2 + i * 0.9 : i * 0.18) + 's';
      d.innerHTML = `<div class="aw-emoji">${esc(a.emoji)}</div><div class="aw-body"><div class="aw-title">${esc(a.title)}</div><div class="aw-who">${a.who.map(esc).join(' &amp; ')}</div><div class="aw-text">${esc(a.text)}</div></div>`;
      aw.appendChild(d);
    });
    let dots = $('awDots');
    if (!dots) { dots = document.createElement('div'); dots.id = 'awDots'; $('results').appendChild(dots); }
    dots.innerHTML = pages > 1 ? Array.from({ length: pages }, (_, i) => `<i class="${i === rs.page ? 'on' : ''}"></i>`).join('') : '';
  }

  function buildResults(st) {
    const res = st.results; if (!res) return;
    const key = JSON.stringify(res.leaderboard.map(r => [r.agentId, r.score])) + res.awards.length;
    if (key === rs.key) return;
    rs.key = key; rs.start = performance.now();
    rs.podium = res.leaderboard.slice(0, 3).map(r => ({ ...r, landed: false }));
    const board = $('board'); board.innerHTML = '';
    res.leaderboard.forEach((r, i) => {
      const li = document.createElement('li');
      li.style.animationDelay = (1.6 + i * 0.09) + 's';
      li.className = 'row' + (i < 3 ? ' top' + (i + 1) : '');
      li.innerHTML = `<span class="rk">${r.rank}</span><canvas width="88" height="88"></canvas>
        <span class="nm"><b>${esc(r.realName)}</b><i style="color:${esc(r.color)}">${esc(r.codename)}</i></span>
        <span class="stats"><span title="correct">✔ ${r.correct}</span><span title="wrong">✖ ${r.wrong}</span><span title="stealth">🥷 ${r.stealth}</span></span>
        <span class="sc">${r.score}<small>pts</small></span>`;
      board.appendChild(li);
      const c = li.querySelector('canvas'), g = c.getContext('2d');
      g.save(); g.beginPath(); g.arc(44, 44, 44, 0, TAU); g.clip();
      g.fillStyle = ElfArt.shade(r.color, -0.45); g.fillRect(0, 0, 88, 88);
      ElfArt.draw(g, 44, 50 + 43.5 * 1.9, { color: r.color, seed: r.agentId, scale: 1.9, t: 0.5, state: 'idle', shadow: false });
      g.restore();
    });
    // awards: the podium already celebrates the top 3, so the cards show the other awards,
    // 4 at a time (2 rows fit under the podium), flipping to the next set every few seconds
    rs.awards = res.awards.filter(a => !a.winner);
    rs.page = 0;
    clearInterval(rs.timer);
    showAwardPage(true);
    if (rs.awards.length > AW_PER_PAGE) rs.timer = setInterval(() => { rs.page = (rs.page + 1) % Math.ceil(rs.awards.length / AW_PER_PAGE); showAwardPage(false); }, 7000);
    const labels = $('podLabels'); labels.innerHTML = '';
    rs.podium.forEach((r, i) => {
      const P = POD[i];
      const d = document.createElement('div');
      d.className = 'podlabel p' + (i + 1);
      d.style.left = P.x + 'px'; d.style.top = (POD_BASE - P.h - 13 - 80 * 2.1 - 84) + 'px';
      d.style.animationDelay = ([1.0, 0.6, 0.2][i] + 1.6) + 's';
      d.innerHTML = `<b>${esc(r.realName)}</b><span>${r.score} pts</span>`;
      labels.appendChild(d);
      const b = d.querySelector('b'); let px = 26;                       // full name on up to two lines, never cut off
      b.style.fontSize = px + 'px'; while (px > 15 && (b.offsetHeight > px * 2.4 || b.scrollWidth > b.clientWidth)) b.style.fontSize = --px + 'px';
      d.style.top = (parseFloat(d.style.top) + 84 - Math.max(84, d.offsetHeight)) + 'px';   // grow upward, not over the elf
    });
    for (const b of board.querySelectorAll('.nm b')) fitText(b, 24, 14, b.clientWidth);
  }
  const innerWidthOf = e => e.parentElement.clientWidth;
  /** Shrink one line of text until it fits. */
  function fitText(e, max, min, width) {
    e.style.fontSize = max + 'px'; e.style.whiteSpace = 'nowrap';
    const probe = document.createElement('span'); probe.textContent = e.textContent; const cs = getComputedStyle(e);
    probe.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${cs.font};letter-spacing:${cs.letterSpacing}`; e.parentElement.appendChild(probe);
    const w = probe.offsetWidth; probe.remove();
    if (w > width) e.style.fontSize = Math.max(min, Math.floor(max * width / w)) + 'px';
  }

  function onState(st) {
    const prev = game;
    skew = st.now - Date.now();
    game = st;
    if (Array.isArray(st.stations) && st.stations.length) {
      const changed = st.stations.some((s, i) => !STATIONS[i] || STATIONS[i].x !== s.x || STATIONS[i].y !== s.y || STATIONS[i].id !== s.id);
      STATIONS = st.stations;
      if (changed && skyLayer) rebuildStatic();
    }
    for (const a of st.agents) {
      const old = info.get(a.agentId);
      if (!old || old.codename !== a.codename || old.color !== a.color) info.set(a.agentId, { codename: a.codename, color: a.color });
    }
    friendships = st.friendships || [];
    const nowMs = performance.now();
    if (st.phase === 'lobby') syncLobbyElves(st.agents, nowMs);
    if (st.phase !== phase) {
      if (phase === 'lobby') { for (const e of lobbyElves.values()) if (e.landed) snowPuff(e.x, e.y - 20, 6); }
      if (st.phase === 'lobby') { lobbyElves.clear(); lobbyOrder = 0; lastArrival = 0; shownCount = -1; syncLobbyElves(st.agents, nowMs); }
    }
    phase = st.phase;
    onPhaseChange(prev, st);
    updateHud(st);
    if (st.phase === 'reveal' && st.reveal) {
      if (st.reveal.index !== rv.index) startCard(st.reveal, nowMs);
      else $('rvCount').textContent = st.reveal.index >= 0 ? `${st.reveal.index + 1} / ${st.reveal.total}` : `${st.reveal.total} agents`;
    } else if (st.phase !== 'reveal') { rv.index = -2; rv.card = null; rv.prev = null; }
    if (st.phase === 'results') buildResults(st); else rs.key = '';
    $('loading').classList.add('gone');
  }

  // ---------------------------------------------------------------- socket
  function connect() {
    if (typeof io !== 'function') { $('conn').classList.add('show'); setTimeout(connect, 2000); return; }
    const socket = io({ transports: ['websocket', 'polling'] });
    window.__screenSocket = socket;   // shared with show.js (sound, announcer, promo, wall)
    socket.on('connect', () => { $('conn').classList.remove('show'); socket.emit('screen:hello'); });
    socket.on('disconnect', () => $('conn').classList.add('show'));
    socket.on('state', onState);
    socket.on('tick', onTick);
    socket.on('convoStart', onConvoStart);
    socket.on('convo', onConvo);
    socket.on('reset', () => location.reload());
    // 💌 letter handoff: sender's elf has walked over to the recipient's elf (no names shown — it's a secret clue)
    socket.on('letter', ({ from, to }) => {
      if (!from || !to) return;
      partner.set(from, to); partner.set(to, from);      // face each other
      letters.push({ from, to, t0: performance.now(), burst: false });
      setTimeout(() => { if (partner.get(from) === to) partner.delete(from); if (partner.get(to) === from) partner.delete(to); }, 4300);
    });
    socket.on('sleigh', ({ delivered }) => {
      banner('🛷 SANTA FLYBY', 'Golden Clues Delivered!', `${delivered} agents just got a golden clue. Check your phones!`, 'gold');
      const s = document.createElement('div');
      s.className = 'sleigh';
      s.innerHTML = '<span class="deer">🦌🦌🦌</span><span>🛷🎅</span><span class="trail">✨✨✨</span>';
      document.body.appendChild(s);
      setTimeout(() => s.remove(), 9000);
    });
  }

  // ---------------------------------------------------------------- boot
  resize();
  if (DEBUG) { $('fps').style.display = 'block'; window.__screen = { onTick, onConvoStart, onConvo, agents }; }
  // keyboard: F = fullscreen
  window.addEventListener('keydown', e => { if (e.key === 'f' || e.key === 'F') { if (!document.fullscreenElement) document.documentElement.requestFullscreen?.(); else document.exitFullscreen?.(); } });
  requestAnimationFrame(t => { lastT = t; requestAnimationFrame(frame); });
  connect();
})();
