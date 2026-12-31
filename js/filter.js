/* HorizonCut: canvas filters for browsers without them, which means Safari, so every iPhone and iPad.
 * Without this, blur, brightness and most effects would silently do nothing there.
 * Adds `filter` to 2D contexts: drawing goes to a spare canvas, is filtered, then lands in place. */
(function (root) {
  'use strict';
  const HC = (root.HC = root.HC || {});
  const P = CanvasRenderingContext2D.prototype;
  if ('filter' in P) return;
  HC.madeFilters = true;

  const states = new WeakMap(); // context -> {now, saved: []}
  const state = (g) => states.get(g) || states.set(g, { now: 'none', saved: [] }).get(g);
  const plain = {};
  for (const k of ['save', 'restore', 'drawImage', 'fill', 'stroke', 'fillRect', 'fillText', 'strokeText']) plain[k] = P[k];
  Object.defineProperty(P, 'filter', {
    configurable: true,
    get() { return state(this).now; },
    set(v) { state(this).now = v || 'none'; },
  });
  P.save = function () { const s = state(this); s.saved.push(s.now); plain.save.call(this); };
  P.restore = function () { const s = state(this); if (s.saved.length) s.now = s.saved.pop(); plain.restore.call(this); };

  const parsed = new Map();
  /** "blur(4px) sepia(0.5)" -> [['blur', 4], ['sepia', 0.5]], without the steps that change nothing. */
  function parse(text) {
    let ops = parsed.get(text);
    if (ops) return ops;
    ops = [...text.matchAll(/([a-z-]+)\(\s*([-\d.e]+)(px|deg|%)?\s*\)/g)].map(([, name, v, unit]) => [name, unit === '%' ? v / 100 : +v])
      .filter(([name, v]) => (name === 'blur' ? v > 0.2 : ['brightness', 'contrast', 'saturate'].includes(name) ? v !== 1 : v !== 0));
    if (parsed.size > 500) parsed.clear();
    parsed.set(text, ops);
    return ops;
  }

  const spare = (opts) => document.createElement('canvas').getContext('2d', opts);
  const layer = spare(), work = spare({ willReadFrequently: true }), soft = spare({ willReadFrequently: true }), small = [spare(), spare()];
  function size(g, w, h) {
    if (g.canvas.width !== w || g.canvas.height !== h) { g.canvas.width = w; g.canvas.height = h; }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    g.clearRect(0, 0, w, h);
    return g;
  }

  /* ---------- Colour ---------- */
  const mix = (m, k) => m.map((v, i) => v * k + (i % 4 === 0 ? 1 - k : 0)); // towards "no change"
  function matrix(name, v) {
    if (name === 'grayscale') return mix([0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722], Math.min(1, v));
    if (name === 'sepia') return mix([0.393, 0.769, 0.189, 0.349, 0.686, 0.168, 0.272, 0.534, 0.131], Math.min(1, v));
    if (name === 'saturate') {
      const a = 1 - v;
      return [0.213 * a + v, 0.715 * a, 0.072 * a, 0.213 * a, 0.715 * a + v, 0.072 * a, 0.213 * a, 0.715 * a, 0.072 * a + v];
    }
    const c = Math.cos((v * Math.PI) / 180), s = Math.sin((v * Math.PI) / 180); // hue-rotate
    return [
      0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928,
      0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.14, 0.072 - c * 0.072 - s * 0.283,
      0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072,
    ];
  }
  function recolour(src, ops) {
    // While editing, work on fewer pixels to keep up; exporting uses them all.
    const k = HC.exporting ? 1 : Math.min(1, Math.sqrt(420000 / (src.width * src.height)));
    const w = Math.max(1, Math.round(src.width * k)), h = Math.max(1, Math.round(src.height * k));
    const g = size(work, w, h);
    plain.drawImage.call(g, src, 0, 0, w, h);
    const img = g.getImageData(0, 0, w, h), d = img.data;
    for (const [name, v] of ops) {
      if (name === 'brightness' || name === 'contrast' || name === 'invert') {
        const t = new Uint8ClampedArray(256);
        for (let i = 0; i < 256; i++) t[i] = name === 'brightness' ? i * v : name === 'contrast' ? (i - 127.5) * v + 127.5 : i * (1 - 2 * v) + 255 * v;
        for (let i = 0; i < d.length; i += 4) { d[i] = t[d[i]]; d[i + 1] = t[d[i + 1]]; d[i + 2] = t[d[i + 2]]; }
      } else {
        const [a, b, c, e, f, j, l, m, n] = matrix(name, v);
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i], q = d[i + 1], u = d[i + 2];
          d[i] = a * r + b * q + c * u;
          d[i + 1] = e * r + f * q + j * u;
          d[i + 2] = l * r + m * q + n * u;
        }
      }
    }
    g.putImageData(img, 0, 0);
    return g.canvas;
  }

  /* ---------- Blur: a true Gaussian, done on a smaller copy when it is a big one ---------- */
  function blurred(src, W, H, sigma) {
    const k = Math.min(1, 1.4 / sigma);
    const w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k));
    let from = src, fw = src.width, fh = src.height, a = 0;
    // Halve step by step so nothing is skipped over.
    while (fw / 2 > w && fh / 2 > h) {
      const nw = Math.ceil(fw / 2), nh = Math.ceil(fh / 2), g = size(small[a], nw, nh);
      plain.drawImage.call(g, from, 0, 0, fw, fh, 0, 0, nw, nh);
      from = g.canvas; fw = nw; fh = nh; a ^= 1;
    }
    const g = size(soft, w, h); // not `work`, which may be what we are reading from
    plain.drawImage.call(g, from, 0, 0, fw, fh, 0, 0, w, h);
    const img = g.getImageData(0, 0, w, h), d = img.data;
    const s = Math.max(0.3, sigma * (w / W)), reach = Math.ceil(s * 2.5), weights = [];
    let total = 0;
    for (let i = -reach; i <= reach; i++) { const v = Math.exp(-(i * i) / (2 * s * s)); weights.push(v); total += v; }
    // Colours are weighted by how solid they are, so clear edges don't turn dark.
    let now = new Float32Array(w * h * 4), next = new Float32Array(w * h * 4);
    for (let i = 0; i < d.length; i += 4) {
      const o = d[i + 3] / 255;
      now[i] = d[i] * o; now[i + 1] = d[i + 1] * o; now[i + 2] = d[i + 2] * o; now[i + 3] = d[i + 3];
    }
    for (const across of [true, false]) {
      const lines = across ? h : w, len = across ? w : h, hop = across ? 4 : w * 4, jump = across ? w * 4 : 4;
      next.fill(0);
      for (let q = 0; q < lines; q++) {
        for (let i = 0; i < len; i++) {
          let r0 = 0, r1 = 0, r2 = 0, r3 = 0;
          for (let n = Math.max(-reach, -i), last = Math.min(reach, len - 1 - i); n <= last; n++) {
            const v = weights[n + reach], at = q * jump + (i + n) * hop;
            r0 += now[at] * v; r1 += now[at + 1] * v; r2 += now[at + 2] * v; r3 += now[at + 3] * v;
          }
          const to = q * jump + i * hop;
          next[to] = r0 / total; next[to + 1] = r1 / total; next[to + 2] = r2 / total; next[to + 3] = r3 / total;
        }
      }
      [now, next] = [next, now];
    }
    for (let i = 0; i < d.length; i += 4) {
      const o = now[i + 3] / 255 || 1;
      d[i] = now[i] / o; d[i + 1] = now[i + 1] / o; d[i + 2] = now[i + 2] / o; d[i + 3] = now[i + 3];
    }
    g.putImageData(img, 0, 0);
    return g.canvas;
  }

  const STYLE = ['fillStyle', 'strokeStyle', 'lineWidth', 'lineJoin', 'lineCap', 'font', 'textAlign', 'textBaseline', 'imageSmoothingEnabled'];
  for (const name of ['drawImage', 'fill', 'stroke', 'fillRect', 'fillText', 'strokeText']) {
    P[name] = function (...args) {
      const s = states.get(this);
      const ops = s && s.now !== 'none' && s.now !== '' ? parse(s.now) : null;
      if (!ops || !ops.length) return plain[name].apply(this, args);
      const { width: W, height: H } = this.canvas;
      if (!W || !H) return undefined;
      const g = size(layer, W, H);
      for (const k of STYLE) g[k] = this[k];
      g.setTransform(this.getTransform());
      plain[name].apply(g, args);
      let pic = g.canvas, i = 0;
      while (i < ops.length) {
        if (ops[i][0] === 'blur') pic = blurred(pic, W, H, ops[i++][1]);
        else {
          let j = i;
          while (j < ops.length && ops[j][0] !== 'blur') j++;
          pic = recolour(pic, ops.slice(i, j));
          i = j;
        }
      }
      plain.save.call(this);
      this.setTransform(1, 0, 0, 1, 0, 0);
      this.shadowColor = 'transparent';
      this.imageSmoothingEnabled = true;
      plain.drawImage.call(this, pic, 0, 0, pic.width, pic.height, 0, 0, W, H);
      plain.restore.call(this);
      return undefined;
    };
  }
})(globalThis);
