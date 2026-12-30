/* HorizonCut: the settings panel for the selected clip (or the project when nothing is selected). */
(function (HC) {
  'use strict';
  const M = HC.model;
  const el = HC.el;
  const pct = (v) => Math.round(v * 100) + '%';
  const sec = (v) => v.toFixed(1) + 's';

  class Inspector {
    constructor(app, root) {
      this.app = app;
      this.root = root;
      this.key = null;
      this.updaters = [];
      this.open = { Shortcuts: false, Position: false, Animation: false, Look: false, 'Speed and sound': true };
    }

    /** Rebuilds when the selection changes; otherwise only updates values, keeping focus. */
    render(force) {
      const { project: p, selected } = this.app;
      const c = selected && M.getClip(p, selected);
      const key = c ? c.id + Object.keys(c.fx || {}) : 'project';
      if (key !== this.key || force) {
        this.key = key;
        this.updaters = [];
        this.root.replaceChildren();
        c ? this.clip(c) : this.project();
      }
      for (const u of this.updaters) u();
    }

    get c() { return M.getClip(this.app.project, this.app.selected); }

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
      Object.assign(i, { type: 'range', min, max, step });
      const out = el('output');
      const show = () => {
        const v = +get();
        if (document.activeElement !== i || +i.value !== v) i.value = v;
        out.textContent = fmt(v);
      };
      i.oninput = () => { set(+i.value); show(); this.app.live(); };
      i.onchange = () => { if (onCommit) onCommit(); this.app.commit(); };
      const row = this.field(parent, label, i, out);
      row.title = 'Double-click to reset';
      row.ondblclick = (e) => { e.preventDefault(); set(reset); if (onCommit) onCommit(); this.app.commit(); };
      this.updaters.push(show);
    }

    select(parent, label, options, get, set) {
      const s = el('select');
      for (const [v, text] of options) s.append(new Option(text, v));
      s.onchange = () => { set(s.value); this.app.commit(); };
      this.field(parent, label, s);
      this.updaters.push(() => { s.value = get(); });
    }

    color(parent, label, get, set) {
      const i = el('input');
      i.type = 'color';
      i.oninput = () => { set(i.value); this.app.live(); };
      i.onchange = () => this.app.commit();
      this.field(parent, label, i);
      this.updaters.push(() => { i.value = get(); });
    }

    toggles(parent, items) {
      const row = el('div', 'toggles');
      for (const [label, get, set] of items) {
        const b = el('button', '', label);
        b.onclick = () => { set(!get()); this.app.commit(); };
        this.updaters.push(() => b.setAttribute('aria-pressed', String(!!get())));
        row.append(b);
      }
      parent.append(row);
    }

    project() {
      const p = () => this.app.project;
      const s = this.section('Project');
      this.select(s, 'Size', [
        ['16:9', 'YouTube, X (16:9)'], ['9:16', 'TikTok, Reels, Shorts (9:16)'], ['4:5', 'Instagram post (4:5)'], ['1:1', 'Square (1:1)'],
      ], () => p().ratio, (v) => { p().ratio = v; });
      const f = this.section('Background and frame');
      const swatches = el('div', 'swatches');
      const add = (value, name, css) => {
        const b = el('button', 'swatch', value === 'blur' ? 'Blur' : '');
        b.style.background = css;
        b.title = name;
        b.setAttribute('aria-label', name + ' background');
        b.onclick = () => {
          p().background = value;
          if (!p().frame && value !== '#000000' && value !== 'blur') p().frame = 0.07; // so it can be seen
          this.app.commit();
        };
        this.updaters.push(() => b.setAttribute('aria-pressed', String(p().background === value)));
        swatches.append(b);
      };
      add('#000000', 'Black', '#000');
      add('#ffffff', 'White', '#fff');
      add('blur', 'Blurred video', '');
      for (const [name, c] of Object.entries(HC.render.GRADIENTS)) add('g:' + name, name, `linear-gradient(135deg, ${c})`);
      f.append(swatches);
      this.color(f, 'Own colour', () => (p().background[0] === '#' ? p().background : '#000000'), (v) => { p().background = v; });
      this.slider(f, 'Frame', 0, 0.25, 0.005, () => p().frame, (v) => { p().frame = v; }, (v) => pct(v * 4), 0);
      this.slider(f, 'Corners', 0, 0.15, 0.005, () => p().corners, (v) => { p().corners = v; }, (v) => pct(v / 0.15), 0.04);
      s.append(el('p', 'hint', 'Click a clip on the timeline to change it.'));
      const k = this.section('Shortcuts');
      const list = el('dl', 'keys');
      for (const [key, what] of [
        ['Space', 'Play or pause'], ['S', 'Split at playhead'], ['Delete', 'Delete clip'],
        ['Shift Delete', 'Delete and close gap'], ['Ctrl D', 'Duplicate'], ['Ctrl Z', 'Undo'],
        ['← →', 'One frame'], ['Shift ← →', 'One second'], ['Alt drag', 'Move without snapping'], ['Ctrl scroll', 'Zoom timeline'],
      ]) list.append(el('dt', '', key), el('dd', '', what));
      k.append(list);
    }

    clip(c0) {
      const num = (k) => [() => this.c[k], (v) => { this.c[k] = v; }];
      this.length(c0);
      if (c0.kind === 'text') this.text();
      if (c0.mediaId && c0.kind !== 'audio') this.effects(c0);

      if (c0.kind !== 'audio') {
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
          () => { M.setSpeed(this.app.project, this.c.id, pending); pending = null; });
        const a = s;
        this.slider(a, 'Volume', 0, 2, 0.01, ...num('volume'), pct, 1);
        this.slider(a, 'Fade in', 0, 5, 0.1, ...num('fadeIn'), sec, 0);
        this.slider(a, 'Fade out', 0, 5, 0.1, ...num('fadeOut'), sec, 0);
      }

      if (c0.kind !== 'audio') {
        const s = this.section('Animation');
        const kinds = [['none', 'None'], ['fade', 'Fade'], ['slide', 'Slide up'], ['side', 'Slide across'], ['zoom', 'Zoom']];
        this.select(s, 'In', kinds, ...num('animIn'));
        this.select(s, 'Out', kinds, ...num('animOut'));
        this.slider(s, 'Length', 0.1, 2, 0.1, ...num('animDur'), sec, 0.5);
      }

      if (c0.kind === 'video' || c0.kind === 'image') {
        const s = this.section('Look');
        const looks = el('div', 'looks');
        for (const [name, v] of Object.entries(HC.render.LOOKS)) {
          const b = el('button', '', name);
          b.onclick = () => { Object.assign(this.c, v); this.app.commit(); };
          this.updaters.push(() => b.setAttribute('aria-pressed', String(Object.keys(v).every((k) => this.c[k] === v[k]))));
          looks.append(b);
        }
        s.append(looks);
        this.slider(s, 'Brightness', 0, 2, 0.01, ...num('brightness'), pct, 1);
        this.slider(s, 'Contrast', 0, 2, 0.01, ...num('contrast'), pct, 1);
        this.slider(s, 'Colour', 0, 2, 0.01, ...num('saturation'), pct, 1);
        this.slider(s, 'Warmth', 0, 1, 0.01, ...num('warmth'), pct, 0);
        this.slider(s, 'Blur', 0, 40, 0.5, ...num('blur'), (v) => String(v), 0);
      }
    }

    length(c0) {
      const s = this.section('Length');
      const set = (v) => { M.setLength(this.app.project, this.c.id, v); this.app.commit(); };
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
      const frame = el('button', 'wide', 'Background and frame');
      frame.onclick = () => this.app.select(null); // those settings belong to the whole project
      s.append(crop, frame);
      const on = HC.fx.active(c0);
      if (!on.length) s.append(el('p', 'hint after', 'Add blurs and AI effects from the Effects tab.'));
      for (const [e] of on) {
        const row = el('div', 'fx-row');
        if (e.fixed) row.append(el('span', 'fx-name', e.name));
        else {
          this.slider(row, e.name, 0.02, 1, 0.01, () => this.c.fx[e.id], (v) => { this.c.fx[e.id] = v; }, pct, HC.fx.DEFAULT);
        }
        const x = el('button', 'icon', '×');
        x.setAttribute('aria-label', 'Remove ' + e.name);
        x.onclick = () => { delete this.c.fx[e.id]; this.app.commit(); };
        row.append(x);
        s.append(row);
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
      area.onchange = () => this.app.commit();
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
    }
  }

  HC.Inspector = Inspector;
})(globalThis.HC);
