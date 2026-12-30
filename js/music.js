/* HorizonCut: music and sounds. Every tune here is written by this file, note by note, so there is
 * no recording to license: use them anywhere. */
(function (HC) {
  'use strict';
  const RATE = 44100;
  const hz = (n) => 440 * Math.pow(2, (n - 69) / 12);
  const seeded = (s) => () => { s = (s * 16807) % 2147483647; return s / 2147483647; };

  /* Chords are semitones above `root`. `beat` holds 16 steps to the bar: x = hit. */
  const TUNES = [
    { name: 'Lazy Sunday', mood: 'Chill', bpm: 78, root: 53, chords: [[0, 4, 7, 11], [9, 12, 16, 19], [2, 5, 9, 12], [7, 11, 14, 17]], pad: 'soft', lead: 'keys', beat: ['x.....x...x.....', '....x.......x...', 'x.x.x.x.x.x.x.x.'], swing: 0.16 },
    { name: 'Rainy Window', mood: 'Chill', bpm: 70, root: 50, chords: [[0, 3, 7, 10], [8, 12, 15, 19], [5, 8, 12, 15], [7, 10, 14, 17]], pad: 'soft', lead: 'keys', beat: ['x.......x.x.....', '....x.......x...', '..x...x...x...x.'], swing: 0.12 },
    { name: 'First Light', mood: 'Calm', bpm: 64, root: 48, chords: [[0, 7, 12, 16], [5, 12, 17, 21], [9, 16, 21, 24], [7, 14, 19, 23]], pad: 'wide', lead: 'bell' },
    { name: 'Still Water', mood: 'Calm', bpm: 58, root: 55, chords: [[0, 4, 7, 14], [-3, 4, 9, 12], [5, 9, 12, 16], [0, 4, 7, 11]], pad: 'wide', lead: 'keys' },
    { name: 'Good News', mood: 'Happy', bpm: 116, root: 55, chords: [[0, 4, 7], [7, 11, 14], [9, 12, 16], [5, 9, 12]], lead: 'pluck', bass: 'bounce', beat: ['x...x...x...x...', '....x.......x...', '..x...x...x...x.'] },
    { name: 'Weekend Plans', mood: 'Happy', bpm: 124, root: 52, chords: [[0, 4, 7], [5, 9, 12], [9, 12, 16], [7, 11, 14]], lead: 'pluck', bass: 'bounce', pad: 'soft', beat: ['x..x..x.x..x..x.', '....x.......x...', 'x.xxx.x.x.xxx.x.'] },
    { name: 'Coast Road', mood: 'Travel', bpm: 104, root: 50, chords: [[0, 4, 7, 14], [9, 12, 16, 23], [5, 9, 12, 19], [7, 11, 14, 21]], pad: 'wide', lead: 'pluck', bass: 'long', beat: ['x.......x.......', '....x.......x...', 'x.x.x.x.x.x.x.x.'] },
    { name: 'Neon Drive', mood: 'Electronic', bpm: 100, root: 45, chords: [[0, 3, 7], [8, 12, 15], [3, 7, 10], [10, 14, 17]], pad: 'saw', lead: 'square', bass: 'eighths', beat: ['x...x...x...x...', '....x.......x...', '..x...x...x...x.'] },
    { name: 'Night Shift', mood: 'Electronic', bpm: 124, root: 45, chords: [[0, 3, 7, 10], [0, 3, 7, 10], [5, 8, 12, 15], [3, 7, 10, 14]], pad: 'saw', lead: 'pluck', bass: 'off', beat: ['x...x...x...x...', '....x.......x...', '..x...x...x...xx'] },
    { name: 'Low Ceiling', mood: 'Hip hop', bpm: 140, root: 41, chords: [[0, 3, 7], [0, 3, 7], [8, 12, 15], [7, 11, 14]], lead: 'bell', bass: 'long', beat: ['x.....x....x....', '........x.......', 'x.x.x.xxx.x.xxxx'] },
    { name: 'Rooftop', mood: 'Hip hop', bpm: 90, root: 46, chords: [[0, 3, 7, 10], [5, 8, 12, 15], [8, 12, 15, 19], [7, 10, 14, 17]], lead: 'keys', bass: 'long', beat: ['x..x......x.....', '....x.......x...', 'x.x.x.x.x.x.xxx.'], swing: 0.1 },
    { name: 'Rising Tide', mood: 'Dramatic', bpm: 84, root: 38, chords: [[0, 7, 12, 15], [8, 15, 20, 24], [3, 10, 15, 19], [10, 17, 22, 26]], pad: 'saw', lead: 'bell', bass: 'eighths', beat: ['x.....x.x.......', '............x...', ''] },
    { name: 'Final Round', mood: 'Dramatic', bpm: 128, root: 40, chords: [[0, 3, 7], [8, 12, 15], [10, 14, 17], [7, 11, 14]], pad: 'saw', lead: 'square', bass: 'eighths', beat: ['x...x...x...x.x.', '....x.......x...', 'xxxxxxxxxxxxxxxx'] },
    { name: 'Coin Hunt', mood: 'Games', bpm: 144, root: 60, chords: [[0, 4, 7], [9, 12, 16], [5, 9, 12], [7, 11, 14]], lead: 'square', bass: 'bounce', beat: ['x.......x.......', '....x.......x...', '..x...x...x...x.'] },
  ];

  function kit(ctx, seed) {
    const rnd = seeded(seed);
    const master = ctx.createDynamicsCompressor();
    master.threshold.value = -14;
    master.ratio.value = 5;
    const level = ctx.createGain();
    level.gain.value = 0.75;
    master.connect(level).connect(ctx.destination);
    const hall = ctx.createConvolver();
    const ir = ctx.createBuffer(2, RATE * 2.2, RATE);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < d.length; i++) d[i] = (rnd() * 2 - 1) * Math.pow(1 - i / d.length, 3);
    }
    hall.buffer = ir;
    const wet = ctx.createGain();
    wet.gain.value = 0.22;
    hall.connect(wet).connect(master);
    const noise = ctx.createBuffer(1, RATE, RATE);
    const nd = noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = rnd() * 2 - 1;

    /** One note: shape, pitch, when, how long, how loud, attack, release, filter, reverb. */
    function note(type, f, t, d, v, o = {}) {
      const g = ctx.createGain(), a = o.a ?? 0.005, r = o.r ?? 0.1;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(v, t + a);
      if (o.pluck) g.gain.exponentialRampToValueAtTime(0.0008, t + a + d);
      else { g.gain.setValueAtTime(v, t + Math.max(a, d)); g.gain.linearRampToValueAtTime(0, t + Math.max(a, d) + r); }
      const end = t + Math.max(a, d) + r + 0.05;
      let into = g;
      if (o.lp) {
        const q = ctx.createBiquadFilter();
        q.type = 'lowpass';
        q.frequency.setValueAtTime(o.lp, t);
        if (o.lpTo) q.frequency.exponentialRampToValueAtTime(o.lpTo, t + d);
        q.connect(g);
        into = q;
      }
      for (const cents of o.wide ? [-9, 0, 9] : [0]) {
        const s = ctx.createOscillator();
        s.type = type;
        s.frequency.setValueAtTime(f, t);
        if (o.to) s.frequency.exponentialRampToValueAtTime(o.to, t + d);
        s.detune.value = cents;
        s.connect(into);
        s.start(t);
        s.stop(end);
      }
      g.connect(master);
      if (o.wet) g.connect(hall);
    }
    function hiss(t, d, v, type, f, o = {}) {
      const s = ctx.createBufferSource(), q = ctx.createBiquadFilter(), g = ctx.createGain();
      s.buffer = noise;
      s.loop = true;
      q.type = type;
      q.Q.value = o.q || 0.8;
      q.frequency.setValueAtTime(f, t);
      if (o.to) q.frequency.exponentialRampToValueAtTime(o.to, t + d);
      g.gain.setValueAtTime(o.a ? 0.0001 : v, t);
      if (o.a) g.gain.exponentialRampToValueAtTime(v, t + o.a);
      g.gain.exponentialRampToValueAtTime(0.0005, t + d);
      s.connect(q).connect(g).connect(master);
      if (o.wet) g.connect(hall);
      s.start(t, rnd() * 0.5);
      s.stop(t + d + 0.02);
    }
    return { rnd, note, hiss };
  }

  const LEADS = {
    keys: (n, f, t, d, v) => { n('sine', f, t, 1.4, v, { pluck: 1, wet: 1 }); n('triangle', f * 2, t, 0.5, v * 0.25, { pluck: 1 }); },
    bell: (n, f, t, d, v) => { n('sine', f, t, 2, v * 0.8, { pluck: 1, wet: 1 }); n('sine', f * 2.76, t, 0.7, v * 0.25, { pluck: 1, wet: 1 }); },
    pluck: (n, f, t, d, v) => n('sawtooth', f, t, 0.45, v * 0.6, { pluck: 1, wet: 1, lp: 3200, lpTo: 500 }),
    square: (n, f, t, d, v) => n('square', f, t, d * 0.7, v * 0.28, { r: 0.05, wet: 1, lp: 4000 }),
  };

  /** Writes and renders a tune at least `seconds` long, ending on a resolved chord. */
  async function render(tune, seconds) {
    const beat = 60 / tune.bpm, bar = beat * 4, step = beat / 4;
    const bars = Math.max(2, Math.ceil(seconds / bar));
    const total = bars * bar + 2.5;
    const ctx = new OfflineAudioContext(2, Math.ceil(total * RATE), RATE);
    const seed = 7 + [...tune.name].reduce((s, c) => s * 31 % 100003 + c.charCodeAt(0), 0);
    const { rnd, note, hiss } = kit(ctx, seed);
    // One two-bar melody shape, reused over each chord, is what makes it sound like a tune.
    const motif = Array.from({ length: 16 }, (_, i) => (rnd() < (i % 4 === 0 ? 0.85 : i % 2 ? 0.25 : 0.5) ? Math.floor(rnd() * 4) : -1));
    const [kick, snare, hat] = tune.beat || ['', '', ''];
    for (let b = 0; b < bars; b++) {
      const t0 = b * bar, chord = tune.chords[b % tune.chords.length], part = Math.floor(b / 4) % 4;
      const drums = b >= Math.min(4, Math.floor(bars / 4)) || bars < 6;
      const lift = part === 1 || part === 3;
      if (tune.pad) {
        for (const n of chord) {
          const f = hz(tune.root + n + (tune.root < 48 ? 12 : 0));
          if (tune.pad === 'saw') note('sawtooth', f, t0, bar * 0.95, 0.028, { a: 0.15, r: 0.4, wide: 1, lp: lift ? 1900 : 1000, wet: 1 });
          else note(tune.pad === 'wide' ? 'triangle' : 'sine', f, t0, bar * 0.95, 0.06, { a: tune.pad === 'wide' ? 1 : 0.2, r: 0.8, wide: 1, wet: 1 });
        }
      } else for (const s of [0, 6, 10]) for (const n of chord) note('triangle', hz(tune.root + n), t0 + s * step, 0.35, 0.06, { pluck: 1, wet: 1 });

      const low = hz(tune.root + chord[0] - (tune.root >= 48 ? 12 : 0));
      const bass = (s, d, v = 0.2) => { note('triangle', low, t0 + s * step, d, v, { r: 0.08, lp: 700 }); note('sine', low, t0 + s * step, d, v * 0.8, { r: 0.08 }); };
      if (tune.bass === 'eighths') for (let s = 0; s < 16; s += 2) bass(s, step * 1.5, 0.15);
      else if (tune.bass === 'off') for (let s = 2; s < 16; s += 4) bass(s, step * 1.6);
      else if (tune.bass === 'bounce') for (const s of [0, 6, 8, 14]) bass(s, step * 1.7);
      else bass(0, bar * 0.8, 0.16);

      for (let s = 0; s < 16; s++) {
        const late = s % 2 ? (tune.swing || 0) * step * 2 : 0, t = t0 + s * step + late;
        const m = motif[(s + (b % 2) * 5) % 16];
        const busy = lift || part === 2 || b < 4;
        if (m >= 0 && busy && (tune.beat || s % 4 === 0)) {
          const f = hz(tune.root + chord[m % chord.length] + 12 + (m === 3 && chord.length < 4 ? 12 : 0) + (tune.root < 48 ? 12 : 0));
          LEADS[tune.lead](note, f, t, step * 2, 0.13);
        }
        if (!drums) continue;
        if (kick[s] === 'x') { note('sine', 130, t, 0.28, 0.5, { pluck: 1, to: 42 }); hiss(t, 0.02, 0.12, 'highpass', 2000); }
        if (snare[s] === 'x') { hiss(t, 0.17, 0.26, 'bandpass', 1900, { wet: 1 }); note('triangle', 190, t, 0.1, 0.16, { pluck: 1, to: 120 }); }
        if (hat[s] === 'x') hiss(t, 0.045, s % 4 === 2 ? 0.09 : 0.05, 'highpass', 8000);
      }
    }
    for (const n of tune.chords[0]) note('triangle', hz(tune.root + n + (tune.root < 48 ? 12 : 0)), bars * bar, 0.6, 0.07, { a: 0.02, r: 1.6, wet: 1 });
    return ctx.startRendering();
  }

  const SOUNDS = {
    Whoosh: [0.7, ({ hiss }) => hiss(0, 0.65, 0.6, 'bandpass', 400, { a: 0.3, to: 3500, q: 1.5 })],
    'Fast whoosh': [0.35, ({ hiss }) => hiss(0, 0.3, 0.7, 'bandpass', 900, { a: 0.1, to: 6000, q: 1.2 })],
    Pop: [0.2, ({ note }) => note('sine', 320, 0, 0.1, 0.6, { pluck: 1, to: 900 })],
    Ding: [1.6, ({ note }) => { note('sine', 1318, 0, 1.4, 0.35, { pluck: 1, wet: 1 }); note('sine', 2637, 0, 0.8, 0.14, { pluck: 1, wet: 1 }); }],
    Success: [1.4, ({ note }) => [72, 76, 79, 84].forEach((n, i) => note('triangle', hz(n), i * 0.1, 0.8, 0.28, { pluck: 1, wet: 1 }))],
    'Wrong answer': [0.8, ({ note }) => { note('sawtooth', 150, 0, 0.22, 0.25, { lp: 900 }); note('sawtooth', 110, 0.28, 0.4, 0.25, { lp: 900 }); }],
    'Deep boom': [2, ({ note, hiss }) => { note('sine', 95, 0, 1.6, 0.9, { pluck: 1, to: 28, wet: 1 }); hiss(0, 0.5, 0.35, 'lowpass', 500, { wet: 1 }); }],
    Riser: [2.2, ({ note, hiss }) => { hiss(0, 2.1, 0.45, 'bandpass', 300, { a: 2, to: 7000, q: 2 }); note('sawtooth', 110, 0, 2, 0.1, { a: 1.9, to: 880, lp: 2500, wide: 1 }); }],
    'Camera shutter': [0.3, ({ hiss }) => { hiss(0, 0.05, 0.6, 'bandpass', 3500); hiss(0.11, 0.07, 0.5, 'bandpass', 2300); }],
    Click: [0.1, ({ hiss }) => hiss(0, 0.03, 0.6, 'bandpass', 2800)],
    'Gold shimmer': [2.4, ({ note }) => [84, 88, 91, 95, 96, 100, 103, 107, 108].forEach((n, i) => { note('sine', hz(n), i * 0.09, 1.3, 0.16, { pluck: 1, wet: 1 }); note('sine', hz(n) * 2.76, i * 0.09, 0.4, 0.04, { pluck: 1, wet: 1 }); })],
    Coin: [0.7, ({ note }) => { note('square', 988, 0, 0.07, 0.16); note('square', 1319, 0.08, 0.5, 0.16, { pluck: 1 }); }],
    'Tape stop': [1, ({ note }) => note('sawtooth', 330, 0, 0.9, 0.25, { to: 30, lp: 1500 })],
  };
  async function renderSound(name) {
    const [d, f] = SOUNDS[name];
    const ctx = new OfflineAudioContext(2, Math.ceil((d + 0.3) * RATE), RATE);
    f(kit(ctx, 5));
    return ctx.startRendering();
  }

  function wav(buf, name) {
    const n = buf.length, out = new DataView(new ArrayBuffer(44 + n * 4));
    const text = (at, s) => [...s].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)));
    text(0, 'RIFF'); out.setUint32(4, 36 + n * 4, true); text(8, 'WAVEfmt ');
    out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 2, true);
    out.setUint32(24, RATE, true); out.setUint32(28, RATE * 4, true); out.setUint16(32, 4, true); out.setUint16(34, 16, true);
    text(36, 'data'); out.setUint32(40, n * 4, true);
    const L = buf.getChannelData(0), R = buf.getChannelData(1);
    let peak = 0.001;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
    const up = 0.85 / peak; // every tune and sound ends up equally loud at its loudest
    for (let i = 0; i < n; i++) {
      out.setInt16(44 + i * 4, Math.max(-1, Math.min(1, L[i] * up)) * 32767, true);
      out.setInt16(46 + i * 4, Math.max(-1, Math.min(1, R[i] * up)) * 32767, true);
    }
    return new File([out.buffer], name + '.wav', { type: 'audio/wav' });
  }

  HC.music = {
    TUNES, SOUNDS: Object.keys(SOUNDS),
    tune: async (t, seconds) => wav(await render(t, seconds), t.name),
    sound: async (name) => wav(await renderSound(name), name),
  };
})(globalThis.HC);
