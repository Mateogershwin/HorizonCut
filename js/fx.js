/* HorizonCut: effects. Each one is a small function of (picture, amount, time), with no
 * hidden state, so preview and export always match. To add one, add an entry to LIST. */
(function (HC) {
  'use strict';

  const make = () => document.createElement('canvas').getContext('2d');
  let cur, next, tmp, tmp2; // the picture so far, the one being drawn, and two to work on
  // A few sets, one per size. Resizing one set back and forth between the tiles and the preview is slow.
  const sets = [];
  function useSet() {
    let i = sets.findIndex((s) => s.w === w && s.h === h);
    if (i < 0) i = sets.length < 3 ? sets.push({ all: [make(), make(), make(), make()] }) - 1 : 2;
    const [s] = sets.splice(i, 1);
    sets.unshift(s); // newest first
    s.w = w;
    s.h = h;
    [cur, next, tmp, tmp2] = s.all;
  }
  let w = 0, h = 0, u = 0, mask = null; // u: short side in px

  function reset(g) {
    if (g.canvas.width !== w || g.canvas.height !== h) {
      g.canvas.width = w;
      g.canvas.height = h;
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    g.filter = 'none';
    g.imageSmoothingEnabled = true;
    g.clearRect(0, 0, w, h);
    return g;
  }
  /** Runs `fn` on a clean canvas, which then becomes the picture. */
  function step(fn) {
    fn(reset(next), cur.canvas);
    [cur, next] = [next, cur];
  }
  /** Keeps see-through parts of the picture see-through. */
  function keepShape(g, pic) {
    g.globalAlpha = 1;
    g.filter = 'none';
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(pic, 0, 0);
    g.globalCompositeOperation = 'source-over';
  }
  function tinted(pic, color) {
    const g = reset(tmp);
    g.drawImage(pic, 0, 0);
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = color;
    g.fillRect(0, 0, w, h);
    keepShape(g, pic);
    return g.canvas;
  }
  function split(g, pic, d) {
    g.globalCompositeOperation = 'lighter';
    g.drawImage(tinted(pic, '#f00'), -d, 0);
    g.drawImage(tinted(pic, '#0f0'), 0, 0);
    g.drawImage(tinted(pic, '#00f'), d, 0);
    g.globalCompositeOperation = 'source-over';
  }
  /** Averages several shifted copies. The first is unshifted, so edges stay solid. */
  function smear(g, pic, n, place) {
    for (let i = 0; i < n; i++) {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1 / (i + 1);
      g.translate(w / 2, h / 2);
      place(g, i / (n - 1));
      g.drawImage(pic, -w / 2, -h / 2);
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
  }
  /** A blurred copy that only shows where `gradient` is solid. */
  function softPart(pic, amount, gradient) {
    const g = reset(tmp);
    g.drawImage(pic, 0, 0);
    g.filter = `blur(${amount * u * 0.05 + 0.5}px)`;
    g.drawImage(pic, 0, 0);
    g.filter = 'none';
    g.globalCompositeOperation = 'destination-in';
    g.fillStyle = gradient;
    g.fillRect(0, 0, w, h);
    return g.canvas;
  }
  function person(pic, g = reset(tmp)) {
    g.drawImage(mask.canvas, mask.x, mask.y, mask.w, mask.h, 0, 0, w, h);
    g.globalCompositeOperation = 'source-in';
    g.drawImage(pic, 0, 0);
    return g.canvas;
  }
  const rnd = (n) => { const x = Math.sin(n * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };

  let grain = null;
  function grainTile() {
    if (grain) return grain;
    const g = make();
    g.canvas.width = g.canvas.height = 256;
    const d = g.createImageData(256, 256);
    for (let i = 0; i < d.data.length; i += 4) {
      d.data[i] = d.data[i + 1] = d.data[i + 2] = rnd(i) * 255;
      d.data[i + 3] = 255;
    }
    g.putImageData(d, 0, 0);
    return (grain = g.canvas);
  }
  function vignette(g, amt) {
    const v = g.createRadialGradient(w / 2, h / 2, u * 0.25, w / 2, h / 2, Math.hypot(w, h) / 2);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, `rgba(0,0,0,${amt})`);
    g.fillStyle = v;
    g.fillRect(0, 0, w, h);
  }

  /** Same as rnd(i) particles drifting round and round. fn(x, y, i) gets positions in shares. */
  function drift(n, t, speed, fn) {
    for (let i = 0; i < n; i++) {
      const v = speed * (0.6 + 0.8 * rnd(i + 200));
      fn(rnd(i + 1), (((rnd(i + 100) + t * v) % 1) + 1) % 1, i);
    }
  }
  const HEART = new Path2D('M0 38C-30 14-42-2-42-19-42-33-31-42-19-42-11-42-4-38 0-31 4-38 11-42 19-42 31-42 42-33 42-19 42-2 30 14 0 38z');
  const TWINKLE = new Path2D('M0-50C4-10 10-4 50 0 10 4 4 10 0 50-4 10-10 4-50 0-10-4-4-10 0-50z');
  function stamp(g, path, x, y, size, rot = 0) {
    g.save();
    g.translate(x, y);
    g.rotate(rot);
    g.scale(size / 100, size / 100);
    g.fill(path);
    g.restore();
  }
  const base = (fn) => (a, t) => step((g, pic) => { g.drawImage(pic, 0, 0); fn(g, a, t, pic); keepShape(g, pic); });
  const tone = (g, color, mode, alpha = 1) => {
    g.globalCompositeOperation = mode;
    g.globalAlpha = alpha;
    g.fillStyle = color;
    g.fillRect(0, 0, w, h);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
  };

  /* ---------- Gold ---------- */
  const tmp3 = make(), tmp4 = make();
  /** The picture recast in polished gold, on tmp3. Light and shade come from the picture itself. */
  function golden(pic, t) {
    const d = Math.max(1, u * 0.0035);
    const edge = reset(tmp4); // a grey relief: raised edges catch the light
    edge.filter = 'grayscale(1)';
    edge.drawImage(pic, 0, 0);
    edge.filter = 'grayscale(1) invert(1)';
    edge.globalAlpha = 0.5;
    edge.drawImage(pic, d, d);
    const g = reset(tmp3);
    g.filter = 'grayscale(1) contrast(1.25) brightness(1.02)';
    g.drawImage(pic, 0, 0);
    g.filter = 'contrast(2.6)';
    g.globalCompositeOperation = 'overlay';
    g.drawImage(edge.canvas, 0, 0);
    g.filter = 'none';
    tone(g, '#f2a324', 'multiply');
    tone(g, '#421c02', 'screen');
    g.globalCompositeOperation = 'overlay';
    g.globalAlpha = 0.4;
    g.drawImage(g.canvas, 0, 0);
    // Only the brightest parts go pale, the way metal shines.
    const shine = reset(tmp4);
    shine.filter = 'grayscale(1) brightness(.72) contrast(3.2)';
    shine.drawImage(pic, 0, 0);
    shine.filter = 'none';
    tone(shine, '#ffe9a8', 'multiply');
    g.globalCompositeOperation = 'screen';
    g.globalAlpha = 0.42;
    g.drawImage(shine.canvas, 0, 0);
    // A band of light that slides across, as it does on real metal.
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'soft-light';
    const x = (((t * 0.35) % 1.6) - 0.3) * w, s = w * 0.22;
    const l = g.createLinearGradient(x - s, 0, x + s, h * 0.5);
    l.addColorStop(0, 'rgba(255,255,255,0)');
    l.addColorStop(0.5, 'rgba(255,250,220,.95)');
    l.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = l;
    g.fillRect(0, 0, w, h);
    keepShape(g, pic);
    return g;
  }
  /** An uneven, creeping patch around (x, y). */
  function patch(x, y, r, t) {
    const P = new Path2D();
    for (let i = 0; i <= 72; i++) {
      const a = (i / 72) * 2 * Math.PI;
      const q = r * (1 + 0.1 * Math.sin(a * 3 + 1 + t * 0.6) + 0.07 * Math.sin(a * 7 + 2) + 0.035 * Math.sin(a * 17 + t));
      P[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * q, y + Math.sin(a) * q);
    }
    P.closePath();
    return P;
  }
  const goldTime = (a) => 0.4 + a * 5.2; // seconds for the gold to cover everything
  /** Gold spreading from `at`. With `only`, it stays on the person. */
  const midas = (only) => (a, t, at) => step((g, pic) => {
    g.drawImage(pic, 0, 0);
    const [x, y] = [(at ? at.x : 0.5) * w, (at ? at.y : 0.5) * h];
    const far = Math.hypot(Math.max(x, w - x), Math.max(y, h - y)) * 1.3;
    const k = Math.min(1, Math.max(0, t / goldTime(a)));
    const r = far * k * k * (3 - 2 * k);
    if (r < 1) return;
    const gold = golden(pic, t);
    const P = patch(x, y, r, t);
    const onlyPerson = (c) => {
      if (!only) return;
      c.globalCompositeOperation = 'destination-in';
      c.drawImage(mask.canvas, mask.x, mask.y, mask.w, mask.h, 0, 0, w, h);
      c.globalCompositeOperation = 'source-over';
    };
    if (k < 1) {
      gold.globalCompositeOperation = 'destination-in';
      gold.filter = `blur(${u * 0.006}px)`;
      gold.fillStyle = '#000'; // solid, or the last gradient would thin the gold out
      gold.fill(P);
      gold.filter = 'none';
      gold.globalCompositeOperation = 'source-over';
    }
    onlyPerson(gold);
    g.drawImage(gold.canvas, 0, 0);
    const f = Math.floor(t * 10);
    if (k < 1) { // the glowing edge, with sparks thrown off it
      const e = reset(tmp4);
      e.lineJoin = 'round';
      for (const [width, blur, color] of [[0.05, 0.025, '#ff9d1f'], [0.016, 0.006, '#fff0b0']]) {
        e.filter = `blur(${u * blur}px)`;
        e.lineWidth = u * width;
        e.strokeStyle = color;
        e.stroke(P);
      }
      e.filter = 'none';
      e.fillStyle = '#fff3c4';
      for (let i = 0; i < 34; i++) {
        const life = t * 1.8 + rnd(i) * 2, n = Math.floor(life), q = life - n;
        const dir = rnd(i * 7 + n) * 6.283, away = r * (0.97 + 0.03 * rnd(i)) + u * 0.12 * q;
        stamp(e, TWINKLE, x + Math.cos(dir) * away, y + Math.sin(dir) * away - u * 0.05 * q, u * 0.075 * Math.sin(q * Math.PI) * (0.4 + rnd(i + 3)));
      }
      onlyPerson(e);
      g.globalCompositeOperation = 'lighter';
      g.drawImage(e.canvas, 0, 0);
    } else { // settled: the odd glint
      const e = reset(tmp4);
      e.fillStyle = '#fffbe6';
      for (let i = 0; i < 9; i++) {
        const life = t * 0.8 + rnd(i) * 3, n = Math.floor(life);
        stamp(e, TWINKLE, rnd(i * 5 + n) * w, rnd(i * 9 + n * 3) * h, u * 0.1 * Math.sin((life - n) * Math.PI) * (0.4 + rnd(i + 7)));
      }
      onlyPerson(e);
      g.globalCompositeOperation = 'lighter';
      g.drawImage(e.canvas, 0, 0);
    }
    keepShape(g, pic);
  });
  const secs = (a) => goldTime(a).toFixed(1) + 's';

  // Applied in this order. `person: true` needs the AI mask.
  const LIST = [
    { id: 'aiblur', name: 'Blur background', group: 'AI', person: true, run: (a) => step((g, pic) => {
      g.drawImage(pic, 0, 0);
      g.filter = `blur(${u * (0.005 + a * 0.05)}px)`;
      g.drawImage(pic, 0, 0);
      g.filter = 'none';
      g.drawImage(person(pic), 0, 0);
    }) },
    // `touch`: spreads over time from a point the person can choose; the amount is how long it takes.
    { id: 'aimidas', name: 'Golden person', group: 'AI', person: true, touch: true, def: 0.3, fmt: secs, run: midas(true) },
    { id: 'aipop', name: 'Colour pop', group: 'AI', person: true, run: (a) => step((g, pic) => {
      g.filter = `grayscale(${a}) brightness(${1 - a * 0.15})`;
      g.drawImage(pic, 0, 0);
      g.filter = 'none';
      g.drawImage(person(pic), 0, 0);
    }) },
    { id: 'aispot', name: 'Spotlight', group: 'AI', person: true, run: (a) => step((g, pic) => {
      g.filter = `brightness(${1 - a * 0.85})`;
      g.drawImage(pic, 0, 0);
      g.filter = 'none';
      g.drawImage(person(pic), 0, 0);
    }) },
    { id: 'aineon', name: 'Neon outline', group: 'AI', person: true, run: (a, t) => step((g, pic) => {
      g.drawImage(pic, 0, 0);
      const glow = reset(tmp2);
      glow.drawImage(mask.canvas, mask.x, mask.y, mask.w, mask.h, 0, 0, w, h);
      glow.globalCompositeOperation = 'source-in';
      glow.fillStyle = `hsl(${(20 + t * 40) % 360} 100% 62%)`;
      glow.fillRect(0, 0, w, h);
      for (const r of [0.035, 0.012, 0.012]) {
        g.filter = `blur(${u * r * (0.4 + a)}px)`;
        g.drawImage(glow.canvas, 0, 0);
      }
      keepShape(g, pic);
      g.drawImage(person(pic), 0, 0);
    }) },

    { id: 'midas', name: 'Midas touch', group: 'Trending', touch: true, def: 0.3, fmt: secs, run: midas(false) },
    { id: 'gold', name: 'Solid gold', group: 'Trending', run: (a, t) => step((g, pic) => {
      g.drawImage(pic, 0, 0);
      if (a <= 0) return;
      const gold = golden(pic, t);
      g.globalAlpha = Math.min(1, a * 1.6);
      g.drawImage(gold.canvas, 0, 0);
    }) },
    { id: 'neonedge', name: 'Neon edges', group: 'Trending', run: (a, t) => step((g, pic) => {
      const e = reset(tmp2), d = Math.max(1, u * 0.004);
      e.filter = 'grayscale(1)';
      e.drawImage(pic, 0, 0);
      e.globalCompositeOperation = 'difference';
      e.drawImage(pic, d, d);
      e.filter = 'none';
      e.globalCompositeOperation = 'color-dodge'; // lifts faint edges
      e.fillStyle = '#c8c8c8';
      e.fillRect(0, 0, w, h);
      const c = e.createLinearGradient(0, 0, w, h);
      for (const i of [0, 0.5, 1]) c.addColorStop(i, `hsl(${(t * 60 + i * 200) % 360} 100% 60%)`);
      e.globalCompositeOperation = 'multiply';
      e.fillStyle = c;
      e.fillRect(0, 0, w, h);
      g.filter = `brightness(${1 - a * 0.9})`;
      g.drawImage(pic, 0, 0);
      g.globalCompositeOperation = 'lighter';
      g.filter = `blur(${u * 0.008}px)`;
      g.drawImage(e.canvas, 0, 0);
      g.filter = 'none';
      g.drawImage(e.canvas, 0, 0);
      keepShape(g, pic);
    }) },
    { id: 'echo', name: 'Echo', group: 'Trending', run: (a, t) => step((g, pic) => {
      g.drawImage(pic, 0, 0);
      for (let i = 5; i > 0; i--) {
        const z = 1 + i * a * 0.12 * (0.8 + 0.2 * Math.sin(t * 4));
        g.globalAlpha = 0.28;
        g.drawImage(pic, (w - w * z) / 2, (h - h * z) / 2, w * z, h * z);
      }
      g.globalAlpha = 0.75;
      g.drawImage(pic, 0, 0);
    }) },
    { id: 'duotone', name: 'Two colours', group: 'Trending', run: (a, t) => step((g, pic) => {
      g.drawImage(pic, 0, 0);
      const d = reset(tmp2);
      d.filter = 'grayscale(1) contrast(1.25)';
      d.drawImage(pic, 0, 0);
      d.filter = 'none';
      tone(d, '#ff7ab8', 'multiply');
      tone(d, '#2b1f8f', 'screen');
      keepShape(d, pic);
      g.globalAlpha = a < 0.5 ? a * 2 : 1;
      g.drawImage(d.canvas, 0, 0);
    }) },
    { id: 'rainbow', name: 'Rainbow', group: 'Trending', run: (a, t) => step((g, pic) => {
      g.filter = `hue-rotate(${(t * 40 + a * 300) % 360}deg) saturate(${1 + a})`;
      g.drawImage(pic, 0, 0);
    }) },
    { id: 'comic', name: 'Comic', group: 'Trending', run: (a) => step((g, pic) => {
      g.filter = `contrast(${1 + a * 1.4}) saturate(${1 + a * 1.6})`;
      g.drawImage(pic, 0, 0);
      g.filter = 'none';
      const s = Math.max(4, u / 90);
      g.globalCompositeOperation = 'multiply';
      g.globalAlpha = a * 0.6;
      g.fillStyle = '#444';
      g.beginPath();
      for (let y = 0, r = 0; y < h + s; y += s, r++) for (let x = r % 2 ? s / 2 : 0; x < w + s; x += s) { g.moveTo(x + s * 0.24, y); g.arc(x, y, s * 0.24, 0, 7); }
      g.fill();
      keepShape(g, pic);
    }) },
    { id: 'wave', name: 'Wavy', group: 'Trending', run: (a, t) => step((g, pic) => {
      const n = Math.min(h, 120), s = h / n;
      g.drawImage(pic, 0, 0);
      for (let i = 0; i < n; i++) g.drawImage(pic, 0, i * s, w, s, Math.sin(i * 0.16 + t * 4) * a * w * 0.04, i * s, w, s + 0.6);
    }) },
    { id: 'kaleido', name: 'Kaleidoscope', group: 'Trending', fixed: true, run: () => step((g, pic) => {
      for (const [x, y] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
        g.setTransform(x, 0, 0, y, w / 2, h / 2);
        g.drawImage(pic, w * 0.25, h * 0.25, w / 2, h / 2, 0, 0, w / 2, h / 2);
      }
      g.setTransform(1, 0, 0, 1, 0, 0);
    }) },
    { id: 'four', name: 'Four screens', group: 'Trending', fixed: true, run: () => step((g, pic) => {
      ['none', 'saturate(2)', 'grayscale(1)', 'hue-rotate(160deg)'].forEach((f, i) => {
        g.filter = f;
        g.drawImage(pic, ((i % 2) * w) / 2, (i > 1 ? h : 0) / 2, w / 2, h / 2);
      });
    }) },
    { id: 'three', name: 'Three screens', group: 'Trending', fixed: true, run: () => step((g, pic) => {
      for (let i = 0; i < 3; i++) g.drawImage(pic, 0, h / 3, w, h / 3, 0, (i * h) / 3, w, h / 3);
    }) },
    { id: 'hearts', name: 'Floating hearts', group: 'Trending', run: base((g, a, t) => {
      g.shadowColor = 'rgba(0,0,0,.25)';
      g.shadowBlur = u * 0.01;
      drift(Math.round(8 + a * 26), t, -0.16, (x, y, i) => {
        g.fillStyle = ['#ff4f7b', '#ff86a8', '#e8274f'][i % 3];
        g.globalAlpha = Math.min(1, y * 4) * 0.95;
        stamp(g, HEART, (x + 0.03 * Math.sin(t * 2 + i)) * w, (y * 1.2 - 0.1) * h, u * (0.05 + 0.07 * rnd(i + 40)), 0.3 * Math.sin(t * 2 + i));
      });
      g.shadowColor = 'transparent';
    }) },
    { id: 'sparkle', name: 'Sparkles', group: 'Trending', run: base((g, a, t) => {
      g.fillStyle = '#fff8d8';
      for (let i = 0; i < 10 + a * 40; i++) {
        const life = t * 0.9 + rnd(i) * 3, n = Math.floor(life), q = Math.sin((life - n) * Math.PI);
        stamp(g, TWINKLE, rnd(i * 5 + n) * w, rnd(i * 9 + n * 3) * h, u * 0.12 * q * (0.4 + rnd(i + 7)));
      }
    }) },
    { id: 'confetti', name: 'Confetti', group: 'Trending', run: base((g, a, t) => drift(Math.round(30 + a * 120), t, 0.35, (x, y, i) => {
      g.save();
      g.translate((x + 0.03 * Math.sin(t * 3 + i)) * w, (y * 1.1 - 0.05) * h);
      g.rotate(t * 3 * (rnd(i) - 0.5) + i);
      g.scale(1, Math.cos(t * 6 + i));
      g.fillStyle = ['#ff5a5f', '#ffc93c', '#3ecf74', '#4aa8ff', '#c06bff'][i % 5];
      g.fillRect(-u * 0.02, -u * 0.012, u * 0.04, u * 0.024);
      g.restore();
    })) },
    { id: 'snow', name: 'Snow', group: 'Trending', run: base((g, a, t) => {
      g.fillStyle = '#fff';
      drift(Math.round(40 + a * 160), t, 0.14, (x, y, i) => {
        g.globalAlpha = 0.5 + 0.5 * rnd(i + 3);
        g.beginPath();
        g.arc((x + 0.02 * Math.sin(t + i)) * w, y * h, u * (0.003 + 0.011 * rnd(i + 60)), 0, 7);
        g.fill();
      });
    }) },
    { id: 'bokeh', name: 'Party lights', group: 'Trending', run: base((g, a, t) => {
      g.globalCompositeOperation = 'screen';
      drift(Math.round(10 + a * 24), t, -0.03, (x, y, i) => {
        g.fillStyle = `hsl(${[35, 320, 200, 50][i % 4]} 100% 65%)`;
        g.globalAlpha = 0.35 * (0.6 + 0.4 * Math.sin(t * 1.5 + i));
        g.beginPath();
        g.arc(x * w, y * h, u * (0.03 + 0.08 * rnd(i + 20)), 0, 7);
        g.fill();
      });
    }) },
    { id: 'beatflash', name: 'Beat flash', group: 'Trending', run: base((g, a, t) => tone(g, '#fff', 'source-over', a * Math.exp(-7 * (t % 1)))) },
    { id: 'cinema', name: 'Cinema', group: 'Trending', run: (a) => step((g, pic) => {
      g.filter = `contrast(${1 + a * 0.2}) saturate(${1 - a * 0.15})`;
      g.drawImage(pic, 0, 0);
      g.filter = 'none';
      tone(g, '#ff9a4a', 'soft-light', a * 0.35);
      tone(g, '#0a3a52', 'lighten', a * 0.35);
      g.fillStyle = '#000';
      const bar = h * 0.24 * a;
      g.fillRect(0, 0, w, bar);
      g.fillRect(0, h - bar, w, bar);
    }) },
    { id: 'nightvision', name: 'Night vision', group: 'Trending', run: (a, t) => step((g, pic) => {
      g.filter = `grayscale(${a}) brightness(${1 + a * 0.5}) contrast(1.2)`;
      g.drawImage(pic, 0, 0);
      g.filter = 'none';
      tone(g, '#4dff6a', 'multiply', a);
      const f = Math.floor(t * 15);
      g.globalCompositeOperation = 'overlay';
      g.globalAlpha = a * 0.5;
      for (let x = -rnd(f) * 256; x < w; x += 256) for (let y = -rnd(f + 5) * 256; y < h; y += 256) g.drawImage(grainTile(), x, y);
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      vignette(g, a);
      keepShape(g, pic);
    }) },
    { id: 'rec', name: 'Recording', group: 'Trending', fixed: true, run: base((g, a, t) => {
      const m = u * 0.06, l = u * 0.1;
      g.strokeStyle = '#fff';
      g.lineWidth = Math.max(1, u * 0.006);
      g.beginPath();
      for (const [x, y, sx, sy] of [[m, m, 1, 1], [w - m, m, -1, 1], [m, h - m, 1, -1], [w - m, h - m, -1, -1]]) {
        g.moveTo(x + sx * l, y);
        g.lineTo(x, y);
        g.lineTo(x, y + sy * l);
      }
      g.stroke();
      g.font = `600 ${u * 0.055}px Courier New, monospace`;
      g.textBaseline = 'middle';
      g.fillStyle = '#ff3b3b';
      if (t % 1 < 0.6) { g.beginPath(); g.arc(m * 2, m * 2.1, u * 0.02, 0, 7); g.fill(); }
      g.fillStyle = '#fff';
      g.fillText('REC', m * 2 + u * 0.04, m * 2.1);
      const s = Math.floor(t);
      g.textAlign = 'right';
      g.fillText(`00:${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`, w - m * 1.7, m * 2.1);
      g.textAlign = 'left';
    }) },
    { id: 'polaroid', name: 'Instant photo', group: 'Trending', fixed: true, run: () => step((g, pic) => {
      const b = u * 0.05, foot = u * 0.17, k = Math.max((w - 2 * b) / w, (h - b - foot) / h);
      g.fillStyle = '#fbf8f0';
      g.fillRect(0, 0, w, h);
      g.save();
      g.beginPath();
      g.rect(b, b, w - 2 * b, h - b - foot);
      g.clip();
      g.filter = 'contrast(.92) sepia(.18) saturate(1.15)';
      g.drawImage(pic, (w - w * k) / 2, b + (h - b - foot - h * k) / 2, w * k, h * k);
      g.restore();
    }) },

    { id: 'blur', name: 'Soft blur', group: 'Blur', run: (a) => step((g, pic) => {
      g.drawImage(pic, 0, 0);
      g.filter = `blur(${a * u * 0.06}px)`;
      g.drawImage(pic, 0, 0);
    }) },
    { id: 'zoomblur', name: 'Zoom blur', group: 'Blur', run: (a) => step((g, pic) =>
      smear(g, pic, 16, (c, k) => c.scale(1 + k * a * 0.4, 1 + k * a * 0.4))) },
    { id: 'motionblur', name: 'Speed blur', group: 'Blur', run: (a) => step((g, pic) =>
      smear(g, pic, 16, (c, k) => c.translate((k ? k - 0.5 : 0) * a * w * 0.22, 0))) },
    { id: 'spinblur', name: 'Spin blur', group: 'Blur', run: (a) => step((g, pic) =>
      smear(g, pic, 16, (c, k) => c.rotate((k ? k - 0.5 : 0) * a * 0.4))) },
    { id: 'edgeblur', name: 'Edge blur', group: 'Blur', run: (a) => step((g, pic) => {
      const m = g.createRadialGradient(w / 2, h / 2, u * 0.22, w / 2, h / 2, u * 0.62);
      m.addColorStop(0, 'rgba(0,0,0,0)');
      m.addColorStop(1, '#000');
      g.drawImage(pic, 0, 0);
      g.drawImage(softPart(pic, a, m), 0, 0);
    }) },
    { id: 'tilt', name: 'Miniature', group: 'Blur', run: (a) => step((g, pic) => {
      const m = g.createLinearGradient(0, 0, 0, h);
      m.addColorStop(0, '#000');
      m.addColorStop(0.42, 'rgba(0,0,0,0)');
      m.addColorStop(0.62, 'rgba(0,0,0,0)');
      m.addColorStop(1, '#000');
      g.filter = 'saturate(1.25)';
      g.drawImage(pic, 0, 0);
      g.filter = 'none';
      g.drawImage(softPart(pic, a, m), 0, 0);
    }) },
    { id: 'dream', name: 'Dreamy glow', group: 'Blur', run: (a) => step((g, pic) => {
      g.drawImage(pic, 0, 0);
      g.globalCompositeOperation = 'screen';
      g.globalAlpha = a;
      g.filter = `blur(${u * 0.025}px) brightness(.9)`;
      g.drawImage(pic, 0, 0);
      keepShape(g, pic);
    }) },
    { id: 'pixel', name: 'Pixels', group: 'Blur', run: (a) => step((g, pic) => {
      const px = Math.max(2, u * (0.006 + a * 0.07));
      const cw = Math.max(1, Math.round(w / px)), ch = Math.max(1, Math.round(h / px));
      reset(tmp).drawImage(pic, 0, 0, cw, ch);
      g.imageSmoothingEnabled = false;
      g.drawImage(tmp.canvas, 0, 0, cw, ch, 0, 0, w, h);
    }) },

    { id: 'glitch', name: 'Glitch', group: 'Style', run: (a, t) => step((g, pic) => {
      const f = Math.floor(t * 12);
      const on = rnd(Math.floor(f / 4)) < 0.65;
      split(g, pic, on ? (rnd(f) - 0.3) * a * w * 0.05 : a * w * 0.004);
      if (!on) return;
      for (let i = 0; i < 6; i++) {
        const y = rnd(f * 7 + i) * h, sh = (0.02 + rnd(f * 3 + i) * 0.09) * h;
        g.drawImage(pic, 0, y, w, sh, (rnd(f + i * 13) - 0.5) * a * w * 0.25, y, w, sh);
      }
      keepShape(g, pic);
    }) },
    { id: 'rgb', name: 'Colour split', group: 'Style', run: (a, t) => step((g, pic) =>
      split(g, pic, a * w * 0.025 * (0.75 + 0.25 * Math.sin(t * 3)))) },
    { id: 'vhs', name: 'Old tape', group: 'Style', run: (a, t) => step((g, pic) => {
      split(g, pic, a * w * 0.008);
      const line = Math.max(2, Math.round(u / 180));
      g.fillStyle = `rgba(0,0,0,${0.35 * a})`;
      for (let y = 0; y < h; y += line * 2) g.fillRect(0, y, w, line);
      const y = ((t * 0.18) % 1.2 - 0.1) * h, bar = h * 0.07;
      g.drawImage(pic, 0, y, w, bar, a * w * 0.03, y, w, bar);
      g.fillStyle = `rgba(255,255,255,${0.16 * a})`;
      g.fillRect(0, y, w, bar);
      keepShape(g, pic);
    }) },
    { id: 'film', name: 'Old film', group: 'Style', run: (a, t) => step((g, pic) => {
      g.filter = `sepia(${a * 0.75}) contrast(${1 + a * 0.15})`;
      g.drawImage(pic, 0, 0);
      g.filter = 'none';
      const f = Math.floor(t * 15), z = 256 * Math.max(1, u / 540);
      g.globalCompositeOperation = 'overlay';
      g.globalAlpha = a * 0.55;
      for (let x = -rnd(f) * z; x < w; x += z) for (let y = -rnd(f + 5) * z; y < h; y += z) g.drawImage(grainTile(), x, y, z, z);
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      vignette(g, a * 0.7);
      keepShape(g, pic);
    }) },
    { id: 'leak', name: 'Light leak', group: 'Style', run: (a, t) => step((g, pic) => {
      g.drawImage(pic, 0, 0);
      g.globalCompositeOperation = 'screen';
      for (const [s, hue] of [[0.35, 18], [0.23, 45]]) {
        const x = (0.5 + 0.55 * Math.sin(t * s * 2 + hue)) * w;
        const l = g.createRadialGradient(x, 0, 0, x, 0, Math.max(w, h) * 0.7);
        l.addColorStop(0, `hsl(${hue} 100% 55% / ${a * 0.9})`);
        l.addColorStop(1, `hsl(${hue} 100% 50% / 0)`);
        g.fillStyle = l;
        g.fillRect(0, 0, w, h);
      }
      keepShape(g, pic);
    }) },
    { id: 'vignette', name: 'Dark edges', group: 'Style', run: (a) => step((g, pic) => {
      g.drawImage(pic, 0, 0);
      vignette(g, a);
      keepShape(g, pic);
    }) },
    { id: 'mirror', name: 'Mirror', group: 'Style', fixed: true, run: () => step((g, pic) => {
      g.drawImage(pic, 0, 0, w / 2, h, 0, 0, w / 2, h);
      g.translate(w, 0);
      g.scale(-1, 1);
      g.drawImage(pic, 0, 0, w / 2, h, 0, 0, w / 2, h);
    }) },

    { id: 'drift', name: 'Slow zoom', group: 'Motion', move: (m, a, t, dur) => { m.scale *= 1 + (a * 0.5 * t) / dur; } },
    { id: 'pulse', name: 'Beat', group: 'Motion', move: (m, a, t) => { m.scale *= 1 + a * 0.2 * Math.exp(-5 * (t % 0.6)); } },
    { id: 'shake', name: 'Shake', group: 'Motion', move: (m, a, t) => {
      m.scale *= 1 + a * 0.1;
      m.dx += a * 0.022 * Math.sin(t * 31) * Math.cos(t * 7);
      m.dy += a * 0.022 * Math.cos(t * 27) * Math.sin(t * 5 + 1);
      m.rot += a * 0.02 * Math.sin(t * 19);
    } },
    { id: 'sway', name: 'Sway', group: 'Motion', move: (m, a, t) => {
      m.scale *= 1 + a * 0.18;
      m.rot += a * 0.09 * Math.sin(t * 2);
    } },

    // Last, so everything above is cut out along with the person.
    { id: 'airemove', name: 'Remove background', group: 'AI', person: true, fixed: true, run: () => step((g, pic) => person(pic, g)) },
  ];
  const byId = Object.fromEntries(LIST.map((e) => [e.id, e]));

  /** Effects on a clip; with `local` (seconds into the clip), only those running then. */
  const active = (clip, local) => LIST.filter((e) => clip.fx && clip.fx[e.id] !== undefined && (local === undefined || HC.model.fxOn(clip, e.id, local))).map((e) => [e, clip.fx[e.id], (clip.fxAt && clip.fxAt[e.id] || { from: 0 }).from, clip.fxPoint && clip.fxPoint[e.id]]);
  /** [[id, amount]] -> what process() takes. Used by transitions. */
  const named = (list) => (list || []).map(([id, amount]) => [byId[id], amount]);
  const needsPerson = (clip, local) => active(clip, local).some(([e]) => e.person);

  /** `fx` is a list of [effect, amount, seconds into the clip when it starts, touch point].
   *  Draws `src` (cropped to `cut`, as shares of its size) at pw x ph with the effects applied. */
  function process(src, [sw, sh], cut, pw, ph, fx, t, maskCanvas) {
    w = pw;
    h = ph;
    u = Math.min(w, h);
    useSet();
    mask = maskCanvas && {
      canvas: maskCanvas, x: cut[0] * maskCanvas.width, y: cut[1] * maskCanvas.height,
      w: cut[2] * maskCanvas.width, h: cut[3] * maskCanvas.height,
    };
    reset(cur).drawImage(src, cut[0] * sw, cut[1] * sh, cut[2] * sw, cut[3] * sh, 0, 0, w, h);
    for (const [e, amount, from, point] of fx) if (e.run && (!e.person || mask)) e.run(amount, t - (from || 0), point);
    return cur.canvas;
  }

  /* ---------- Sample picture for the effect tiles ---------- */
  let sample = null;
  function samplePicture(k = 1) {
    if (k === 1 && sample) return sample;
    const W = 320, H = 180;
    const pic = make(), who = make();
    for (const g of [pic, who]) { g.canvas.width = W * k; g.canvas.height = H * k; g.scale(k, k); }
    const sky = pic.createLinearGradient(0, 0, 0, 112);
    ['#25406b', '#8a5b86', '#f08a5d', '#ffd08a'].forEach((c, i) => sky.addColorStop(i / 3, c));
    pic.fillStyle = sky;
    pic.fillRect(0, 0, W, 112);
    pic.fillStyle = '#fff1c9';
    pic.beginPath();
    pic.arc(232, 100, 20, 0, 7);
    pic.fill();
    pic.fillStyle = '#54426b';
    pic.beginPath();
    pic.moveTo(0, 112);
    [[40, 78], [78, 100], [120, 66], [170, 112]].forEach((p) => pic.lineTo(...p));
    pic.fill();
    pic.fillStyle = '#24506a';
    pic.fillRect(0, 112, W, 68);
    pic.fillStyle = '#ffcf8f';
    for (let i = 0; i < 14; i++) pic.fillRect(232 - 22 + rnd(i) * 30 - i, 115 + i * 4.6, 8 + rnd(i + 9) * 22, 1.6);
    const figure = (g, coat, hair) => {
      g.fillStyle = coat;
      g.beginPath();
      g.moveTo(92, 180);
      g.quadraticCurveTo(96, 108, 128, 102);
      g.lineTo(152, 102);
      g.quadraticCurveTo(184, 108, 188, 180);
      g.fill();
      g.fillStyle = hair;
      g.beginPath();
      g.ellipse(140, 78, 19, 24, 0, 0, 7);
      g.fill();
    };
    figure(pic, '#f2c230', '#33221f');
    figure(who, '#fff', '#fff');
    const made = { pic: pic.canvas, mask: who.canvas, W: W * k, H: H * k };
    if (k === 1) sample = made;
    return made;
  }

  /** Paints an effect's tile at time t. */
  function preview(ctx, id, t) {
    const s = samplePicture();
    const { width: W, height: H } = ctx.canvas;
    const e = byId[id];
    const a = 0.6;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const m = { dx: 0, dy: 0, rot: 0, scale: 1 };
    if (e.move) e.move(m, a, t % 3, 3);
    const out = process(s.pic, [s.W, s.H], [0, 0, 1, 1], W, H, e.touch ? [[e, 0.25, 0, { x: 0.44, y: 0.75 }]] : [[e, a]], e.touch ? t % 3 : t, s.mask);
    ctx.translate(W / 2 + m.dx * W, H / 2 + m.dy * H);
    ctx.rotate(m.rot);
    ctx.scale(m.scale, m.scale);
    ctx.drawImage(out, -W / 2, -H / 2);
  }

  /* ---------- Tiles, used on the home screen and in the editor ---------- */
  const tiles = new Set();
  const painters = new WeakMap();
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const run = (c, t) => { const p = painters.get(c); p.paint(c.getContext('2d'), t === undefined ? p.pose : t); };
  const seen = new IntersectionObserver((list) => {
    for (const i of list) {
      if (i.isIntersecting) { run(i.target); tiles.add(i.target); } else tiles.delete(i.target);
    }
  });
  /** A button with a small moving picture. `pose` is the moment to show when motion is off. */
  function pictureTile(name, paint, onClick, pose = 0.9) {
    const b = HC.el('button', 'fx-tile');
    const c = HC.el('canvas');
    c.width = 192;
    c.height = 108;
    painters.set(c, { paint, pose });
    b.append(c, HC.el('span', '', name));
    b.onclick = onClick;
    seen.observe(c);
    return b;
  }
  function tile(id, onClick) {
    const b = pictureTile(byId[id].name, (g, t) => preview(g, id, t), onClick);
    b.dataset.fx = id;
    return b;
  }
  let restUntil = 0;
  /** Holds the tiles still for a while, so they don't slow down what someone is doing. */
  const rest = (ms) => { restUntil = performance.now() + ms; };
  setInterval(() => {
    if (performance.now() < restUntil || still.matches || document.hidden || document.body.classList.contains('playing') || document.querySelector('dialog[open]')) return;
    const t = performance.now() / 1000;
    for (const c of [...tiles]) {
      tiles.delete(c);
      if (!c.isConnected) continue;
      tiles.add(c); // to the back, so slow computers get round to every tile in turn
      run(c, t);
      if (performance.now() / 1000 - t > 0.012) break;
    }
  }, 70);

  HC.fx = { LIST, GROUPS: ['Trending', 'AI', 'Blur', 'Style', 'Motion'], byId, active, named, needsPerson, process, tile, pictureTile, samplePicture, rest, DEFAULT: 0.5 };
})(globalThis.HC);
