/* HorizonCut: the settings panel for the selected clip (or the project when nothing is selected). */
(function (HC) {
  'use strict';
  const M = HC.model;
  const el = HC.el;
  const pct = (v) => Math.round(v * 100) + '%';
  const sec = (v) => v.toFixed(1) + 's';

  /** Sliders, menus and so on that edit `this.c`. The side panels use these too. */
  class Controls {
    constructor(app, root, target) {
      this.app = app;
      this.root = root;
      this.target = target;
      this.updaters = [];
      this.open = {};
    }
    get c() { return this.target(); }
    num(k) {
      if (!['x', 'y', 'scale', 'rotation', 'opacity'].includes(k)) return [() => this.c[k], (v) => { this.c[k] = v; }];
      // These can have keyframes, so it depends on where the playhead is.
      return [() => M.pose(this.c, this.local())[k], (v) => M.setPose(this.c, this.local(), { [k]: v })];
    }
    /** Seconds from the clip's start to the playhead. */
    local() { return Math.min(this.c.dur, Math.max(0, this.app.player.t - this.c.start)); }

    section(title) {
      const s = el('details', 'group');
      s.open = this.open[title] !== false;
      s.ontoggle = () => { this.open[title] = s.open; };
      s.append(el('summary', '', title));
      this.root.append(s);
      return s;
    }

    field(parent, label, input, read) {
      const row = el('label', 'field');
      row.append(el('span', '', label), input);
      if (read) row.append(read);
      parent.append(row);
      return row;
    }

    slider(parent, label, min, max, step, get, set, fmt, reset, onCommit) {
      const i = el('input');
      const top = typeof max === 'function' ? () => (this.c ? max() : 10) : () => max; // some limits depend on the clip
      Object.assign(i, { type: 'range', min, max: top(), step });
      const out = el('output');
      const show = () => {
        i.max = top();
        const v = +get();
        if (document.activeElement !== i || +i.value !== v) i.value = v;
        out.textContent = fmt(v);
      };
      i.oninput = () => { set(+i.value); show(); this.app.live(); };
      i.onchange = () => { if (onCommit) onCommit(); this.app.change(); };
      const row = this.field(parent, label, i, out);
      row.title = 'Double-click to reset';
      row.ondblclick = (e) => { e.preventDefault(); set(reset); if (onCommit) onCommit(); this.app.change(); };
      this.updaters.push(show);
    }

    select(parent, label, options, get, set) {
      const s = el('select');
      for (const [v, text] of options) s.append(new Option(text, v));
      s.onchange = () => { set(s.value); this.app.change(); };
      this.field(parent, label, s);
      this.updaters.push(() => { s.value = get(); });
    }

    color(parent, label, get, set) {
      const i = el('input');
      i.type = 'color';
      i.oninput = () => { set(i.value); this.app.live(); };
      i.onchange = () => this.app.change();
      this.field(parent, label, i);
      this.updaters.push(() => { i.value = get(); });
    }

    toggles(parent, items) {
      const row = el('div', 'toggles');
      for (const [label, get, set] of items) {
        const b = el('button', '', label);
        b.onclick = () => { set(!get()); this.app.change(); };
        this.updaters.push(() => b.setAttribute('aria-pressed', String(!!get())));
        row.append(b);
      }
      parent.append(row);
    }

  }

  /** The panel on the right: settings for the selected clip. */
  class Inspector extends Controls {
    constructor(app, root) {
      super(app, root, () => M.getClip(app.project, app.selected));
      this.key = null;
      this.open = { Position: false };
    }

    /** Rebuilds when the selection changes; otherwise only updates values, keeping focus. */
    render(force) {
      const { project: p, selected } = this.app;
      const c = selected && M.getClip(p, selected);
      const key = c ? c.id + c.kind + Object.keys(c.fx || {}) + M.hasKeys(c) : 'project';
      if (key !== this.key || force) {
        this.key = key;
        this.updaters = [];
        this.root.replaceChildren();
        if (c) this.clip(c);
        else this.root.append(el('p', 'hint', 'Click a clip on the timeline to change it.'));
      }
      for (const u of this.updaters) u();
    }

    clip(c0) {
      const num = (k) => this.num(k);
      const media = c0.mediaId && M.getMedia(this.app.project, c0.mediaId);
      if (media && media.kind === 'video') this.picture();
      this.length(c0);
      if (c0.kind === 'text') this.text();
      if (c0.mediaId && c0.kind !== 'audio') this.effects(c0);

      if (c0.kind !== 'audio') {
        this.keyframes();
        const s = this.section('Position');
        this.slider(s, 'Size', 0.05, 4, 0.01, ...num('scale'), pct, 1);
        this.slider(s, 'Across', -1, 1, 0.005, ...num('x'), pct, 0);
        this.slider(s, 'Down', -1, 1, 0.005, ...num('y'), pct, 0);
        this.slider(s, 'Rotate', -180, 180, 1, ...num('rotation'), (v) => v + '°', 0);
        this.slider(s, 'Opacity', 0, 1, 0.01, ...num('opacity'), pct, 1);
        if (c0.kind !== 'text') {
          this.select(s, 'Fit', [['contain', 'Show all of it'], ['cover', 'Fill the frame']], ...num('fit'));
        }
      }

      if (M.isTimed(c0)) {
        const s = this.section('Speed and sound');
        // Applied on release: it moves the clips after this one.
        let pending = null;
        this.slider(s, 'Speed', 0.25, 4, 0.05,
          () => (pending === null ? this.c.speed : pending), (v) => { pending = v; },
          (v) => v.toFixed(2) + '×', 1,
          () => { M.setSpeed(this.app.project, this.c.id, pending, this.app.prefs.follow); pending = null; });
        const a = s;
        this.slider(a, 'Volume', 0, 2, 0.01, ...num('volume'), pct, 1);
        this.slider(a, 'Fade in', 0, 5, 0.1, ...num('fadeIn'), sec, 0);
        this.slider(a, 'Fade out', 0, 5, 0.1, ...num('fadeOut'), sec, 0);
      }

      if (c0.kind === 'sticker' && HC.stickers.SHAPES[c0.sticker.id]) {
        this.color(this.section('Sticker'), 'Colour', () => this.c.sticker.color, (v) => { this.c.sticker.color = v; });
      }
    }

    /** For videos: the picture and its sound, or only the sound. */
    picture() {
      const s = this.section('Show');
      const row = el('div', 'segments two');
      for (const [on, label] of [[true, 'Picture and sound'], [false, 'Sound only']]) {
        const b = el('button', '', label);
        b.onclick = () => { M.showPicture(this.app.project, this.c.id, on); this.app.change(this.c); };
        this.updaters.push(() => b.setAttribute('aria-pressed', String((this.c.kind === 'video') === on)));
        row.append(b);
      }
      s.append(row, el('p', 'hint after', 'You can also drag a video down to an Audio track to keep just its sound, and back up to see it again.'));
    }

    keyframes() {
      const s = this.section('Keyframes');
      const row = el('div', 'keys');
      const back = el('button', '', '‹'), add = el('button', 'key-add'), next = el('button', '', '›');
      back.setAttribute('aria-label', 'Go to the keyframe before');
      next.setAttribute('aria-label', 'Go to the next keyframe');
      const inside = () => this.c.keys.filter((k) => k.t >= 0 && k.t <= this.c.dur);
      const beside = (way) => {
        const list = inside().filter((k) => (k.t - this.local()) * way > 0.02);
        return way > 0 ? list[0] : list[list.length - 1];
      };
      const go = (k) => { this.app.player.pause(); this.app.player.seek(Math.min(this.c.start + k.t, M.clipEnd(this.c) - 0.02)); };
      back.onclick = () => go(beside(-1));
      next.onclick = () => go(beside(1));
      add.onclick = () => { this.open.Position = true; this.app.toggleKey(); };
      row.append(back, add, next);
      const say = el('p', 'hint after');
      const more = el('div');
      this.select(more, 'Movement', [['smooth', 'Smooth'], ['steady', 'Steady']], ...this.num('keyMove'));
      const clear = el('button', 'wide', 'Remove all keyframes');
      clear.onclick = () => { Object.assign(this.c, M.pose(this.c, this.local()), { keys: [] }); this.app.change(this.c); };
      more.append(clear);
      s.append(row, say, more);
      this.updaters.push(() => {
        const n = this.c.keys.length, on = !!M.keyAt(this.c, this.local());
        add.textContent = on ? 'Remove this keyframe' : 'Add keyframe';
        back.disabled = !beside(-1);
        next.disabled = !beside(1);
        more.hidden = !n;
        say.textContent = !n ? 'Make it move: add a keyframe, go to another moment, then change the size or position.'
          : n === 1 ? 'Now go to another moment and move or resize it on the picture. A second keyframe is added for you.'
            : 'It moves between the diamonds on the timeline. Drag a diamond to change when.';
      });
    }

    length(c0) {
      const s = this.section('Length');
      const set = (v) => { M.setLength(this.app.project, this.c.id, v, this.app.prefs.follow); this.app.change(); };
      const row = el('div', 'length');
      const less = el('button', '', '−'), more = el('button', '', '+');
      less.setAttribute('aria-label', 'One second shorter');
      more.setAttribute('aria-label', 'One second longer');
      less.onclick = () => set(Math.max(0.5, this.c.dur - 1));
      more.onclick = () => set(this.c.dur + 1);
      const n = el('input');
      Object.assign(n, { type: 'number', min: 0.1, step: 0.1 });
      n.setAttribute('aria-label', 'Length in seconds');
      n.onchange = () => { if (+n.value > 0) set(Math.min(3600, +n.value)); else n.value = this.c.dur.toFixed(1); };
      row.append(less, n, el('span', '', 'seconds'), more);
      s.append(row);
      const note = el('p', 'hint');
      s.append(note);
      this.updaters.push(() => {
        const c = this.c;
        if (document.activeElement !== n) n.value = c.dur.toFixed(1);
        if (!M.isTimed(c)) { note.hidden = true; return; }
        const left = (M.getMedia(this.app.project, c.mediaId).duration - c.in) / c.speed - c.dur;
        more.disabled = c.kind === 'audio' && left < 0.01;
        note.hidden = left > 0.01;
        note.textContent = c.kind === 'audio' ? 'This is all of the sound there is.'
          : left < -0.05 ? `Holds the last frame for ${(-left).toFixed(1)}s.` : 'All of the footage is used. Longer will hold the last frame.';
      });
    }

    effects(c0) {
      const s = this.section('Crop and effects');
      const crop = el('button', 'wide', 'Crop');
      crop.onclick = () => this.app.crop();
      const frame = el('button', 'wide', 'Background');
      frame.onclick = () => this.app.openTab('background');
      s.append(crop, frame);
      const on = HC.fx.active(c0);
      if (!on.length) s.append(el('p', 'hint after', 'Add blurs and AI effects from the Effects tab.'));
      for (const [e] of on) {
        const row = el('div', 'fx-row');
        if (e.fixed) row.append(el('span', 'fx-name', e.name));
        else {
          this.slider(row, e.name, 0.02, 1, 0.01, () => this.c.fx[e.id], (v) => { this.c.fx[e.id] = v; }, e.fmt || pct, e.def || HC.fx.DEFAULT);
        }
        const x = el('button', 'icon', '×');
        x.setAttribute('aria-label', 'Remove ' + e.name);
        x.onclick = () => { delete this.c.fx[e.id]; delete this.c.fxAt[e.id]; this.app.change(); };
        row.append(x);
        s.append(row);
        const span = () => M.fxSpan(this.c, e.id);
        const len = () => { const [a, b] = span(); return b - a; };
        const when = el('div', 'fx-when');
        this.slider(when, 'Starts at', 0, () => Math.max(0.1, this.c.dur - 0.1), 0.1, () => span()[0], (v) => M.setFxSpan(this.c, e.id, v, v + len()), sec, 0);
        this.slider(when, 'Lasts', 0.1, () => this.c.dur, 0.1, len, (v) => {
          // Longer than the room left: start earlier, so it can still grow to the whole clip.
          const from = Math.max(0, Math.min(span()[0], this.c.dur - v));
          M.setFxSpan(this.c, e.id, from, from + v);
        }, sec, c0.dur);
        if (e.touch) {
          const b = el('button', 'wide', 'Choose where the touch starts');
          b.onclick = () => this.app.pickPoint(e.id);
          when.append(b);
        }
        s.append(when);
      }
    }

    text() {
      const prop = (k) => [() => this.c.text[k], (v) => { this.c.text[k] = v; }];
      const s = this.section('Text');
      const area = el('textarea');
      area.rows = 3;
      area.id = 'text-value';
      area.setAttribute('aria-label', 'Text');
      area.oninput = () => { this.c.text.value = area.value; this.app.live(); };
      area.onchange = () => this.app.change();
      s.append(area);
      this.updaters.push(() => { if (document.activeElement !== area) area.value = this.c.text.value; });
      this.select(s, 'Font', Object.entries(HC.render.FONTS).map(([k, v]) => [k, v[0]]), ...prop('font'));
      this.slider(s, 'Text size', 20, 300, 1, ...prop('size'), (v) => String(v), 90);
      this.color(s, 'Colour', ...prop('color'));
      this.select(s, 'Align', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']], ...prop('align'));
      this.toggles(s, [
        ['Bold', ...prop('bold')], ['Italic', ...prop('italic')], ['Shadow', ...prop('shadow')], ['Box', ...prop('box')],
      ]);
      this.color(s, 'Box colour', ...prop('boxColor'));
      this.slider(s, 'Outline', 0, 10, 0.5, ...prop('outline'), (v) => String(v), 0);
      this.color(s, 'Outline colour', ...prop('outlineColor'));
      this.select(s, 'Words', [['none', 'All at once'], ['karaoke', 'Colour each word'], ['box', 'Box each word'], ['reveal', 'One by one']], ...prop('words'));
      this.color(s, 'Word colour', ...prop('accent'));
    }
  }

  HC.Controls = Controls;
  HC.Inspector = Inspector;
})(globalThis.HC);
