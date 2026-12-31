/* HorizonCut: finds the beat in a piece of music. Plain maths on the sound, no DOM, tested in Node.
 *  1. How much new sound arrives at each moment (drums and new notes stand out).
 *  2. How far apart those moments tend to be: the tempo.
 *  3. The row of evenly spaced moments that fits them best: the beats. */
(function (root) {
  'use strict';
  const HC = (root.HC = root.HC || {});
  const SIZE = 512, HOP = 128, RATE = 11025; // about 86 looks a second

  function spectrum() {
    const cos = new Float32Array(SIZE / 2), sin = new Float32Array(SIZE / 2), win = new Float32Array(SIZE);
    for (let i = 0; i < SIZE / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / SIZE); sin[i] = Math.sin((2 * Math.PI * i) / SIZE); }
    for (let i = 0; i < SIZE; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE);
    const re = new Float32Array(SIZE), im = new Float32Array(SIZE), bits = Math.log2(SIZE);
    const flip = Array.from({ length: SIZE }, (_, i) => { let r = 0; for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b); return r; });
    /** Loudness of each pitch band around sample `at`, on a scale closer to hearing. */
    return (x, at, out) => {
      for (let i = 0; i < SIZE; i++) { re[flip[i]] = (x[at + i] || 0) * win[i]; im[i] = 0; }
      for (let n = 2; n <= SIZE; n *= 2) {
        const half = n / 2, step = SIZE / n;
        for (let a = 0; a < SIZE; a += n) for (let k = 0; k < half; k++) {
          const c = cos[k * step], s = sin[k * step], p = a + k, q = p + half;
          const r = re[q] * c + im[q] * s, j = im[q] * c - re[q] * s;
          re[q] = re[p] - r; im[q] = im[p] - j; re[p] += r; im[p] += j;
        }
      }
      for (let i = 0; i < out.length; i++) out[i] = Math.sqrt(Math.hypot(re[i + 1], im[i + 1]));
    };
  }

  const breathe = () => new Promise((r) => setTimeout(r));

  /** Evens a curve out over a second or so, so quiet parts count as much as loud ones. */
  function level(raw) {
    const n = raw.length, out = new Float32Array(n), W = 64;
    let sum = 0, sq = 0, a = 0, b = 0;
    for (let i = 0; i < n; i++) {
      while (b < Math.min(n, i + W)) { sum += raw[b]; sq += raw[b] * raw[b]; b++; }
      while (a < i - W) { sum -= raw[a]; sq -= raw[a] * raw[a]; a++; }
      const mean = sum / (b - a), dev = Math.sqrt(Math.max(0, sq / (b - a) - mean * mean));
      out[i] = Math.max(0, raw[i] - mean) / (dev + 0.3);
    }
    return out;
  }

  /* Low, middle and high sounds are judged apart. The kick and snare mark the beat; hi-hats often fall between beats. */
  const BANDS = [[0, 7, 1], [40, 160, 0.7], [160, SIZE / 2 - 1, 0.1]];
  /** How much new sound arrives at each look. */
  async function onsets(x) {
    const look = spectrum(), n = Math.max(0, Math.floor(x.length / HOP));
    let was = new Float32Array(SIZE / 2 - 1), now = new Float32Array(SIZE / 2 - 1);
    const raw = BANDS.map(() => new Float32Array(n));
    for (let i = 0; i < n; i++) {
      look(x, i * HOP - SIZE / 2, now);
      if (i) BANDS.forEach(([lo, hi], k) => {
        let sum = 0;
        for (let b = lo; b < hi; b++) sum += Math.max(0, now[b] - was[b]);
        raw[k][i] = sum / Math.sqrt(hi - lo);
      });
      [was, now] = [now, was];
      if (i % 1500 === 1499) await breathe(); // keeps the page answering
    }
    const out = new Float32Array(n);
    BANDS.forEach(([, , much], k) => level(raw[k]).forEach((v, i) => { out[i] += v * much; }));
    return out;
  }

  /** The gap between beats, in looks, and how sure that is (0 to 1). */
  function tempo(on) {
    const fps = RATE / HOP, max = Math.min(on.length - 1, Math.round(fps * 4.2));
    const ac = new Float32Array(max + 2);
    for (let l = 0; l <= max; l++) { let s = 0; for (let i = l; i < on.length; i++) s += on[i] * on[i - l]; ac[l] = s / (on.length - l); }
    const mean = on.reduce((a, b) => a + b, 0) / on.length, base = mean * mean, top = ac[0] - base || 1;
    const at = (l) => { const i = Math.floor(l), f = l - i; return i >= max ? 0 : (ac[i] * (1 - f) + ac[i + 1] * f - base) / top; };
    let best = { score: -1, gap: fps / 2, sure: 0 };
    for (let bpm = 55; bpm <= 190; bpm += 0.25) {
      const gap = (fps * 60) / bpm;
      // A true beat also shows up two and four beats apart. People tap along nearest to 115 a minute.
      const fit = (at(gap) + at(gap * 2) + at(gap * 4)) / 3;
      const score = fit * Math.exp(-0.5 * (Math.log2(bpm / 115) / 0.75) ** 2);
      if (score > best.score) best = { score, gap, sure: Math.max(0, fit) };
    }
    return best;
  }

  /** `x` is mono sound at beats.RATE. Resolves to { bpm, sure, beats: [seconds] }; no beats if there is no steady pulse. */
  async function find(x) {
    const fps = RATE / HOP, on = await onsets(x);
    if (on.length < fps * 3) return { bpm: 0, sure: 0, beats: [] };
    const { gap, sure } = tempo(on);
    if (sure < 0.06) return { bpm: 0, sure, beats: [] };
    // Each moment's best score as a beat: how much happens there, plus the best beat about one gap earlier.
    const n = on.length, score = new Float32Array(n), from = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      let top = 0, prev = -1;
      for (let j = Math.max(0, Math.round(i - gap * 1.8)); j <= i - gap * 0.55; j++) {
        const s = score[j] - 400 * Math.log((i - j) / gap) ** 2;
        if (s > top) { top = s; prev = j; }
      }
      score[i] = top + (on[i] + 0.5 * ((on[i - 1] || 0) + (on[i + 1] || 0)));
      from[i] = prev;
    }
    let i = n - 1;
    for (let j = Math.max(0, Math.round(n - gap)); j < n; j++) if (score[j] > score[i]) i = j;
    const beats = [];
    for (; i >= 0; i = from[i]) beats.push(+(i / fps).toFixed(3));
    return { bpm: Math.round((fps * 60) / gap), sure, beats: beats.reverse() };
  }

  HC.beats = { RATE, find };
  if (typeof module !== 'undefined') module.exports = HC.beats;
})(typeof globalThis !== 'undefined' ? globalThis : this);
