/* HorizonCut: preview playback. Each video/audio clip near the playhead gets its own
 * media element; a shared clock keeps them lined up. */
(function (HC) {
  'use strict';
  const M = HC.model;

  class Player {
    constructor(canvas, getProject) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.project = getProject;
      this.t = 0;
      this.playing = false;
      this.els = new Map(); // clip id -> {el, gain}
      this.masks = new Map(); // clip id -> {canvas, at, busy}
      this.onTick = () => {};
      this.scrubbing = false;
      // The clip being edited. While paused it is shown in full, or a fade in would hide it at its first frame.
      this.editing = () => null;
      this.onError = () => {};
      this.audio = null;
      this.queued = false;
    }

    /** Redraws on the next frame, however many times it is called. */
    refresh() {
      if (this.queued) return;
      this.queued = true;
      requestAnimationFrame(() => {
        this.queued = false;
        this.sync();
        this.draw();
      });
    }

    draw() {
      HC.render.draw(this.ctx, this.project(), this.shownTime(), (c) => {
        const s = HC.media.store.get(c.mediaId);
        if (!s) return null;
        if (c.kind === 'image') return s.img;
        const e = this.els.get(c.id);
        if (e && e.el.readyState >= 2 && !e.el.seeking) {
          this.keep(e);
          return e.el;
        }
        // Still loading or jumping: show the last good frame, or a thumbnail, never nothing.
        if (e && e.held) return e.held;
        if (!s.thumbs || !s.thumbs.length) return null;
        const at = M.sourceTime(c, this.t) / M.getMedia(this.project(), c.mediaId).duration;
        return s.thumbs[Math.min(s.thumbs.length - 1, Math.max(0, Math.floor(at * s.thumbs.length)))];
      }, (c, src) => this.mask(c, src), this.playing || this.scrubbing ? null : this.editing());
    }

    /** At the very end, stay on the last frame instead of going blank. */
    shownTime() {
      const end = M.duration(this.project());
      return end && this.t >= end - 0.001 ? Math.max(0, end - 0.002) : this.t;
    }

    keep(e) {
      const v = e.el;
      if (e.heldAt === v.currentTime) return;
      const k = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight));
      const w = Math.round(v.videoWidth * k), h = Math.round(v.videoHeight * k);
      if (!w || !h) return;
      e.held = e.held || document.createElement('canvas');
      if (e.held.width !== w || e.held.height !== h) { e.held.width = w; e.held.height = h; }
      e.held.getContext('2d').drawImage(v, 0, 0, w, h);
      e.heldAt = v.currentTime;
    }

    /** The latest person mask for a clip. Asks for a newer one in the background when needed. */
    mask(c, src) {
      let m = this.masks.get(c.id);
      if (!m) this.masks.set(c.id, (m = { canvas: null, at: null, busy: false }));
      const at = c.kind === 'image' ? 0 : src.currentTime;
      if (at !== undefined && !m.busy && m.at !== at) {
        m.busy = true;
        HC.ai.person(src).then((canvas) => {
          m.canvas = canvas;
          m.at = at;
          if (!this.playing) this.refresh();
        }, (e) => { m.at = at; this.onError(e); }).finally(() => { m.busy = false; });
      }
      return m.canvas;
    }

    seek(t) {
      this.t = Math.max(0, t);
      if (this.playing) this.anchor();
      this.onTick(this.t);
      this.refresh();
    }

    anchor() {
      this.t0 = this.t;
      this.clock0 = performance.now();
    }

    /** Plays one stretch, to show off a new animation or transition. */
    playPart(from, to) {
      this.pause();
      this.seek(from);
      this.play(to);
    }

    play(until = null) {
      this.until = until;
      const end = M.duration(this.project());
      if (!end || this.playing) return;
      if (!this.audio) {
        const AC = window.AudioContext || window.webkitAudioContext;
        this.audio = new AC();
      }
      this.audio.resume();
      for (const e of this.els.values()) this.wire(e);
      if (this.t >= end - 0.03) this.t = 0;
      this.playing = true;
      this.anchor();
      const loop = () => {
        if (!this.playing) return;
        this.t = this.t0 + (performance.now() - this.clock0) / 1000;
        const stop = M.duration(this.project());
        if (this.until !== null && this.t >= this.until) {
          this.pause();
          return;
        }
        if (this.t >= stop) {
          this.t = stop;
          this.pause();
          this.onTick(this.t);
          return;
        }
        this.sync();
        this.draw();
        this.onTick(this.t);
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    }

    pause() {
      this.playing = false;
      for (const { el } of this.els.values()) el.pause();
      this.refresh();
      this.onTick(this.t);
    }

    toggle() { this.playing ? this.pause() : this.play(); }

    wire(e) {
      if (e.gain || !this.audio) return;
      e.gain = this.audio.createGain();
      this.audio.createMediaElementSource(e.el).connect(e.gain).connect(this.audio.destination);
    }

    drop(id) {
      const e = this.els.get(id);
      this.els.delete(id);
      this.masks.delete(id);
      e.el.pause();
      e.el.removeAttribute('src');
      e.el.load();
      if (e.gain) e.gain.disconnect();
    }

    ensure(c) {
      let e = this.els.get(c.id);
      if (e) return e;
      const el = document.createElement(c.kind);
      el.preload = 'auto';
      el.playsInline = true;
      el.preservesPitch = false; // matches the export
      el.src = HC.media.store.get(c.mediaId).url;
      el.addEventListener('loadeddata', () => this.refresh());
      el.addEventListener('seeked', () => { if (!this.playing) this.refresh(); });
      e = { el, gain: null };
      this.els.set(c.id, e);
      this.wire(e);
      return e;
    }

    sync() {
      const p = this.project();
      const t = this.shownTime();
      const off = new Set(p.tracks.filter((k) => k.off).map((k) => k.id));
      const wanted = new Set();
      for (const c of p.clips) {
        if (!M.isTimed(c) || off.has(c.track) || !HC.media.store.has(c.mediaId)) continue;
        const cutAt = M.clipEnd(c);
        const end = cutAt + (c.kind === 'video' ? M.tail(p, c) : 0); // still showing during a transition
        if (t < c.start - 2 || t > end + 0.25) continue;
        wanted.add(c.id);
        const { el, gain } = this.ensure(c);
        if (el.playbackRate !== c.speed) el.playbackRate = c.speed;
        const active = t >= c.start && t < end;
        const last = M.getMedia(p, c.mediaId).duration - 0.02;
        const src = Math.min(active ? M.sourceTime(c, t) : c.in, last);
        if (this.playing && active && src < last) {
          if (gain) gain.gain.value = t < cutAt ? M.gainAt(c, t) : 0;
          if (el.paused) {
            if (Math.abs(el.currentTime - src) > 0.05) el.currentTime = src;
            el.play().catch(() => {});
          } else if (!el.seeking && Math.abs(el.currentTime - src) > 0.2 * Math.max(1, c.speed)) {
            el.currentTime = src;
          }
        } else {
          if (!el.paused) el.pause();
          // One seek at a time; 'seeked' refreshes again and picks up the latest position.
          if (!el.seeking && t <= end && !(el.ended && src >= last) && Math.abs(el.currentTime - src) > 0.005) el.currentTime = src;
        }
      }
      for (const id of [...this.els.keys()]) if (!wanted.has(id)) this.drop(id);
    }
  }

  HC.Player = Player;
})(globalThis.HC);
