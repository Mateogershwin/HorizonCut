/* Horizon-cut: preview playback. Each video/audio clip near the playhead gets its own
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
      this.els = new Map(); // clip id -> {el, gain, mediaId}
      this.onTick = () => {};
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
      HC.render.draw(this.ctx, this.project(), this.t, (c) => {
        const s = HC.media.store.get(c.mediaId);
        if (!s) return null;
        if (c.kind === 'image') return s.img;
        const e = this.els.get(c.id);
        return e && e.el.readyState >= 2 ? e.el : null;
      });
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

    play() {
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
      const t = this.t;
      const off = new Set(p.tracks.filter((k) => k.off).map((k) => k.id));
      const wanted = new Set();
      for (const c of p.clips) {
        if (!M.isTimed(c) || off.has(c.track) || !HC.media.store.has(c.mediaId)) continue;
        const end = M.clipEnd(c);
        if (t < c.start - 2 || t > end + 0.25) continue;
        wanted.add(c.id);
        const { el, gain } = this.ensure(c);
        if (el.playbackRate !== c.speed) el.playbackRate = c.speed;
        const active = t >= c.start && t < end;
        const src = active ? M.sourceTime(c, t) : c.in;
        if (this.playing && active) {
          if (gain) gain.gain.value = M.gainAt(c, t);
          if (el.paused) {
            if (Math.abs(el.currentTime - src) > 0.05) el.currentTime = src;
            el.play().catch(() => {});
          } else if (!el.seeking && Math.abs(el.currentTime - src) > 0.2 * Math.max(1, c.speed)) {
            el.currentTime = src;
          }
        } else {
          if (!el.paused) el.pause();
          // One seek at a time; 'seeked' refreshes again and picks up the latest position.
          if (!el.seeking && t <= end && Math.abs(el.currentTime - src) > 0.005) el.currentTime = src;
        }
      }
      for (const id of [...this.els.keys()]) if (!wanted.has(id)) this.drop(id);
    }
  }

  HC.Player = Player;
})(globalThis.HC);
