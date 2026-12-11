/* 🎅 A dancing, singing Santa for the big screen, drawn on canvas like the elves.
 * SantaArt.draw(ctx, x, y, { scale, beat, mouth })   x,y = between his feet, beat = song position in beats, mouth = 0..1 */
(() => {
  'use strict';
  const RED = '#d62839', DARK = '#a31525', FUR = '#fdfcf7', SHADE = '#dfe3ec', SKIN = '#f6c9a8', BLACK = '#22232b', GOLD = '#ffd166', TAU = Math.PI * 2;
  function draw(g, x, y, { scale = 1, beat = 0, mouth = 0 } = {}) {
    const ph = beat * Math.PI / 2, sway = Math.sin(ph), hop = Math.abs(Math.sin(beat * Math.PI / 2 * 2)) * 9, tilt = sway * .07;   // sways over 4 beats, hops on every beat pair
    const move = Math.floor(((beat % 64) + 64) % 64 / 16);                                                                            // a different dance every 16 beats
    const ell = (cx, cy, rx, ry, c, r = 0) => { g.fillStyle = c; g.beginPath(); g.ellipse(cx, cy, rx, ry, r, 0, TAU); g.fill(); };
    const limb = (x1, y1, cx, cy, x2, y2, w, c) => { g.strokeStyle = c; g.lineWidth = w; g.lineCap = 'round'; g.beginPath(); g.moveTo(x1, y1); g.quadraticCurveTo(cx, cy, x2, y2); g.stroke(); };
    g.save(); g.translate(x, y); g.scale(scale, scale);
    ell(0, 2, 74 - hop, 11, 'rgba(0,0,0,.28)');
    // legs and boots: the free leg kicks out on each side
    for (const s of [-1, 1]) {
      const kick = Math.max(0, s * sway) * (move === 1 ? 1 : .45), fx = s * (28 + kick * 34), fy = -14 - kick * 24;
      limb(s * 22, -62 - hop, s * (30 + kick * 12), -38, fx, fy, 30, DARK);
      g.save(); g.translate(fx, fy); g.rotate(-s * kick * .5); g.fillStyle = BLACK; g.beginPath(); g.roundRect(-16 + (s > 0 ? 0 : -10), -8, 42, 22, 10); g.fill(); g.fillStyle = FUR; g.beginPath(); g.roundRect(-19, -17, 38, 13, 6.5); g.fill(); g.restore();
    }
    g.translate(sway * 9, -hop); g.rotate(tilt);
    // arms: behind the belly, up in the air, waving in turns
    for (const s of [-1, 1]) {
      const beatUp = Math.sin(ph * 2 + (s > 0 ? Math.PI : 0)), up = move === 0 ? (s * sway > 0 ? 1 : .1) : move === 1 ? .15 + .3 * beatUp : move === 2 ? 1 : .55 + .45 * beatUp;
      const hx = s * (98 + (move === 2 ? Math.sin(ph * 2) * 16 * s : 0)), hy = -112 - up * 92 + (move === 1 ? beatUp * 14 : 0);
      limb(s * 48, -146, s * 96, -138 - up * 10, hx, hy, 34, RED);
      ell(hx, hy, 19, 17, FUR); ell(hx + s * 3, hy - 15, 16, 16, BLACK); ell(hx - s * 11, hy - 14, 7, 9, BLACK, s * .5);
    }
    // coat and belly (the belly jiggles a little late)
    const jig = Math.sin(beat * Math.PI - .7) * 3;
    ell(0, -108, 70, 68, RED); ell(0, -92 + jig, 74, 56, RED);
    g.save(); g.beginPath(); g.ellipse(0, -92 + jig, 74, 56, 0, 0, TAU); g.clip(); ell(-34, -70, 70, 60, 'rgba(0,0,0,.10)'); g.restore();
    g.fillStyle = FUR; g.beginPath(); g.roundRect(-10, -168, 20, 120, 10); g.fill();
    g.fillStyle = BLACK; g.beginPath(); g.roundRect(-74, -98 + jig, 148, 21, 8); g.fill();
    g.strokeStyle = GOLD; g.lineWidth = 6; g.strokeRect(-17, -101 + jig, 34, 27); 
    g.fillStyle = FUR; g.beginPath(); g.roundRect(-66, -56 + jig * .6, 132, 18, 9); g.fill();
    // head
    g.translate(0, -186); g.rotate(sway * .09);
    ell(0, 0, 42, 42, SKIN); ell(-40, 4, 8, 11, SKIN); ell(40, 4, 8, 11, SKIN);
    // beard, with the mouth opening as he sings
    g.fillStyle = FUR; g.beginPath(); g.moveTo(-44, -2); g.bezierCurveTo(-60, 46, -34, 82, 0, 88 + mouth * 5); g.bezierCurveTo(34, 82, 60, 46, 44, -2); g.bezierCurveTo(32, 18, -32, 18, -44, -2); g.fill();
    g.strokeStyle = SHADE; g.lineWidth = 3; g.lineCap = 'round'; for (const k of [-20, 0, 20]) { g.beginPath(); g.moveTo(k, 48); g.quadraticCurveTo(k * 1.1 + 4, 60, k * .8, 72); g.stroke(); }
    ell(0, 30, 13 + mouth * 3, 4 + mouth * 12, '#7a1420'); if (mouth > .3) ell(0, 35 + mouth * 5, 8, 4 + mouth * 2, '#f2788a');
    g.fillStyle = FUR; for (const s of [-1, 1]) { g.beginPath(); g.moveTo(0, 13); g.bezierCurveTo(s * 14, 8, s * 34, 12, s * 40, 26); g.bezierCurveTo(s * 26, 30, s * 8, 28, 0, 20); g.fill(); }
    ell(-24, 7, 10, 7, 'rgba(233,75,90,.45)'); ell(24, 7, 10, 7, 'rgba(233,75,90,.45)'); ell(0, 8, 9, 8, '#ef9a83');
    const blink = (beat % 13) < .35; g.strokeStyle = g.fillStyle = BLACK; g.lineWidth = 3.5;
    for (const s of [-1, 1]) { if (blink || mouth > .85) { g.beginPath(); g.arc(s * 15, -5, 6, Math.PI * 1.1, Math.PI * 1.9); g.stroke(); } else { ell(s * 15, -7, 4.6, 5.6, BLACK); ell(s * 15 + 1.6, -9, 1.6, 1.6, '#fff'); } limbBrow(s); }
    function limbBrow(s) { g.strokeStyle = FUR; g.lineWidth = 6; g.beginPath(); g.moveTo(s * 8, -19 - mouth * 3); g.quadraticCurveTo(s * 17, -25 - mouth * 3, s * 25, -17 - mouth * 3); g.stroke(); g.strokeStyle = BLACK; g.lineWidth = 3.5; }
    // hat, flopping the other way
    const fx = 46 - sway * 34, fy = -52 + Math.abs(sway) * 6;
    g.fillStyle = RED; g.beginPath(); g.moveTo(-42, -24); g.quadraticCurveTo(-30, -88, 8, -92); g.quadraticCurveTo(44, -92, fx + 6, fy); g.quadraticCurveTo(30, -62, 42, -24); g.closePath(); g.fill();
    ell(fx + 3, fy + 4, 12, 12, FUR); g.fillStyle = FUR; g.beginPath(); g.roundRect(-49, -37, 98, 20, 10); g.fill();
    g.restore();
  }
  window.SantaArt = { draw };
})();
