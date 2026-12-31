/* HorizonCut: draws one frame of the project. Preview and export both use this,
 * so what you see is what gets exported. */
(function (HC) {
  'use strict';
  const M = HC.model;

  const FONTS = {
    sans: ['Clean', 'Helvetica Neue, Arial, sans-serif'],
    display: ['Heavy', 'Impact, Haettenschweiler, Arial Narrow Bold, sans-serif'],
    serif: ['Serif', 'Georgia, Times New Roman, serif'],
    mono: ['Typewriter', 'Courier New, monospace'],
    hand: ['Handwritten', 'Segoe Print, Bradley Hand, Comic Sans MS, cursive'],
  };

  const LOOKS = {
    None: { brightness: 1, contrast: 1, saturation: 1, warmth: 0 },
    Vivid: { brightness: 1.03, contrast: 1.12, saturation: 1.4, warmth: 0 },
    Sunset: { brightness: 1.04, contrast: 1.05, saturation: 1.25, warmth: 0.35 },
    Faded: { brightness: 1.1, contrast: 0.8, saturation: 0.75, warmth: 0.12 },
    Night: { brightness: 0.78, contrast: 1.2, saturation: 0.7, warmth: 0 },
    Mono: { brightness: 1, contrast: 1.15, saturation: 0, warmth: 0 },
  };

  const GRADIENTS = {
    Sunset: ['#ff9a5c', '#d4546a', '#5b3a7e'],
    Ocean: ['#7fd4d9', '#2f7fb5', '#1d3f72'],
    Forest: ['#c5d86d', '#4f9d69', '#1f4e4a'],
    Berry: ['#f7a1c4', '#a04fb0', '#3d2c8d'],
    Sand: ['#fbeed3', '#eccb9b', '#cf9b72'],
    Midnight: ['#4a5a8a', '#232c52', '#0d1126'],
  };

  const framed = (p, clip) => p.frame > 0 && clip.mediaId && clip.track === M.mainTrack(p).id;

  const tiny = document.createElement('canvas');
  function background(ctx, p, clip, src) {
    const [W, H] = M.size(p);
    ctx.fillStyle = p.background[0] === '#' ? p.background : '#000';
    if (p.background.startsWith('g:')) {
      const g = ctx.createLinearGradient(0, 0, W, H);
      const stops = GRADIENTS[p.background.slice(2)] || ['#000', '#000'];
      stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
      ctx.fillStyle = g;
    }
    ctx.fillRect(0, 0, W, H);
    let pic = src, m = clip && clip.mediaId && M.getMedia(p, clip.mediaId);
    if (p.background.startsWith('m:')) {
      m = M.getMedia(p, p.background.slice(2));
      pic = m && (HC.media.store.get(m.id) || {}).img;
    } else if (p.background !== 'blur') return;
    if (!pic || !m) return;
    const cover = (g, w, h, over) => {
      const k = Math.max(w / m.w, h / m.h) * p.bgZoom * over;
      g.drawImage(pic, (w - m.w * k) / 2, (h - m.h * k) / 2, m.w * k, m.h * k);
    };
    ctx.imageSmoothingQuality = 'high';
    if (p.bgBlur < 0.02) { cover(ctx, W, H, 1); return; }
    // Blurring a small copy looks the same and is far quicker.
    tiny.width = p.bgBlur < 0.3 ? 480 : 160;
    tiny.height = Math.round((tiny.width * H) / W);
    const g = tiny.getContext('2d');
    g.filter = `blur(${(p.bgBlur * 12 * tiny.width) / 160}px)` + (p.background === 'blur' ? ' brightness(.75)' : '');
    cover(g, tiny.width, tiny.height, 1 + p.bgBlur * 0.3);
    ctx.drawImage(tiny, 0, 0, W, H);
  }

  const measure = document.createElement('canvas').getContext('2d');

  function textLayout(p, clip) {
    const [W, H] = M.size(p);
    const t = clip.text;
    const px = (t.size * Math.min(W, H)) / 1080;
    const font = `${t.italic ? 'italic ' : ''}${t.bold ? '700 ' : '400 '}${px}px ${FONTS[t.font][1]}`;
    measure.font = font;
    const max = W * 0.9;
    const lines = [];
    for (const para of t.value.split('\n')) {
      let line = '';
      for (const word of para.split(' ')) {
        const next = line ? line + ' ' + word : word;
        if (line && measure.measureText(next).width > max) { lines.push(line); line = word; }
        else line = next;
      }
      lines.push(line);
    }
    const pad = px * 0.3;
    const lh = px * 1.2;
    const w = Math.max(px * 0.5, ...lines.map((l) => measure.measureText(l).width)) + pad * 2;
    return { w, h: lines.length * lh + pad * 1.2, lines, font, px, pad, lh };
  }

  /** Size before the clip's own scale, in project pixels. */
  function layout(p, clip) {
    if (clip.kind === 'text') return textLayout(p, clip);
    if (clip.kind === 'sticker') return { w: HC.stickers.SIZE, h: HC.stickers.SIZE };
    const [W, H] = M.size(p);
    const m = M.getMedia(p, clip.mediaId);
    const w = m.w * (1 - clip.crop.l - clip.crop.r), h = m.h * (1 - clip.crop.t - clip.crop.b);
    const gap = framed(p, clip) ? p.frame * Math.min(W, H) * 2 : 0;
    const k = (clip.fit === 'cover' ? Math.max : Math.min)((W - gap) / w, (H - gap) / h);
    return { w: w * k, h: h * k };
  }

  /** On-screen rectangle, ignoring animation: centre, size and rotation. */
  function box(p, clip) {
    const [W, H] = M.size(p);
    const l = layout(p, clip);
    return { cx: W / 2 + clip.x * W, cy: H / 2 + clip.y * H, w: l.w * clip.scale, h: l.h * clip.scale, rot: clip.rotation };
  }

  /**
   * @param ctx   2D context whose canvas is any size with the project's shape
   * @param t     time in seconds
   * @param source (clip) => image, video or null when it isn't ready
   * @param settled id of a clip to show in full, ignoring its in and out animations and its transition
   * @param maskOf (clip, src) => person mask for the AI effects, or null
   */
  function draw(ctx, p, t, source, maskOf, settled) {
    const [W, H] = M.size(p);
    const k = ctx.canvas.width / W;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
    const at = (track) => p.clips.find((c) => c.track === track.id && t >= c.start - 1e-6 && t < M.clipEnd(c) - 1e-6);
    const main = M.mainTrack(p);
    const back = !main.off && at(main);
    background(ctx, p, back, back && back.mediaId ? source(back) : null);

    for (let i = p.tracks.length - 1; i >= 0; i--) {
      const track = p.tracks[i];
      if (track.type !== 'visual' || track.off) continue;
      const clip = at(track);
      if (!clip) continue;
      const tr = M.transOf(p, clip);
      const style = tr && HC.motion.trans[tr.type];
      if (!style || t >= clip.start + tr.dur || clip.id === settled) {
        drawClip(ctx, p, clip, t, k, source, maskOf, null, clip.id === settled);
        continue;
      }
      const r = style.f(Math.max(0, (t - clip.start) / tr.dur));
      const both = [[tr.prev, r.a], [clip, r.b]];
      if (r.top === 'a') both.reverse();
      for (const [c, m] of both) for (const mod of [m].flat()) if (mod) drawClip(ctx, p, c, t, k, source, maskOf, mod);
      if (r.paint) {
        ctx.save();
        r.paint(ctx, W, H);
        ctx.restore();
      }
      if (r.over) {
        ctx.globalAlpha = Math.min(1, Math.max(0, r.over[1]));
        ctx.fillStyle = r.over[0];
        ctx.fillRect(0, 0, W, H);
        ctx.globalAlpha = 1;
      }
    }
  }

  /** @param mod what a transition is doing to this clip, or null */
  function drawClip(ctx, p, clip, t, k, source, maskOf, mod, still) {
    clip = M.posed(clip, t);
    const [W, H] = M.size(p);
    const src = clip.mediaId ? source(clip) : null;
    if (clip.mediaId && !src) return;
    const l = layout(p, clip), b = box(p, clip);
    const fx = clip.mediaId ? HC.fx.active(clip, t - clip.start).concat(HC.fx.named(mod && mod.fx)) : [];
    const move = { dx: 0, dy: 0, rot: 0, scale: 1 };
    for (const [e, amt] of fx) {
      if (!e.move) continue;
      const [from, to] = M.fxSpan(clip, e.id);
      e.move(move, amt, t - clip.start - from, to - from);
    }
    const own = HC.motion.forClip(clip, t, !!mod || still, !!mod || still);

    ctx.save();
    let blur = clip.blur || 0;
    if (mod) {
      ctx.translate(W / 2, H / 2);
      blur += HC.motion.apply(ctx, HC.motion.full(mod), W, H, W, H);
      ctx.translate(-W / 2, -H / 2);
    }
    ctx.globalAlpha *= clip.opacity;
    ctx.translate(b.cx + (own.dx + move.dx) * W, b.cy + (own.dy + move.dy) * H);
    ctx.rotate((b.rot * Math.PI) / 180);
    blur += HC.motion.apply(ctx, { ...own, dx: 0, dy: 0 }, W, H, b.w, b.h);
    ctx.scale(clip.scale, clip.scale);
    const f = [];
    if (clip.brightness !== 1) f.push(`brightness(${clip.brightness})`);
    if (clip.contrast !== 1) f.push(`contrast(${clip.contrast})`);
    if (clip.saturation !== 1) f.push(`saturate(${clip.saturation})`);
    if (clip.warmth > 0) f.push(`sepia(${clip.warmth})`);
    if (blur > 0.3) f.push(`blur(${(blur * k).toFixed(2)}px)`); // filters ignore the transform
    if (f.length) ctx.filter = f.join(' ');
    if (clip.kind === 'text') drawText(ctx, clip.text, l, k * clip.scale, (t - clip.start) / clip.dur);
    else if (clip.kind === 'sticker') HC.stickers.draw(ctx, clip.sticker, l.w, k * clip.scale);
    else drawPicture(ctx, p, clip, src, l, k, t, fx, move, maskOf);
    ctx.restore();
  }

  function drawPicture(ctx, p, clip, src, l, k, t, fx, move, maskOf) {
    const sw = src.videoWidth || src.width, sh = src.videoHeight || src.height;
    const c = clip.crop;
    const cut = [c.l, c.t, 1 - c.l - c.r, 1 - c.t - c.b];
    if (framed(p, clip) && !fx.some(([e]) => e.id === 'airemove')) {
      const path = new Path2D();
      path.roundRect(-l.w / 2, -l.h / 2, l.w, l.h, p.corners * Math.min(...M.size(p)));
      const filter = ctx.filter;
      ctx.filter = 'none';
      ctx.shadowColor = 'rgba(0,0,0,.45)';
      ctx.shadowBlur = 40 * k;
      ctx.shadowOffsetY = 14 * k;
      ctx.fillStyle = '#000';
      ctx.fill(path);
      ctx.shadowColor = 'transparent';
      ctx.filter = filter;
      ctx.clip(path);
    }
    ctx.rotate(move.rot);
    ctx.scale(move.scale, move.scale);
    if (!fx.some(([e]) => e.run)) {
      ctx.drawImage(src, cut[0] * sw, cut[1] * sh, cut[2] * sw, cut[3] * sh, -l.w / 2, -l.h / 2, l.w, l.h);
      return;
    }
    // Effects work at the size the clip appears on screen, within reason.
    let q = k * clip.scale;
    q = Math.min(q, (1.25 * Math.max(ctx.canvas.width, ctx.canvas.height)) / Math.max(l.w, l.h));
    const mask = fx.some(([e]) => e.person) && maskOf ? maskOf(clip, src) : null;
    const done = HC.fx.process(src, [sw, sh], cut, Math.max(2, Math.round(l.w * q)), Math.max(2, Math.round(l.h * q)), fx, t - clip.start, mask);
    ctx.drawImage(done, -l.w / 2, -l.h / 2, l.w, l.h);
  }

  function drawText(ctx, t, l, k, progress) {
    if (t.box) {
      ctx.fillStyle = t.boxColor;
      ctx.beginPath();
      ctx.roundRect(-l.w / 2, -l.h / 2, l.w, l.h, l.px * 0.15);
      ctx.fill();
    }
    ctx.font = l.font;
    ctx.textBaseline = 'middle';
    ctx.textAlign = t.align;
    ctx.lineJoin = 'round';
    /** Word-by-word styles: colour the current word, box it, or show words as they come. */
    function eachWord(line, y) {
      const full = ctx.measureText(line).width;
      let left = x - (t.align === 'center' ? full / 2 : t.align === 'right' ? full : 0);
      ctx.textAlign = 'left';
      for (const w of line.split(' ')) {
        const width = ctx.measureText(w).width, on = word === now;
        if (t.words === 'box' && on) {
          ctx.fillStyle = t.accent;
          ctx.beginPath();
          ctx.roundRect(left - l.px * 0.12, y - l.px * 0.58, width + l.px * 0.24, l.px * 1.12, l.px * 0.14);
          ctx.fill();
          ctx.shadowColor = 'transparent';
        }
        if (t.words !== 'reveal' || word <= now) {
          if (t.words === 'reveal' && t.outline > 0) ctx.strokeText(w, left, y);
          ctx.fillStyle = on && t.words !== 'box' ? t.accent : t.color;
          ctx.fillText(w, left, y);
        }
        left += ctx.measureText(w + ' ').width;
        word++;
      }
      ctx.textAlign = t.align;
    }
    const x = t.align === 'left' ? -l.w / 2 + l.pad : t.align === 'right' ? l.w / 2 - l.pad : 0;
    const total = l.lines.reduce((n, s) => n + s.split(' ').length, 0);
    const now = Math.min(total - 1, Math.floor(Math.max(0, progress) * total));
    let word = 0;
    l.lines.forEach((line, i) => {
      const y = (i - (l.lines.length - 1) / 2) * l.lh;
      if (t.shadow && !t.box) {
        ctx.shadowColor = 'rgba(0,0,0,.55)';
        ctx.shadowBlur = l.px * 0.12 * k;
        ctx.shadowOffsetY = l.px * 0.04 * k;
      }
      ctx.strokeStyle = t.outlineColor;
      ctx.lineWidth = (t.outline * l.px) / 50;
      if (t.outline > 0 && t.words !== 'reveal') {
        ctx.strokeText(line, x, y);
        ctx.shadowColor = 'transparent';
      }
      ctx.fillStyle = t.color;
      if (t.words === 'none') ctx.fillText(line, x, y);
      else eachWord(line, y);
      ctx.shadowColor = 'transparent';
    });
  }

  HC.render = { draw, box, FONTS, LOOKS, GRADIENTS };
})(globalThis.HC);
