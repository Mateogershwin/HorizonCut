/* HorizonCut: animations and transitions.
 * An animation maps progress k (0 = gone, 1 = settled) to a "mod": how the clip is moved, turned,
 * scaled, blurred or masked at that moment. A transition maps k (0 = old clip, 1 = new clip) to
 * mods for both clips. A whole-clip move maps time and strength to a mod. All are pure functions. */
(function (HC) {
  'use strict';
  const { sin, cos, PI, abs, max, min, pow, floor, hypot } = Math;
  const out = (k) => 1 - pow(1 - k, 3);
  const outX = (k) => (k >= 1 ? 1 : 1 - pow(2, -10 * k));
  const io = (k) => (k < 0.5 ? 4 * k * k * k : 1 - pow(-2 * k + 2, 3) / 2);
  const back = (k) => 1 + 2.7 * pow(k - 1, 3) + 1.7 * pow(k - 1, 2);
  const elastic = (k) => (k <= 0 ? 0 : k >= 1 ? 1 : pow(2, -9 * k) * sin((k * 10 - 0.75) * (2 * PI) / 3) + 1);
  const bounce = (k) => {
    const n = 7.5625, d = 2.75;
    if (k < 1 / d) return n * k * k;
    if (k < 2 / d) return n * (k -= 1.5 / d) * k + 0.75;
    if (k < 2.5 / d) return n * (k -= 2.25 / d) * k + 0.9375;
    return n * (k -= 2.625 / d) * k + 0.984375;
  };
  const clamp = (v) => min(1, max(0, v));
  const quick = (k) => clamp(k * 4); // fades in early so the move is what you notice
  const rnd = (n) => { const x = sin(n * 127.1 + 11.7) * 43758.5453; return x - floor(x); };
  const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  const SIDES = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] };
  const CORNERS = { 'top left': [-1, -1], 'top right': [1, -1], 'bottom left': [-1, 1], 'bottom right': [1, 1] };
  const ALL = { ...SIDES, ...CORNERS };

  /* ---------- Masks: (path, w, h, k), centred on 0,0; k = 1 shows everything ---------- */
  const poly = (P, pts, r) => { pts.forEach(([x, y], i) => P[i ? 'lineTo' : 'moveTo'](x * r, y * r)); P.closePath(); };
  const ring = (n, turn, inner = 1) => Array.from({ length: inner < 1 ? n * 2 : n }, (_, i) => {
    const m = inner < 1 ? n * 2 : n, a = turn + (i / m) * 2 * PI, r = inner < 1 && i % 2 ? inner : 1;
    return [cos(a) * r, sin(a) * r];
  });
  const shape = (pts, cover) => (P, w, h, k) => poly(P, pts, (hypot(w, h) / 2) * cover * max(0, k));
  const heart = Array.from({ length: 48 }, (_, i) => {
    const a = (i / 48) * 2 * PI;
    return [(16 * pow(sin(a), 3)) / 16, -(13 * cos(a) - 5 * cos(2 * a) - 2 * cos(3 * a) - cos(4 * a) - 2) / 16];
  });
  const SHAPES = {
    Circle: (P, w, h, k) => P.arc(0, 0, (hypot(w, h) / 2) * max(0, k), 0, 7),
    Box: (P, w, h, k) => P.rect((-w / 2) * k, (-h / 2) * k, w * k, h * k),
    Diamond: shape(ring(4, 0), 1.45),
    Heart: shape(heart, 2.3),
    Star: shape(ring(5, -PI / 2, 0.45), 2.7),
    Hexagon: shape(ring(6, 0), 1.2),
    Triangle: shape(ring(3, -PI / 2), 2.05),
    Cross: (P, w, h, k) => { P.rect((-w / 2) * k, -h / 2, w * k, h); P.rect(-w / 2, (-h / 2) * k, w, h * k); },
  };
  const wipe = ([x, y]) => (P, w, h, k) => {
    if (x && y) { // diagonal edge travelling from one corner to the other
      const s = (w + h) * k, cx = (x * w) / 2, cy = (y * h) / 2;
      P.moveTo(cx, cy);
      P.lineTo(cx - x * s, cy);
      P.lineTo(cx, cy - y * s);
      P.closePath();
    } else if (x) P.rect(x < 0 ? -w / 2 : w / 2 - w * k, -h / 2, w * k, h);
    else P.rect(-w / 2, y < 0 ? -h / 2 : h / 2 - h * k, w, h * k);
  };
  const doors = (tall) => (P, w, h, k) => (tall ? P.rect(-w / 2, (-h / 2) * k, w, h * k) : P.rect((-w / 2) * k, -h / 2, w * k, h));
  const blinds = (n, tall) => (P, w, h, k) => {
    for (let i = 0; i < n; i++) {
      if (tall) P.rect(-w / 2 + (i * w) / n, -h / 2, (w / n) * k + 0.5 * (k >= 1), h);
      else P.rect(-w / 2, -h / 2 + (i * h) / n, w, (h / n) * k + 0.5 * (k >= 1));
    }
  };
  /** Strips that follow each other in from one side. */
  const strips = ([x, y], n = 7) => (P, w, h, k) => {
    for (let i = 0; i < n; i++) {
      const p = clamp(k * 2 - i / (n - 1));
      if (x) P.rect(x < 0 ? -w / 2 : w / 2 - w * p, -h / 2 + (i * h) / n, w * p, h / n + 0.5);
      else P.rect(-w / 2 + (i * w) / n, y < 0 ? -h / 2 : h / 2 - h * p, w / n + 0.5, h * p);
    }
  };
  const grid = (cols, order) => (P, w, h, k) => {
    const s = w / cols, rows = Math.ceil(h / s);
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const p = clamp(k * 2 - order(x, y, cols, rows));
      if (p > 0) P.rect(-w / 2 + (x + 0.5 - p / 2) * s, -h / 2 + (y + 0.5 - p / 2) * s, s * p + 0.5, s * p + 0.5);
    }
  };
  const checker = grid(8, (x, y) => ((x + y) % 2 ? 1 : 0));
  const blocks = grid(10, (x, y) => rnd(x * 7 + y * 31));
  const sweep = grid(12, (x, y, c, r) => (x + y) / (c + r - 2));
  const ripple = grid(12, (x, y, c, r) => clamp(hypot(x - c / 2 + 0.5, y - r / 2 + 0.5) / hypot(c / 2, r / 2)));
  const clock = (dir, arms = 1) => (P, w, h, k) => {
    const r = hypot(w, h);
    for (let i = 0; i < arms; i++) {
      const a = -PI / 2 + (i * 2 * PI) / arms;
      P.moveTo(0, 0);
      P.arc(0, 0, r, a, a + dir * k * 2 * PI / arms, dir < 0);
      P.closePath();
    }
  };
  const cutBy = (m, k) => (P, w, h) => m(P, w, h, k);

  /* ---------- In and out animations ---------- */
  const ANIMS = [];
  const A = (name, cat, f, tags = '') => ANIMS.push({ id: slug(name), name, cat, f, find: `${name} ${cat} ${tags}`.toLowerCase() });

  A('Fade', 'Fade', (k) => ({ alpha: out(k) }), 'dissolve');
  A('Fade and grow', 'Fade', (k) => ({ alpha: k, s: 0.9 + 0.1 * out(k) }));
  A('Fade and shrink', 'Fade', (k) => ({ alpha: k, s: 1.12 - 0.12 * out(k) }));
  A('Flicker', 'Fade', (k) => ({ alpha: k < 0.3 ? k * 2 : k < 0.45 ? 0.2 : k < 0.75 ? 0.75 : 1 }), 'light');
  A('Float up', 'Fade', (k) => ({ alpha: k, dy: 0.06 * (1 - out(k)) }), 'soft');
  A('Sink down', 'Fade', (k) => ({ alpha: k, dy: -0.06 * (1 - out(k)) }), 'soft');

  for (const [n, [x, y]] of Object.entries(ALL)) {
    A(`Slide from ${n}`, 'Slide', (k) => ({ alpha: out(k), dx: x * 0.2 * (1 - out(k)), dy: y * 0.2 * (1 - out(k)) }), 'move');
    A(`Fly from ${n}`, 'Slide', (k) => ({ dx: x * 1.1 * (1 - outX(k)), dy: y * 1.1 * (1 - outX(k)) }), 'move fast');
  }
  for (const [n, [x, y]] of Object.entries(SIDES)) {
    A(`Snap from ${n}`, 'Slide', (k) => ({ dx: x * 1.1 * (1 - back(k)), dy: y * 1.1 * (1 - back(k)) }), 'overshoot');
    A(`Bounce from ${n}`, 'Bounce', (k) => ({ dx: x * (1 - bounce(k)), dy: y * (1 - bounce(k)) }), 'drop');
    A(`Spring from ${n}`, 'Bounce', (k) => ({ dx: x * 0.7 * (1 - elastic(k)), dy: y * 0.7 * (1 - elastic(k)), alpha: quick(k) }), 'elastic');
    A(`Whip from ${n}`, 'Blur', (k) => ({ dx: x * 1.2 * (1 - outX(k)), dy: y * 1.2 * (1 - outX(k)), blur: 50 * (1 - k) }), 'fast');
    A(`Blur from ${n}`, 'Blur', (k) => ({ alpha: k, dx: x * 0.12 * (1 - out(k)), dy: y * 0.12 * (1 - out(k)), blur: 40 * (1 - out(k)) }), 'soft');
    A(`Wipe from ${n}`, 'Reveal', (k) => ({ mask: cutBy(wipe([x, y]), io(k)) }));
    A(`Strips from ${n}`, 'Reveal', (k) => ({ mask: cutBy(strips([x, y]), k) }), 'bars');
  }
  for (const [n, d] of Object.entries(CORNERS)) A(`Corner wipe ${n}`, 'Reveal', (k) => ({ mask: cutBy(wipe(d), io(k)) }), 'diagonal');

  A('Zoom in', 'Zoom', (k) => ({ alpha: quick(k), s: 0.3 + 0.7 * out(k) }), 'grow');
  A('Zoom out', 'Zoom', (k) => ({ alpha: quick(k), s: 2.2 - 1.2 * out(k) }), 'shrink');
  A('Pop', 'Zoom', (k) => ({ alpha: quick(k), s: max(0.01, back(k)) }), 'overshoot');
  A('Big pop', 'Zoom', (k) => ({ alpha: quick(k), s: max(0.01, elastic(k)) }), 'elastic');
  A('Punch zoom', 'Zoom', (k) => ({ s: 1 + 0.6 * (1 - outX(k)) }), 'hit beat');
  A('Crash zoom', 'Zoom', (k) => ({ alpha: quick(k), s: 5 - 4 * outX(k), blur: 40 * (1 - k) }), 'fast');
  A('Zoom blur in', 'Zoom', (k) => ({ alpha: k, s: 0.6 + 0.4 * out(k), blur: 40 * (1 - out(k)) }));
  A('Zoom blur out', 'Zoom', (k) => ({ alpha: k, s: 1.6 - 0.6 * out(k), blur: 40 * (1 - out(k)) }));
  A('Step zoom', 'Zoom', (k) => ({ s: 0.4 + 0.2 * min(3, floor(k * 4)) }), 'stutter');
  A('Heartbeat in', 'Zoom', (k) => ({ alpha: quick(k), s: out(k) * (1 + 0.18 * sin(k * PI * 4) * (1 - k)) }), 'pulse');

  for (const [n, d] of [['left', -1], ['right', 1]]) {
    A(`Quarter turn ${n}`, 'Spin', (k) => ({ alpha: quick(k), rot: (d * PI / 2) * (1 - out(k)) }), 'rotate');
    A(`Half turn ${n}`, 'Spin', (k) => ({ alpha: quick(k), rot: d * PI * (1 - out(k)) }), 'rotate');
    A(`Full spin ${n}`, 'Spin', (k) => ({ alpha: quick(k), rot: d * 2 * PI * (1 - out(k)) }), 'rotate');
    A(`Spin and zoom ${n}`, 'Spin', (k) => ({ s: max(0.01, out(k)), rot: d * 2 * PI * (1 - out(k)) }), 'rotate');
    A(`Spiral ${n}`, 'Spin', (k) => { const q = 1 - out(k); return { s: max(0.01, 1 - q), rot: d * 3 * q, dx: sin(q * 6) * 0.35 * q * d, dy: -cos(q * 6) * 0.35 * q }; }, 'swirl');
    A(`Swing ${n}`, 'Spin', (k) => ({ alpha: quick(k), rot: d * 0.6 * (1 - elastic(k)) }), 'pendulum');
    A(`Roll from ${n}`, 'Spin', (k) => ({ dx: d * 1.1 * (1 - out(k)), rot: d * PI * (1 - out(k)) }), 'rotate');
    A(`Lean from ${n}`, 'Stretch', (k) => ({ alpha: quick(k), skew: -d * 0.7 * (1 - back(k)), dx: d * 0.4 * (1 - out(k)) }), 'skew');
    A(`Tumble ${n}`, 'Spin', (k) => ({ dy: -(1 - bounce(k)), rot: d * 0.8 * (1 - out(k)) }), 'drop fall');
  }
  A('Flip sideways', 'Spin', (k) => ({ sx: max(0.01, sin((k * PI) / 2)) }), 'turn card');
  A('Flip over', 'Spin', (k) => ({ sy: max(0.01, sin((k * PI) / 2)) }), 'turn card');
  A('Double flip sideways', 'Spin', (k) => ({ sx: cos((1 - out(k)) * 2 * PI) || 0.01 }), 'turn card');
  A('Double flip over', 'Spin', (k) => ({ sy: cos((1 - out(k)) * 2 * PI) || 0.01 }), 'turn card');

  A('Stretch wide', 'Stretch', (k) => ({ alpha: quick(k), sx: 2.5 - 1.5 * out(k), sy: max(0.05, out(k)) }));
  A('Stretch tall', 'Stretch', (k) => ({ alpha: quick(k), sy: 2.5 - 1.5 * out(k), sx: max(0.05, out(k)) }));
  A('Squash', 'Stretch', (k) => ({ sx: 1 + 0.5 * (1 - elastic(k)), sy: max(0.05, elastic(k)) }), 'jelly');
  A('Rubber band', 'Stretch', (k) => { const q = (1 - k) * 0.35 * cos(k * 14); return { sx: 1 + q, sy: 1 - q, alpha: quick(k) }; }, 'elastic');
  A('Jelly', 'Stretch', (k) => { const q = (1 - k) * 0.3 * sin(k * 20); return { sx: 1 + q, sy: 1 - q, skew: q * 0.6, alpha: quick(k) }; }, 'wobble');

  A('Blur in', 'Blur', (k) => ({ alpha: k, blur: 40 * (1 - out(k)) }), 'focus');
  A('Heavy blur', 'Blur', (k) => ({ alpha: quick(k), blur: 110 * (1 - out(k)) }), 'focus');
  A('Pull focus', 'Blur', (k) => ({ blur: 35 * abs(cos(k * PI * 1.5)) * (1 - k), alpha: quick(k) }));

  const jit = (k, x, y, hz = 9) => { const q = 1 - k; return { dx: x * q * sin(k * hz * 6), dy: y * q * cos(k * hz * 5 + 1) }; };
  A('Shake', 'Shake', (k) => ({ ...jit(k, 0.05, 0.05), alpha: quick(k) }));
  A('Hard shake', 'Shake', (k) => ({ ...jit(k, 0.12, 0.1, 11), rot: 0.1 * (1 - k) * sin(k * 50), alpha: quick(k) }), 'earthquake');
  A('Shake sideways', 'Shake', (k) => ({ ...jit(k, 0.1, 0), alpha: quick(k) }), 'no');
  A('Shake up and down', 'Shake', (k) => ({ ...jit(k, 0, 0.1), alpha: quick(k) }), 'yes');
  A('Shake and zoom', 'Shake', (k) => ({ ...jit(k, 0.05, 0.05), s: 1.7 - 0.7 * out(k), alpha: quick(k) }), 'impact');
  A('Shake and blur', 'Shake', (k) => ({ ...jit(k, 0.07, 0.05), blur: 30 * (1 - k), alpha: quick(k) }));
  A('Wobble', 'Shake', (k) => ({ rot: 0.35 * (1 - k) * sin(k * 18), alpha: quick(k) }), 'wiggle');
  A('Glitch jump', 'Shake', (k) => { const f = floor(k * 9); return k > 0.9 ? {} : { dx: (rnd(f) - 0.5) * 0.3, dy: (rnd(f + 9) - 0.5) * 0.12, sx: 1 + (rnd(f + 4) - 0.5) * 0.4 }; }, 'digital');

  for (const [n, m] of Object.entries(SHAPES)) A(`${n} reveal`, 'Reveal', (k) => ({ mask: cutBy(m, io(k)) }), 'shape open');
  A('Open sideways', 'Reveal', (k) => ({ mask: cutBy(doors(false), io(k)) }), 'curtain doors');
  A('Open up and down', 'Reveal', (k) => ({ mask: cutBy(doors(true), io(k)) }), 'curtain doors');
  A('Blinds', 'Reveal', (k) => ({ mask: cutBy(blinds(8, false), k) }), 'bars');
  A('Tall blinds', 'Reveal', (k) => ({ mask: cutBy(blinds(10, true), k) }), 'bars');
  A('Checkerboard', 'Reveal', (k) => ({ mask: cutBy(checker, k) }), 'squares');
  A('Random blocks', 'Reveal', (k) => ({ mask: cutBy(blocks, k) }), 'squares pixels');
  A('Pixel sweep', 'Reveal', (k) => ({ mask: cutBy(sweep, k) }), 'squares');
  A('Clock', 'Reveal', (k) => ({ mask: cutBy(clock(1), k) }), 'radial');

  /* ---------- Whole-clip moves: t in seconds, p = strength 0..1, q = progress through the clip ---------- */
  const LOOPS = [];
  const L = (name, cat, f, tags = '') => LOOPS.push({ id: slug(name), name, cat, f, find: `${name} ${cat} ${tags}`.toLowerCase() });
  const wob = (t, a, b) => sin(t * a) * cos(t * b);
  L('Shake', 'Shake', (t, p) => ({ s: 1 + p * 0.1, dx: p * 0.045 * wob(t, 31, 7), dy: p * 0.045 * wob(t + 2, 27, 5), rot: p * 0.04 * sin(t * 19) }));
  L('Gentle shake', 'Shake', (t, p) => ({ s: 1 + p * 0.06, dx: p * 0.02 * wob(t, 13, 4), dy: p * 0.02 * wob(t + 1, 11, 3) }));
  L('Earthquake', 'Shake', (t, p) => ({ s: 1 + p * 0.25, dx: p * 0.11 * wob(t, 43, 9), dy: p * 0.1 * wob(t + 3, 37, 8), rot: p * 0.09 * sin(t * 29) }), 'hard');
  L('Handheld camera', 'Shake', (t, p) => ({ s: 1 + p * 0.12, dx: p * 0.035 * (sin(t * 1.3) + 0.4 * sin(t * 3.1)), dy: p * 0.035 * (cos(t * 1.7) + 0.4 * sin(t * 2.7)), rot: p * 0.02 * sin(t * 0.9) }));
  L('Shake sideways', 'Shake', (t, p) => ({ s: 1 + p * 0.1, dx: p * 0.06 * sin(t * 34) }));
  L('Shake up and down', 'Shake', (t, p) => ({ s: 1 + p * 0.1, dy: p * 0.06 * sin(t * 34) }));
  L('Shake on the beat', 'Shake', (t, p) => { const e = Math.exp(-6 * (t % 0.6)); return { s: 1 + p * 0.1, dx: p * 0.12 * e * sin(t * 60), dy: p * 0.1 * e * cos(t * 53) }; }, 'music');
  L('Jitter', 'Shake', (t, p) => { const f = floor(t * 14); return { s: 1 + p * 0.06, dx: (rnd(f) - 0.5) * p * 0.05, dy: (rnd(f + 50) - 0.5) * p * 0.05 }; }, 'nervous');
  // Lively at the start of the clip, then perfectly still.
  const calmBy = (z) => (z < 1 ? pow(1 - z, 2) : 0); // z: 0 at the start, 1 when it should be still
  const S = (name, f, tags = '') => L(name, 'Then stop', (t, p, q, len = 1.6) => f(t, p, t / len), 'settle ends still ' + tags);
  S('Bounce then stop', (t, p, z) => ({ dy: -p * 0.5 * calmBy(z) * abs(sin(t * 7.5)) }), 'up down');
  S('Bounce and shake then stop', (t, p, z) => { const e = calmBy(z); return { s: 1 + p * 0.12 * e, dy: -p * 0.45 * e * abs(sin(t * 7.5)) + p * 0.05 * e * sin(t * 55), rot: p * 0.08 * e * sin(t * 40) }; }, 'up down');
  S('Shake up and down then stop', (t, p, z) => ({ s: 1 + p * 0.1 * calmBy(z), dy: p * 0.22 * calmBy(z) * sin(t * 34) }));
  S('Shake sideways then stop', (t, p, z) => ({ s: 1 + p * 0.1 * calmBy(z), dx: p * 0.2 * calmBy(z) * sin(t * 34) }));
  S('Hard shake then stop', (t, p, z) => { const e = calmBy(z); return { s: 1 + p * 0.3 * e, dx: p * 0.25 * e * wob(t, 47, 9), dy: p * 0.25 * e * wob(t + 2, 41, 8), rot: p * 0.2 * e * sin(t * 37) }; }, 'impact earthquake');
  S('Zoom bounce then stop', (t, p, z) => ({ s: 1 + p * 0.6 * calmBy(z) * abs(cos(t * 8)) }), 'pulse');
  S('Wiggle then stop', (t, p, z) => ({ rot: p * 0.5 * calmBy(z) * sin(t * 18) }));
  S('Swing then stop', (t, p, z) => ({ rot: p * 0.9 * calmBy(z) * sin(t * 6) }), 'pendulum');
  S('Jelly then stop', (t, p, z) => { const q = p * 0.5 * calmBy(z) * sin(t * 16); return { sx: 1 + q, sy: 1 - q }; }, 'wobble');
  S('Drop and settle', (t, p, z) => { const e = calmBy(z), q = p * 0.35 * e * abs(sin(t * 9)); return { dy: -p * 0.6 * e * abs(cos(t * 9)), sx: 1 + q, sy: 1 - q }; }, 'fall bounce');

  L('Slow zoom in', 'Zoom', (t, p, q) => ({ s: 1 + p * 0.7 * q }));
  L('Slow zoom out', 'Zoom', (t, p, q) => ({ s: 1 + p * 0.7 * (1 - q) }));
  L('Zoom in and out', 'Zoom', (t, p) => ({ s: 1 + p * 0.3 * (0.5 - 0.5 * cos(t * 2)) }), 'breathe');
  L('Beat', 'Zoom', (t, p) => ({ s: 1 + p * 0.35 * Math.exp(-5 * (t % 0.5)) }), 'music pulse 120');
  L('Slow beat', 'Zoom', (t, p) => ({ s: 1 + p * 0.35 * Math.exp(-4 * (t % 1)) }), 'music pulse 60');
  L('Heartbeat', 'Zoom', (t, p) => { const u = t % 1.1; return { s: 1 + p * 0.3 * (Math.exp(-pow((u - 0.12) * 14, 2)) + 0.7 * Math.exp(-pow((u - 0.36) * 14, 2))) }; }, 'pulse love');
  L('Step zoom', 'Zoom', (t, p) => ({ s: 1 + p * 0.25 * (floor(t * 2) % 4) }), 'stutter');
  L('Breathe', 'Zoom', (t, p) => ({ s: 1 + p * 0.08 * (1 + sin(t * 1.6)) }), 'calm');
  for (const [n, [x, y]] of Object.entries(ALL)) {
    L(`Drift to ${n}`, 'Drift', (t, p, q) => ({ s: 1 + p * 0.4, dx: x * p * 0.2 * (q * 2 - 1), dy: y * p * 0.2 * (q * 2 - 1) }), 'pan ken burns');
  }
  for (const [n, d] of [['left', -1], ['right', 1]]) {
    L(`Slow spin ${n}`, 'Spin', (t) => ({ rot: d * t * 0.6 }), 'rotate');
    L(`Fast spin ${n}`, 'Spin', (t) => ({ rot: d * t * 5 }), 'rotate');
    L(`Tilt ${n}`, 'Spin', (t, p, q) => ({ s: 1 + p * 0.35, rot: d * p * 0.3 * q }), 'dutch');
  }
  L('Sway', 'Swing', (t, p) => ({ s: 1 + p * 0.18, rot: p * 0.14 * sin(t * 2) }));
  L('Swing', 'Swing', (t, p) => ({ rot: p * 0.5 * sin(t * 3.4) }), 'pendulum');
  L('Wiggle', 'Swing', (t, p) => ({ rot: p * 0.2 * sin(t * 16) }));
  L('Rock', 'Swing', (t, p) => ({ rot: p * 0.24 * (floor(t * 2.5) % 2 ? 1 : -1) }), 'tick');
  L('Float', 'Bounce', (t, p) => ({ dy: p * 0.06 * sin(t * 2) }), 'hover');
  L('Hop', 'Bounce', (t, p) => ({ dy: -p * 0.18 * abs(sin(t * 5)) }), 'jump');
  L('Bounce', 'Bounce', (t, p) => { const h = abs(sin(t * 4)); const q = max(0, 0.25 - h) * p; return { dy: -p * 0.25 * h, sx: 1 + q, sy: 1 - q }; }, 'ball');
  L('Orbit', 'Bounce', (t, p) => ({ dx: p * 0.08 * cos(t * 2.4), dy: p * 0.08 * sin(t * 2.4) }), 'circle');
  L('Figure of eight', 'Bounce', (t, p) => ({ dx: p * 0.12 * sin(t * 2), dy: p * 0.07 * sin(t * 4) }));
  L('Jelly', 'Stretch', (t, p) => ({ sx: 1 + p * 0.14 * sin(t * 9), sy: 1 - p * 0.14 * sin(t * 9) }), 'wobble');
  L('Lean side to side', 'Stretch', (t, p) => ({ skew: p * 0.35 * sin(t * 3) }), 'skew');
  L('Flip round', 'Stretch', (t) => ({ sx: cos(t * 2.5) || 0.01 }), 'turn card');
  L('Focus in and out', 'Blur', (t, p) => ({ blur: p * 40 * pow(sin(t * 1.5), 2) }));
  L('Blur on the beat', 'Blur', (t, p) => ({ blur: p * 50 * Math.exp(-6 * (t % 1)) }), 'music');
  L('Fade in and out', 'Blur', (t, p) => ({ alpha: 1 - p * (0.5 - 0.5 * cos(t * 3)) }), 'pulse');

  /* ---------- Transitions ---------- */
  const TRANS = [];
  const T = (name, cat, f, tags = '') => TRANS.push({ id: slug(name), name, cat, f, find: `${name} ${cat} ${tags}`.toLowerCase() });
  /** Leave with one mod, swap in the middle, arrive with another. */
  const swap = (k, go) => (k < 0.5 ? { a: go(k * 2, 1), b: null } : { a: null, b: go(2 - k * 2, -1) });

  /* Trending: these can also use the picture effects in fx.js, through `fx`, and paint light on top. */
  const hump = (k) => sin(k * PI);
  const still = (k) => clamp(min(k, 1 - k) * 10);
  const X = (name, f, tags = '') => T(name, 'Trending', f, 'trendy viral popular ' + tags);
  const burn = (hues, k) => (g, W, H) => {
    g.globalCompositeOperation = 'screen';
    hues.forEach((h, i) => {
      const x = W * (-0.3 + 1.6 * clamp(k * 1.25 - i * 0.12)), y = H * (0.2 + 0.6 * rnd(i + 3)), r = W * (0.35 + 0.25 * rnd(i));
      const l = g.createRadialGradient(x, y, 0, x, y, r);
      l.addColorStop(0, `hsl(${h} 100% ${52 + 8 * hump(k)}% / ${hump(k) * 0.85})`);
      l.addColorStop(1, `hsl(${h} 100% 50% / 0)`);
      g.fillStyle = l;
      g.fillRect(0, 0, W, H);
    });
  };
  const mix = (k, m) => ({ a: { ...m, alpha: min(1, 2 - 2 * k) }, b: { ...m, alpha: k } });
  X('Flash zoom', (k) => ({ ...swap(k, (q, d) => ({ s: d > 0 ? 1 + q * q * 2 : 1 + q * q * 0.8, fx: [['zoomblur', q]] })), over: ['#fff', pow(hump(k), 6)] }), 'white');
  X('Smooth zoom in', (k) => swap(k, (q, d) => ({ s: d > 0 ? 1 + pow(q, 3) * 3 : 1 - pow(q, 3) * 0.6, fx: [['zoomblur', q]] })), 'velocity');
  X('Smooth zoom out', (k) => swap(k, (q, d) => ({ s: d > 0 ? 1 - pow(q, 3) * 0.6 : 1 + pow(q, 3) * 3, fx: [['zoomblur', q]] })), 'velocity');
  for (const [n, d] of [['left', -1], ['right', 1]]) {
    X(`Smooth spin ${n}`, (k) => swap(k, (q, w) => ({ rot: d * w * pow(q, 3) * 1.6, s: 1 + q * 0.8, fx: [['spinblur', q]] })), 'velocity rotate');
    X(`Smooth slide ${n}`, (k) => { const e = io(k), fx = [['motionblur', hump(k)]]; return { a: { dx: d * e, fx }, b: { dx: -d * (1 - e), fx } }; }, 'velocity whip');
    X(`Swipe card ${n}`, (k) => { const e = io(k); return { a: { dx: d * e * 1.3, rot: d * e * 0.5, dy: e * 0.1 }, b: { s: 0.85 + 0.15 * e }, top: 'a' }; }, 'dating app');
    X(`Carousel ${n}`, (k) => { const e = io(k), z = 1 - 0.35 * hump(k); return { a: { dx: d * e, s: z }, b: { dx: -d * (1 - e), s: z } }; }, 'gallery');
  }
  X('Film burn', (k) => ({ ...mix(k, {}), paint: burn([12, 32, 48, 20], k) }), 'light orange old');
  X('Light sweep', (k) => ({ a: {}, b: { mask: cutBy(wipe([-1, 0]), io(k)) }, paint: burn([45, 200], k) }), 'leak shine');
  X('Neon burn', (k) => ({ ...mix(k, {}), paint: burn([300, 190, 260, 330], k) }), 'light purple');
  X('Colour split zoom', (k) => swap(k, (q) => ({ s: 1 + q * q * 1.2, fx: [['rgb', q * 2]] })), 'rgb chromatic');
  X('Colour split shake', (k) => swap(k, (q) => ({ dx: 0.06 * q * sin(k * 60), dy: 0.05 * q * cos(k * 49), s: 1 + q * 0.15, fx: [['rgb', q * 2.5]] })), 'rgb chromatic');
  X('Glitch cut', (k) => { const f = floor(k * 12), q = still(k); return swap(k, () => ({ dx: (rnd(f) - 0.5) * 0.2 * q, fx: [['rgb', 2.5 * q * rnd(f + 5)], ['vhs', q]] })); }, 'digital');
  X('Beat drop', (k) => ({ ...swap(k, (q, d) => (d > 0 ? { s: 1 - 0.15 * q } : { s: 1 + 0.7 * pow(q, 3), dx: 0.05 * q * sin(k * 70), dy: 0.05 * q * cos(k * 61) })), over: ['#fff', k < 0.5 ? 0 : pow(2 - 2 * k, 6) * 0.8] }), 'bass music');
  X('Midas touch', (k) => (k < 0.4 ? { a: { fx: [['gold', k * 1.6]] }, b: null } : (() => {
    const q = (k - 0.4) / 0.6;
    return { a: { fx: [['gold', 1]] }, b: { mask: cutBy(SHAPES.Circle, io(min(1, q * 1.5))), fx: [['gold', max(0, 1 - q * 1.05)]] } };
  })()), 'gold rich king');
  X('Camera flash', (k) => ({ ...swap(k, () => ({})), over: ['#fff', k < 0.42 ? 0 : k < 0.5 ? (k - 0.42) / 0.08 : pow(1 - (k - 0.5) / 0.5, 2)] }), 'photo');
  X('Pixelate', (k) => swap(k, (q) => (q < 0.04 ? {} : { fx: [['pixel', q]] })), 'mosaic censor');
  X('Dream fade', (k) => mix(k, { blur: 25 * hump(k), fx: [['dream', hump(k)]] }), 'glow memory soft');
  X('Tape rewind', (k) => { const e = io(k), fx = [['vhs', still(k)]]; return { a: { dy: e, fx }, b: { dy: e - 1, fx } }; }, 'vhs retro');
  X('TV off and on', (k) => swap(k, (q) => ({ sy: max(0.012, 1 - q * 1.6), sx: q < 0.6 ? 1 : max(0.01, 1 - (q - 0.6) / 0.4) })), 'retro screen');
  X('Blink', (k) => ({ ...swap(k, (q) => ({ blur: 20 * q })), paint: (g, W, H) => {
    const o = pow(abs(1 - 2 * k), 0.8);
    g.fillStyle = '#000';
    g.beginPath();
    g.rect(0, 0, W, H);
    g.ellipse(W / 2, H / 2, W * (0.6 + 0.4 * o), max(0.1, H * 1.05 * o * (0.6 + 0.4 * o)), 0, 0, 7);
    g.fill('evenodd');
  } }), 'eye wake up');
  X('Paper tear', (k) => { const e = io(k); return { a: {}, b: { mask: (P, w, h) => {
    const n = 26, x = -w / 2 + w * 1.12 * e - w * 0.06;
    P.moveTo(-w / 2, -h / 2);
    for (let i = 0; i <= n; i++) P.lineTo(x + (rnd(i) - 0.5) * w * 0.1, -h / 2 + (i * h) / n);
    P.lineTo(-w / 2, h / 2);
    P.closePath();
  } } }; }, 'rip collage');
  const part = (from, to) => (P, w, h) => P.rect(-w / 2 + w * from - 0.5, -h / 2, w * (to - from) + 1, h);
  const band = (from, to) => (P, w, h) => P.rect(-w / 2, -h / 2 + h * from - 0.5, w, h * (to - from) + 1);
  X('Split apart', (k) => { const e = io(k); return { a: [{ mask: part(0, 0.5), dx: -0.5 * e }, { mask: part(0.5, 1), dx: 0.5 * e }], b: { s: 1.2 - 0.2 * e }, top: 'a' }; }, 'halves doors');
  X('Split up and down', (k) => { const e = io(k); return { a: [{ mask: band(0, 0.5), dy: -0.5 * e }, { mask: band(0.5, 1), dy: 0.5 * e }], b: { s: 1.2 - 0.2 * e }, top: 'a' }; }, 'halves');
  X('Slices', (k) => { const e = io(k); return { a: [0, 1, 2, 3, 4].map((i) => ({ mask: part(i / 5, (i + 1) / 5), dy: (i % 2 ? 1 : -1) * e })), b: {}, top: 'a' }; }, 'strips cut');
  X('Stack up', (k) => { const e = io(k); return { a: { s: 1 - 0.18 * e, dy: -0.06 * e }, b: { dy: 1 - e } }; }, 'cards phone scroll');
  X('Scroll', (k) => { const e = io(k), fx = undefined; return { a: { dy: -e, blur: 14 * hump(k), fx }, b: { dy: 1 - e, blur: 14 * hump(k), fx } }; }, 'swipe up next video');

  T('Dissolve', 'Fade', (k) => ({ a: { alpha: min(1, 2 - 2 * k) }, b: { alpha: k } }), 'cross fade');
  for (const [n, c] of Object.entries({ black: '#000000', white: '#ffffff', orange: '#ff8a4c', pink: '#ff6fa5', blue: '#3a6ff0', green: '#3fbf7f', purple: '#7b4fd0' })) {
    T(`Dip to ${n}`, 'Fade', (k) => ({ ...swap(k, () => ({})), over: [c, k < 0.5 ? 2 * k : 2 - 2 * k] }), 'flash colour');
  }
  for (const [n, [x, y]] of Object.entries(ALL)) {
    T(`Push from ${n}`, 'Slide', (k) => { const e = io(k); return { a: { dx: -x * e, dy: -y * e }, b: { dx: x * (1 - e), dy: y * (1 - e) } }; }, 'move');
    T(`Cover from ${n}`, 'Slide', (k) => { const e = io(k); return { a: {}, b: { dx: x * (1 - e), dy: y * (1 - e) } }; }, 'slide over');
    T(`Uncover to ${n}`, 'Slide', (k) => { const e = io(k); return { a: { dx: x * e, dy: y * e }, b: {}, top: 'a' }; }, 'slide away');
    T(`Wipe from ${n}`, 'Wipe', (k) => ({ a: {}, b: { mask: cutBy(wipe([x, y]), io(k)) } }));
  }
  for (const [n, [x, y]] of Object.entries(SIDES)) {
    T(`Whip pan ${n}`, 'Blur', (k) => { const e = io(k), b = 60 * sin(k * PI); return { a: { dx: -x * e, dy: -y * e, blur: b }, b: { dx: x * (1 - e), dy: y * (1 - e), blur: b } }; }, 'fast camera');
    T(`Bounce from ${n}`, 'Slide', (k) => { const e = bounce(k); return { a: {}, b: { dx: x * (1 - e), dy: y * (1 - e) } }; }, 'drop');
    T(`Strips from ${n}`, 'Wipe', (k) => ({ a: {}, b: { mask: cutBy(strips([x, y]), k) } }), 'bars');
  }
  T('Zoom in', 'Zoom', (k) => ({ a: { s: 1 + io(k) * 2, alpha: 1 - io(k) }, b: { s: 0.6 + 0.4 * io(k) }, top: 'a' }));
  T('Zoom out', 'Zoom', (k) => ({ a: { s: 1 - 0.4 * io(k) }, b: { s: 3 - 2 * io(k), alpha: io(k) } }));
  T('Zoom through', 'Zoom', (k) => swap(k, (q, d) => ({ s: d > 0 ? 1 + q * q * 3 : 1 - q * q * 0.75, blur: 25 * q })), 'camera');
  T('Pull back', 'Zoom', (k) => swap(k, (q, d) => ({ s: d > 0 ? 1 - q * q * 0.75 : 1 + q * q * 3, blur: 25 * q })), 'camera');
  T('Punch zoom', 'Zoom', (k) => (k < 0.4 ? { a: { s: 1 + pow(k / 0.4, 3) * 0.8 }, b: null } : { a: null, b: { s: 1 + 0.6 * pow(1 - (k - 0.4) / 0.6, 4) } }), 'hit beat');
  T('Pop in', 'Zoom', (k) => ({ a: {}, b: { s: max(0.01, back(k)) } }), 'overshoot');
  T('Shrink away', 'Zoom', (k) => ({ a: { s: max(0.01, 1 - io(k)) }, b: {}, top: 'a' }));
  T('Zoom dissolve', 'Zoom', (k) => ({ a: { s: 1 + k * 0.3, alpha: min(1, 2 - 2 * k) }, b: { s: 1.3 - k * 0.3, alpha: k } }), 'soft');
  T('Blur', 'Blur', (k) => swap(k, (q) => ({ blur: 60 * q })), 'focus');
  T('Heavy blur', 'Blur', (k) => swap(k, (q) => ({ blur: 160 * q, s: 1 + q * 0.2 })), 'focus');
  T('Blur dissolve', 'Blur', (k) => { const b = 50 * sin(k * PI); return { a: { blur: b, alpha: min(1, 2 - 2 * k) }, b: { blur: b, alpha: k } }; }, 'soft');
  for (const [n, d] of [['left', -1], ['right', 1]]) {
    T(`Spin ${n}`, 'Spin', (k) => swap(k, (q, w) => ({ rot: d * w * q * q * PI * 0.5, s: 1 + q * 0.6, blur: 20 * q })), 'rotate');
    T(`Spin and zoom ${n}`, 'Spin', (k) => swap(k, (q, w) => ({ rot: d * w * q * q * PI, s: max(0.02, 1 - q) })), 'rotate');
    T(`Swirl away ${n}`, 'Spin', (k) => { const e = io(k); return { a: { rot: d * e * 2 * PI, s: max(0.01, 1 - e) }, b: {}, top: 'a' }; }, 'rotate');
    T(`Roll ${n}`, 'Spin', (k) => { const e = io(k); return { a: { dx: d * e * 1.2, rot: d * e * PI }, b: {}, top: 'a' }; }, 'rotate');
    T(`Slant ${n}`, 'Slide', (k) => { const e = io(k), q = sin(k * PI) * 0.5 * d; return { a: { dx: d * e, skew: -q }, b: { dx: -d * (1 - e), skew: -q } }; }, 'skew');
    T(`Clock ${d > 0 ? 'forwards' : 'backwards'}`, 'Wipe', (k) => ({ a: {}, b: { mask: cutBy(clock(d), k) } }), 'radial');
  }
  T('Flip sideways', 'Spin', (k) => swap(k, (q) => ({ sx: max(0.01, cos((q * PI) / 2)) })), 'turn card');
  T('Flip over', 'Spin', (k) => swap(k, (q) => ({ sy: max(0.01, cos((q * PI) / 2)) })), 'turn card');
  T('Squeeze sideways', 'Stretch', (k) => swap(k, (q) => ({ sx: max(0.01, 1 - q * q), sy: 1 + q * 0.5 })));
  T('Squeeze flat', 'Stretch', (k) => swap(k, (q) => ({ sy: max(0.01, 1 - q * q), sx: 1 + q * 0.5 })));
  T('Stretch wide', 'Stretch', (k) => swap(k, (q) => ({ sx: 1 + q * q * 4, blur: 25 * q })));
  T('Stretch tall', 'Stretch', (k) => swap(k, (q) => ({ sy: 1 + q * q * 4, blur: 25 * q })));
  for (const [n, m] of Object.entries(SHAPES)) {
    T(`${n} opens`, 'Shape', (k) => ({ a: {}, b: { mask: cutBy(m, io(k)) } }), 'reveal iris');
    T(`${n} closes`, 'Shape', (k) => ({ a: { mask: cutBy(m, 1 - io(k)) }, b: {}, top: 'a' }), 'iris');
  }
  T('Doors open', 'Wipe', (k) => ({ a: {}, b: { mask: cutBy(doors(false), io(k)) } }), 'curtain');
  T('Doors close', 'Wipe', (k) => ({ a: { mask: cutBy(doors(false), 1 - io(k)) }, b: {}, top: 'a' }), 'curtain');
  T('Letterbox opens', 'Wipe', (k) => ({ a: {}, b: { mask: cutBy(doors(true), io(k)) } }), 'curtain');
  T('Letterbox closes', 'Wipe', (k) => ({ a: { mask: cutBy(doors(true), 1 - io(k)) }, b: {}, top: 'a' }), 'curtain');
  T('Blinds', 'Blocks', (k) => ({ a: {}, b: { mask: cutBy(blinds(8, false), k) } }), 'bars');
  T('Tall blinds', 'Blocks', (k) => ({ a: {}, b: { mask: cutBy(blinds(10, true), k) } }), 'bars');
  T('Checkerboard', 'Blocks', (k) => ({ a: {}, b: { mask: cutBy(checker, k) } }), 'squares');
  T('Random blocks', 'Blocks', (k) => ({ a: {}, b: { mask: cutBy(blocks, k) } }), 'squares pixels');
  T('Pixel sweep', 'Blocks', (k) => ({ a: {}, b: { mask: cutBy(sweep, k) } }), 'squares');
  T('Ripple blocks', 'Blocks', (k) => ({ a: {}, b: { mask: cutBy(ripple, k) } }), 'squares circle');
  T('Windmill', 'Wipe', (k) => ({ a: {}, b: { mask: cutBy(clock(1, 4), k) } }), 'radial fan');
  const quake = (q, k, p) => ({ dx: p * q * sin(k * 60), dy: p * q * cos(k * 47), rot: p * q * 0.6 * sin(k * 39), s: 1 + q * 0.15 });
  T('Shake', 'Shake', (k) => swap(k, (q) => quake(q, k, 0.06)));
  T('Hard shake', 'Shake', (k) => swap(k, (q) => ({ ...quake(q, k, 0.16), blur: 15 * q })), 'earthquake');
  T('Shake and zoom', 'Shake', (k) => swap(k, (q) => ({ ...quake(q, k, 0.07), s: 1 + q * q * 1.2 })), 'impact');
  T('Shake dissolve', 'Shake', (k) => { const m = quake(sin(k * PI), k, 0.05); return { a: { ...m, alpha: min(1, 2 - 2 * k) }, b: { ...m, alpha: k } }; });
  const calm = (k) => clamp(min(k, 1 - k) * 10); // no jump at either end
  T('Glitch', 'Shake', (k) => { const f = floor(k * 10), q = calm(k), m = { dx: (rnd(f) - 0.5) * 0.25 * q, sx: 1 + (rnd(f + 3) - 0.5) * 0.3 * q }; return { a: m, b: { ...m, mask: cutBy(blocks, clamp(k * 1.2 - 0.1)) } }; }, 'digital');
  T('Glitch jump', 'Shake', (k) => { const f = floor(k * 8), q = calm(k), m = { dx: (rnd(f) - 0.5) * 0.4 * q, dy: (rnd(f + 7) - 0.5) * 0.2 * q }; return rnd(f + 21) * 0.5 + 0.25 > k ? { a: m, b: null } : { a: null, b: m }; }, 'digital');

  /* ---------- Using them ---------- */
  const index = (list) => Object.fromEntries(list.map((x) => [x.id, x]));
  const anims = index(ANIMS), loops = index(LOOPS), trans = index(TRANS);
  const OLD = { slide: 'slide-from-bottom', side: 'slide-from-left', zoom: 'zoom-in' }; // names from 0.1

  /** Fills in a mod's missing parts. */
  const full = (m) => ({
    alpha: m.alpha ?? 1, dx: m.dx || 0, dy: m.dy || 0, rot: m.rot || 0, skew: m.skew || 0, blur: m.blur || 0,
    sx: (m.sx ?? 1) * (m.s ?? 1), sy: (m.sy ?? 1) * (m.s ?? 1), masks: m.mask ? [m.mask] : [],
  });
  const join = (p, m) => {
    const q = full(m);
    return { alpha: p.alpha * q.alpha, dx: p.dx + q.dx, dy: p.dy + q.dy, rot: p.rot + q.rot, skew: p.skew + q.skew,
      blur: p.blur + q.blur, sx: p.sx * q.sx, sy: p.sy * q.sy, masks: p.masks.concat(q.masks) };
  };

  /** Everything a clip's own animations do to it at time t. */
  function forClip(c, t, skipIn, skipOut) {
    let m = full({});
    const loop = loops[c.animLoop];
    if (loop) m = join(m, loop.f(max(0, t - c.start), c.animPower, clamp((t - c.start) / c.dur), c.animStop));
    const both = c.animIn !== 'none' && c.animOut !== 'none';
    const d = min(c.animDur, both ? c.dur / 2 : c.dur);
    const a = anims[OLD[c.animIn] || c.animIn], b = anims[OLD[c.animOut] || c.animOut];
    const ka = (t - c.start) / d, kb = (c.start + c.dur - t) / d;
    if (a && !skipIn && ka < 1) m = join(m, a.f(clamp(ka)));
    if (b && !skipOut && kb < 1) m = join(m, b.f(clamp(kb)));
    return m;
  }

  /** Applies a mod around the current origin. Returns the blur in project pixels. */
  function apply(ctx, m, W, H, w, h) {
    ctx.globalAlpha *= clamp(m.alpha);
    ctx.translate(m.dx * W, m.dy * H);
    ctx.rotate(m.rot);
    ctx.transform(1, 0, m.skew, 1, 0, 0);
    ctx.scale(m.sx, m.sy);
    for (const mask of m.masks) {
      const P = new Path2D();
      mask(P, w, h);
      ctx.clip(P);
    }
    return m.blur;
  }

  /* ---------- Tiles ---------- */
  let two = null;
  function pictures() {
    if (two) return two;
    const a = HC.fx.samplePicture().pic;
    const b = document.createElement('canvas');
    b.width = a.width;
    b.height = a.height;
    const g = b.getContext('2d');
    g.filter = 'hue-rotate(165deg) saturate(.9)';
    g.translate(b.width, 0);
    g.scale(-1, 1);
    g.drawImage(a, 0, 0);
    return (two = [a, b]);
  }
  function put(ctx, pic, mod, W, H, size = 1) {
    if (!mod) return;
    const m = full(mod), w = W * size, h = H * size;
    ctx.save();
    ctx.translate(W / 2, H / 2);
    const blur = apply(ctx, m, W, H, w, h);
    if (blur > 0.5) ctx.filter = `blur(${(blur * H) / 1080}px)`;
    if (mod.fx) pic = HC.fx.process(pic, [pic.width, pic.height], [0, 0, 1, 1], Math.round(w), Math.round(h), HC.fx.named(mod.fx), 0.5, null);
    ctx.drawImage(pic, -w / 2, -h / 2, w, h);
    ctx.restore();
  }
  const wipeClean = (ctx) => {
    const { width: W, height: H } = ctx.canvas;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#0b1014';
    ctx.fillRect(0, 0, W, H);
    return [W, H];
  };
  const paint = {
    in: (a) => (ctx, t) => { const [W, H] = wipeClean(ctx); put(ctx, pictures()[0], a.f(clamp((t % 1.8) / 0.9)), W, H, 0.72); },
    out: (a) => (ctx, t) => { const [W, H] = wipeClean(ctx); put(ctx, pictures()[0], a.f(clamp((1.5 - (t % 1.8)) / 0.9)), W, H, 0.72); },
    loop: (a) => (ctx, t) => { const [W, H] = wipeClean(ctx); put(ctx, pictures()[0], a.f(t % 6, 0.6, (t % 3) / 3), W, H, 0.72); },
    trans: (x) => (ctx, t) => {
      const [W, H] = wipeClean(ctx), [a, b] = pictures();
      const r = x.f(clamp(((t % 2.2) - 0.5) / 1.1));
      const both = [[a, r.a], [b, r.b]];
      if (r.top === 'a') both.reverse();
      for (const [pic, m] of both) for (const one of [m].flat()) put(ctx, pic, one, W, H);
      if (r.paint) { ctx.save(); r.paint(ctx, W, H); ctx.restore(); }
      if (r.over) { ctx.globalAlpha = r.over[1]; ctx.fillStyle = r.over[0]; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
    },
  };

  HC.motion = { ANIMS, LOOPS, TRANS, anims, loops, trans, full, forClip, apply, paint };
})(globalThis.HC);
