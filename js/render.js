/* Horizon-cut: draws one frame of the project. Preview and export both use this,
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
    const [W, H] = M.size(p);
    const m = M.getMedia(p, clip.mediaId);
    const k = clip.fit === 'cover' ? Math.max(W / m.w, H / m.h) : Math.min(W / m.w, H / m.h);
    return { w: m.w * k, h: m.h * k };
  }

  /** On-screen rectangle, ignoring animation: centre, size and rotation. */
  function box(p, clip) {
    const [W, H] = M.size(p);
    const l = layout(p, clip);
    return { cx: W / 2 + clip.x * W, cy: H / 2 + clip.y * H, w: l.w * clip.scale, h: l.h * clip.scale, rot: clip.rotation };
  }

  const ease = (x) => 1 - Math.pow(1 - x, 3);

  function animate(clip, t) {
    const d = Math.min(clip.animDur, clip.dur / 2);
    const a = { alpha: 1, dx: 0, dy: 0, scale: 1 };
    const apply = (name, k) => {
      // k runs from 0 (gone) to 1 (settled)
      if (name === 'none' || k >= 1) return;
      const e = ease(Math.max(0, k));
      a.alpha *= e;
      if (name === 'slide') a.dy += (1 - e) * 0.15;
      if (name === 'side') a.dx -= (1 - e) * 0.25;
      if (name === 'zoom') a.scale *= 0.6 + 0.4 * e;
    };
    apply(clip.animIn, (t - clip.start) / d);
    apply(clip.animOut, (M.clipEnd(clip) - t) / d);
    return a;
  }

  /**
   * @param ctx   2D context whose canvas is any size with the project's shape
   * @param t     time in seconds
   * @param source (clip) => image, video or null when it isn't ready
   */
  function draw(ctx, p, t, source) {
    const [W, H] = M.size(p);
    const k = ctx.canvas.width / W;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
    ctx.fillStyle = p.background;
    ctx.fillRect(0, 0, W, H);

    for (let i = p.tracks.length - 1; i >= 0; i--) {
      const track = p.tracks[i];
      if (track.type !== 'visual' || track.off) continue;
      const clip = p.clips.find((c) => c.track === track.id && t >= c.start - 1e-6 && t < M.clipEnd(c) - 1e-6);
      if (!clip) continue;
      const src = clip.kind === 'text' ? null : source(clip);
      if (clip.kind !== 'text' && !src) continue;

      const b = box(p, clip);
      const a = animate(clip, t);
      ctx.save();
      ctx.globalAlpha = clip.opacity * a.alpha;
      ctx.translate(b.cx + a.dx * W, b.cy + a.dy * H);
      ctx.rotate((b.rot * Math.PI) / 180);
      ctx.scale(clip.scale * a.scale, clip.scale * a.scale);
      const f = [];
      if (clip.brightness !== 1) f.push(`brightness(${clip.brightness})`);
      if (clip.contrast !== 1) f.push(`contrast(${clip.contrast})`);
      if (clip.saturation !== 1) f.push(`saturate(${clip.saturation})`);
      if (clip.warmth > 0) f.push(`sepia(${clip.warmth})`);
      if (clip.blur > 0) f.push(`blur(${clip.blur * k}px)`); // filters ignore the transform
      if (f.length) ctx.filter = f.join(' ');
      const l = layout(p, clip);
      if (clip.kind === 'text') drawText(ctx, clip.text, l, k * clip.scale);
      else ctx.drawImage(src, -l.w / 2, -l.h / 2, l.w, l.h);
      ctx.restore();
    }
  }

  function drawText(ctx, t, l, k) {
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
    const x = t.align === 'left' ? -l.w / 2 + l.pad : t.align === 'right' ? l.w / 2 - l.pad : 0;
    l.lines.forEach((line, i) => {
      const y = (i - (l.lines.length - 1) / 2) * l.lh;
      if (t.shadow && !t.box) {
        ctx.shadowColor = 'rgba(0,0,0,.55)';
        ctx.shadowBlur = l.px * 0.12 * k;
        ctx.shadowOffsetY = l.px * 0.04 * k;
      }
      if (t.outline > 0) {
        ctx.strokeStyle = t.outlineColor;
        ctx.lineWidth = (t.outline * l.px) / 50;
        ctx.strokeText(line, x, y);
        ctx.shadowColor = 'transparent';
      }
      ctx.fillStyle = t.color;
      ctx.fillText(line, x, y);
      ctx.shadowColor = 'transparent';
    });
  }

  HC.render = { draw, box, FONTS, LOOKS };
})(globalThis.HC);
