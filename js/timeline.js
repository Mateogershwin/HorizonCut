/* HorizonCut: the timeline. Draws tracks and clips, and handles moving, trimming and scrubbing. */
(function (HC) {
  'use strict';
  const M = HC.model;
  const PAD = 12; // px before 0:00
  const SNAP_PX = 8;
  const EDGE = 13; // width of the strip that changes a clip's length

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  class Timeline {
    constructor(app, dom) {
      this.app = app;
      this.dom = dom; // {heads, scroll, inner, ruler, tracks, playhead, snap}
      this.zoom = 60; // px per second
      dom.ruler.addEventListener('pointerdown', (e) => this.scrub(e));
      dom.tracks.addEventListener('pointerdown', (e) => {
        this.touch = e.pointerType === 'touch';
        if (e.button !== 0 || e.target.closest('.clip') || this.touch) return;
        app.select(null);
        if (e.pointerType === 'mouse') this.scrub(e);
      });
      // With a finger, a swipe scrolls; a tap chooses a clip or moves the playhead.
      dom.tracks.addEventListener('click', (e) => {
        if (!this.touch || e.target.closest('.cut')) return;
        const n = e.target.closest('.clip'), t = Math.max(0, this.timeAt(e.clientX));
        const c = n && M.getClip(app.project, n.dataset.clip);
        if (c && app.selected === c.id) return;
        app.select(c ? c.id : null);
        app.player.seek(c ? Math.min(Math.max(t, c.start), M.clipEnd(c) - 0.05) : t);
      });
      // Two fingers zoom.
      let pinch = null;
      dom.scroll.addEventListener('touchstart', (e) => {
        pinch = e.touches.length === 2 ? { d: Math.abs(e.touches[0].clientX - e.touches[1].clientX) + 20, z: this.zoom } : null;
      }, { passive: true });
      dom.scroll.addEventListener('touchmove', (e) => {
        if (!pinch || e.touches.length !== 2) return;
        e.preventDefault();
        const [a, b] = e.touches;
        this.setZoom((pinch.z * (Math.abs(a.clientX - b.clientX) + 20)) / pinch.d, (a.clientX + b.clientX) / 2);
      }, { passive: false });
      dom.scroll.addEventListener('scroll', () => {
        dom.heads.scrollTop = dom.scroll.scrollTop;
        this.drawRuler();
      });
      dom.scroll.addEventListener('wheel', (e) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        this.setZoom(this.zoom * Math.exp(-e.deltaY * 0.003), e.clientX);
      }, { passive: false });
      dom.scroll.addEventListener('dragover', (e) => {
        if (!app.dragMedia) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      });
      dom.scroll.addEventListener('drop', (e) => {
        if (!app.dragMedia) return;
        e.preventDefault();
        e.stopPropagation();
        app.addFromMedia(app.dragMedia, { track: this.trackAt(e.clientY), start: Math.max(0, this.timeAt(e.clientX)) });
      });
      new ResizeObserver(() => this.render()).observe(dom.scroll);
    }

    x(t) { return PAD + t * this.zoom; }
    timeAt(clientX) {
      return (clientX - this.dom.tracks.getBoundingClientRect().left - PAD) / this.zoom;
    }
    trackAt(clientY) {
      for (const row of this.dom.tracks.children) {
        const r = row.getBoundingClientRect();
        if (clientY >= r.top && clientY < r.bottom) return row.dataset.track;
      }
      return null;
    }

    setZoom(z, clientX) {
      const s = this.dom.scroll;
      const box = s.getBoundingClientRect();
      const px = clientX == null ? this.x(this.app.player.t) - s.scrollLeft : clientX - box.left;
      const t = (px + s.scrollLeft - PAD) / this.zoom;
      this.zoom = Math.min(400, Math.max(4, z));
      this.render();
      s.scrollLeft = this.x(t) - px;
      this.drawRuler();
      this.app.onZoom(this.zoom);
    }
    fit() {
      const d = M.duration(this.app.project) || 20;
      this.setZoom((this.dom.scroll.clientWidth - PAD * 4) / d);
      this.dom.scroll.scrollLeft = 0;
    }

    scrub(e) {
      if (e.button !== 0) return;
      e.preventDefault();
      const go = (ev) => {
        let t = this.timeAt(ev.clientX);
        if (!ev.altKey && this.app.prefs.snap) {
          const c = this.app.selected && M.getClip(this.app.project, this.app.selected);
          const s = M.snap(this.app.project, t, SNAP_PX / 2 / this.zoom, null, c && M.hasKeys(c) ? c.keys.map((k) => c.start + k.t) : []);
          if (s !== null) t = s;
        }
        this.app.player.seek(t);
      };
      this.app.player.scrubbing = true; // dragging the playhead shows animations as they are
      go(e);
      this.track(go, () => { this.app.player.scrubbing = false; this.app.player.refresh(); });
    }

    /** Follows the pointer until it is released. Escape puts everything back as it was. */
    track(move, end) {
      const stop = () => {
        window.removeEventListener('keydown', key, true);
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
      };
      const up = () => { stop(); if (end) end(); };
      const key = (e) => { if (e.key === 'Escape') { stop(); this.sizing = null; this.app.undoDrag(); } };
      window.addEventListener('keydown', key, true);
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    }

    grab(e, clip, mode) {
      if (e.button !== 0 || (e.pointerType === 'touch' && this.app.selected !== clip.id)) return;
      e.preventDefault();
      e.stopPropagation();
      const app = this.app, p = app.project;
      app.select(clip.id);
      const orig = JSON.parse(JSON.stringify(clip));
      const starts = new Map(p.clips.map((c) => [c.id, c.start]));
      const captions = !!clip.caption; // each caption is timed to speech, so they move alone
      const touching = orig.start < 0.02 || !!M.before(p, clip);
      const x0 = e.clientX, y0 = e.clientY;
      let moved = false;
      this.track((ev) => {
        if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
        moved = true;
        const c = M.getClip(app.project, clip.id);
        if (!c) return;
        // Work from where everything was when the drag began.
        Object.assign(c, JSON.parse(JSON.stringify(orig)));
        for (const o of p.clips) o.start = starts.get(o.id);
        const follow = app.prefs.follow && !captions;
        const dt = (ev.clientX - x0) / this.zoom;
        const tol = ev.altKey || !app.prefs.snap ? -1 : SNAP_PX / this.zoom;
        const head = [app.player.t];
        for (const o of p.clips) {
          const b = o.kind === 'audio' && o !== c ? M.beatTimes(p, o) : [];
          if (b.length > 1 && (b[1] - b[0]) * this.zoom > 24) head.push(...b); // snap to the beat, unless they are all bunched up
        }
        // Clips that are about to move along are no use as something to snap to.
        const fixed = follow ? { clips: p.clips.filter((o) => o.track !== c.track || o.start < c.start) } : p;
        let line = null;
        if (mode === 'move') {
          let start = orig.start + dt;
          const a = M.snap(fixed, start, tol, c.id, head);
          const b = M.snap(fixed, start + c.dur, tol, c.id, head);
          if (a !== null && (b === null || Math.abs(a - start) <= Math.abs(b - start - c.dur))) { start = a; line = a; }
          else if (b !== null) { start = b - c.dur; line = b; }
          const over = p.tracks.find((t) => t.id === this.trackAt(ev.clientY));
          // A video dropped on a sound track is just its sound, and gets its picture back above.
          if (over && over.type !== M.trackType(c.kind)) M.setPicture(p, c, over.type === 'visual');
          if (over && over.type === M.trackType(c.kind)) c.track = over.id;
          if (follow && c.track === orig.track) M.moveWithLater(p, c.id, start);
          else c.start = M.nearestFree(p, c.track, start, c.dur, c.id);
        } else {
          let t = (mode === 'left' ? orig.start : M.clipEnd(orig)) + dt;
          if (mode === 'right' && M.isTimed(c)) head.push(c.start + (M.getMedia(p, c.mediaId).duration - c.in) / c.speed); // where the footage ends
          const s = M.snap(fixed, t, tol, c.id, head);
          if (s !== null) { t = s; line = s; }
          mode === 'left' ? M.stretchStart(p, c.id, t, follow) : M.stretchEnd(p, c.id, t, follow);
        }
        this.sizing = mode === 'move' ? null : c.id; // shows the length on the clip
        this.showSnap(line);
        this.render();
        app.player.refresh();
      }, () => {
        this.showSnap(null);
        this.sizing = null;
        if (moved) {
          const c = M.getClip(app.project, clip.id);
          const gap = c && mode === 'left' && app.prefs.follow && !captions && touching ? c.start - orig.start : 0;
          if (gap > 0.001) M.moveWithLater(app.project, c.id, orig.start); // shortened from the front: close up
          app.commit();
        } else if (mode === 'move') {
          // A click also brings the clip into view, so changes to it can be seen.
          const t = this.timeAt(x0);
          if (app.player.t < clip.start || app.player.t >= M.clipEnd(clip)) app.player.seek(Math.min(t, M.clipEnd(clip) - 0.05));
        }
      });
    }

    grabFx(e, clip, id, mode) {
      if (e.button !== 0 || (e.pointerType === 'touch' && this.app.selected !== clip.id)) return;
      e.preventDefault();
      e.stopPropagation();
      const app = this.app;
      app.select(clip.id);
      const [a, b] = M.fxSpan(clip, id), x0 = e.clientX;
      let moved = false;
      this.track((ev) => {
        if (!moved && Math.abs(ev.clientX - x0) < 3) return;
        moved = true;
        const c = M.getClip(app.project, clip.id);
        if (!c) return;
        let d = (ev.clientX - x0) / this.zoom;
        if (mode === 'move') {
          d = Math.min(c.dur - b, Math.max(-a, d));
          M.setFxSpan(c, id, a + d, b + d);
        } else if (mode === 'left') M.setFxSpan(c, id, Math.min(a + d, b - M.MIN_DUR), b);
        else M.setFxSpan(c, id, a, b + d);
        this.render();
        app.refreshPanel();
        app.player.refresh();
      }, () => { if (moved) app.commit(); });
    }

    grabKey(e, clip, key) {
      if (e.button !== 0 || (e.pointerType === 'touch' && this.app.selected !== clip.id)) return;
      e.preventDefault();
      e.stopPropagation();
      const app = this.app, x0 = e.clientX, t0 = key.t;
      app.player.pause();
      app.select(clip.id);
      const show = () => app.player.seek(Math.min(clip.start + key.t, M.clipEnd(clip) - 0.02));
      show();
      const i = clip.keys.indexOf(key), before = clip.keys[i - 1], after = clip.keys[i + 1];
      const lo = Math.max(0, before ? before.t + 0.1 : 0), hi = Math.min(clip.dur, after ? after.t - 0.1 : clip.dur);
      let moved = false;
      this.track((ev) => {
        if (!moved && Math.abs(ev.clientX - x0) < 3) return;
        moved = true;
        key.t = Math.max(lo, Math.min(hi, t0 + (ev.clientX - x0) / this.zoom));
        show();
        this.render();
      }, () => { if (moved) app.commit(); });
    }

    showSnap(t) {
      this.dom.snap.hidden = t === null;
      if (t !== null) this.dom.snap.style.left = this.x(t) + 'px';
    }

    render() {
      const { heads, tracks, inner, scroll } = this.dom;
      const p = this.app.project;
      const width = Math.max(scroll.clientWidth, this.x(M.duration(p)) + scroll.clientWidth * 0.5);
      inner.style.width = width + 'px';

      heads.replaceChildren(...p.tracks.map((t) => {
        const h = el('div', 'head ' + t.type + (t.off ? ' off' : ''));
        h.append(el('span', 'head-name', t.name));
        const spare = p.tracks.filter((o) => o.type === t.type).length > 1 && !p.clips.some((c) => c.track === t.id);
        const isMain = t === p.tracks.filter((o) => o.type === 'visual').pop();
        if (spare && !isMain) {
          const x = el('button', 'icon', '×');
          x.title = 'Remove empty track';
          x.setAttribute('aria-label', 'Remove empty track ' + t.name);
          x.onclick = () => { p.tracks = p.tracks.filter((o) => o !== t); this.app.commit(); };
          h.append(x);
        }
        const b = el('button', 'icon');
        b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + (t.type === 'audio'
          ? '<path d="M4 10v4h4l5 4V6L8 10z"/>' + (t.off ? '<path d="M17 10l4 4M21 10l-4 4"/>' : '<path d="M16.500 9a4 4 0 0 1 0 6M19 6.500a8 8 0 0 1 0 11"/>')
          : '<path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="2.800"/>' + (t.off ? '<path d="M4 20L20 4"/>' : '')) + '</svg>';
        b.title = t.type === 'audio' ? 'Mute or unmute this track' : 'Hide or show this track';
        b.setAttribute('aria-label', t.name + ' track');
        b.setAttribute('aria-pressed', String(!t.off));
        b.onclick = () => { t.off = !t.off; this.app.commit(); };
        h.append(b);
        return h;
      }));

      const cuts = M.cuts(p);
      tracks.replaceChildren(...p.tracks.map((t) => {
        const row = el('div', 'row ' + t.type + (t.off ? ' off' : ''));
        row.dataset.track = t.id;
        for (const c of M.onTrack(p, t.id)) row.append(this.clipEl(p, c));
        for (const c of cuts) {
          if (c.track !== t.id || c.dur * this.zoom < 44) continue;
          const tr = M.transOf(p, c);
          const b = el('button', 'cut' + (tr ? ' on' : ''));
          b.style.left = this.x(c.start) + 'px';
          b.title = tr ? 'Change this transition' : 'Add a transition';
          b.setAttribute('aria-label', b.title);
          b.addEventListener('pointerdown', (e) => e.stopPropagation());
          b.onclick = () => { this.app.select(c.id); this.app.player.seek(c.start); this.app.openTab('transitions'); };
          row.append(b);
        }
        return row;
      }));
      this.drawRuler();
      this.movePlayhead(this.app.player.t);
    }

    clipEl(p, c) {
      const w = Math.max(3, c.dur * this.zoom);
      const n = el('div', `clip ${c.kind}` + (c.id === this.app.selected ? ' selected' : ''));
      n.dataset.clip = c.id;
      n.style.left = this.x(c.start) + 'px';
      n.style.width = w + 'px';
      const media = c.mediaId && M.getMedia(p, c.mediaId);
      if (media && w > 12) this.paint(n, c, media, w);
      const label = c.kind === 'text' ? c.text.value.replace(/\s+/g, ' ') : c.kind === 'sticker' ? c.sticker.id : media.name;
      if (this.sizing === c.id) n.append(el('span', 'clip-size', c.dur.toFixed(1) + 's'));
      n.append(el('span', 'clip-label', (c.speed !== 1 ? c.speed + '× ' : '') + label));
      n.title = label;
      for (const side of ['left', 'right']) {
        const h = el('i', 'trim ' + side);
        h.title = 'Drag to make this shorter or longer';
        h.addEventListener('pointerdown', (e) => this.grab(e, c, side));
        n.append(h);
      }
      n.addEventListener('pointerdown', (e) => this.grab(e, c, 'move'));
      // A diamond for each keyframe.
      if (w > 30 && c.kind !== 'audio') for (const k of c.keys || []) {
        if (k.t < 0 || k.t > c.dur) continue;
        const d = el('b', 'key');
        d.style.left = Math.max(8, Math.min(w - 8, k.t * this.zoom)) + 'px';
        d.title = 'Keyframe. Drag to change when it happens.';
        d.addEventListener('pointerdown', (e) => this.grabKey(e, c, k));
        n.append(d);
      }
      // One bar for each effect: drag its ends to make it shorter or longer, or drag it along.
      if (media && c.kind !== 'audio' && w > 60) HC.fx.active(c).slice(0, 3).forEach(([fx], i) => {
        const [a, b] = M.fxSpan(c, fx.id);
        const bar = el('div', 'fx-bar', fx.name);
        bar.dataset.fx = fx.id;
        // Kept clear of the clip's own edges, so those can always be grabbed.
        const x1 = Math.max(EDGE, a * this.zoom), x2 = Math.min(w - EDGE, b * this.zoom);
        bar.style.left = x1 + 'px';
        bar.style.width = Math.max(10, x2 - x1) + 'px';
        bar.style.bottom = i * 13 + 1 + 'px';
        bar.title = `${fx.name}: ${(b - a).toFixed(1)}s. Drag an end to change how long it lasts.`;
        for (const side of ['left', 'right']) {
          const h = el('i', side);
          h.addEventListener('pointerdown', (e) => this.grabFx(e, c, fx.id, side));
          bar.append(h);
        }
        bar.addEventListener('pointerdown', (e) => this.grabFx(e, c, fx.id, 'move'));
        n.append(bar);
      });
      return n;
    }

    /** Film strip and waveform. Only the part in view is painted, so long clips stay cheap. */
    paint(node, c, media, w) {
      const s = HC.media.store.get(media.id);
      if (!s) return;
      const scroll = this.dom.scroll;
      const from = Math.max(0, scroll.scrollLeft - 1000 - this.x(c.start));
      const to = Math.min(w, scroll.scrollLeft + scroll.clientWidth + 1000 - this.x(c.start));
      if (to <= from) return;
      const cv = document.createElement('canvas');
      const H = HC.media.THUMB_H;
      cv.width = Math.ceil(to - from);
      cv.height = H;
      cv.style.left = from + 'px';
      const g = cv.getContext('2d');
      const pics = c.kind === 'audio' ? null : media.kind === 'image' ? [s.img] : s.thumbs;
      if (pics && pics.length) {
        const tw = Math.max(8, (H * media.w) / media.h);
        for (let x = Math.floor(from / tw) * tw; x < to; x += tw) {
          const at = media.kind === 'image' ? 0 : (c.in + ((x + tw / 2) / this.zoom) * c.speed) / media.duration;
          g.drawImage(pics[Math.max(0, Math.min(pics.length - 1, Math.floor(at * pics.length)))], x - from, 0, tw, H);
        }
      }
      if (s.peaks) {
        const audio = c.kind === 'audio';
        const base = audio ? H - 2 : H, top = audio ? H - 18 : 14;
        g.fillStyle = audio ? 'rgba(255,255,255,.62)' : 'rgba(255,255,255,.7)';
        for (let x = 0; x < cv.width; x += 2) {
          const k = (t) => Math.floor((c.in + (t / this.zoom) * c.speed) * HC.media.PEAKS_PER_SEC);
          let v = 0;
          for (let i = k(x + from), n = Math.max(i + 1, k(x + from + 2)); i < n; i++) v = Math.max(v, s.peaks[i] || 0);
          const h = Math.min(1, v * c.volume) * top;
          g.fillRect(x, base - h, 1, h);
        }
      }
      if (c.kind === 'audio' && media.beats) {
        g.fillStyle = 'rgba(255,214,122,.95)';
        const gap = media.beats.length > 1 ? ((media.beats[1] - media.beats[0]) / c.speed) * this.zoom : 99;
        const each = Math.max(1, Math.ceil(8 / gap)); // no solid line of dots when zoomed out
        media.beats.forEach((b, i) => {
          const x = ((b - c.in) / c.speed) * this.zoom - from;
          if (i % each === 0 && x >= 0 && x < cv.width) g.fillRect(x - 1, 20, 2, 7);
        });
      }
      node.append(cv);
    }

    drawRuler() {
      const { ruler, scroll } = this.dom;
      const w = scroll.clientWidth, h = 24, dpr = window.devicePixelRatio || 1;
      if (!w) return;
      ruler.style.width = w + 'px';
      ruler.width = w * dpr;
      ruler.height = h * dpr;
      const g = ruler.getContext('2d');
      g.scale(dpr, dpr);
      const css = getComputedStyle(ruler);
      g.fillStyle = g.strokeStyle = css.getPropertyValue('--muted');
      g.font = '11px ' + css.getPropertyValue('--font');
      const step = [0.1, 0.5, 1, 2, 5, 10, 30, 60, 120, 300, 600].find((s) => s * this.zoom >= 64) || 1200;
      const left = scroll.scrollLeft;
      const sub = step / 5;
      for (let i = Math.max(0, Math.floor((left - PAD) / this.zoom / sub)); ; i++) {
        const x = this.x(i * sub) - left;
        if (x > w) break;
        const major = i % 5 === 0;
        g.fillRect(Math.round(x), major ? 12 : 18, 1, major ? 12 : 6);
        if (major) g.fillText(HC.time(i * sub, step < 1), x + 4, 11);
      }
    }

    movePlayhead(t, follow) {
      const x = this.x(t);
      this.dom.playhead.style.transform = `translateX(${x}px)`;
      const s = this.dom.scroll;
      if (follow && (x < s.scrollLeft || x > s.scrollLeft + s.clientWidth - 40)) {
        s.scrollLeft = x - 80;
        this.render();
      }
    }
  }

  /** 75.5 -> "1:15.5" */
  HC.time = (t, tenths) => {
    const v = tenths ? Math.round(t * 10) / 10 : Math.floor(t + 1e-6);
    const m = Math.floor(v / 60), s = v - m * 60;
    return m + ':' + (tenths ? s.toFixed(1).padStart(4, '0') : String(s).padStart(2, '0'));
  };
  HC.el = el;
  HC.Timeline = Timeline;
})(globalThis.HC);
