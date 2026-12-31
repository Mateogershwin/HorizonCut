/* HorizonCut: the sidebar's panels, apart from Media. */
(function (HC) {
  'use strict';
  const M = HC.model;
  const el = HC.el;
  const $ = (id) => document.getElementById(id);
  const pct = (v) => Math.round(v * 100) + '%';
  const sec = (v) => v.toFixed(1) + 's';

  /** A searchable, filterable grid of moving tiles. */
  class Library {
    constructor(root, items, { paint, pose, pick, noun }) {
      this.items = items;
      this.cat = 'All';
      this.box = el('input', 'search');
      Object.assign(this.box, { type: 'search', placeholder: `Search ${items.length} ${noun}` });
      this.box.setAttribute('aria-label', `Search ${noun}`);
      this.box.oninput = () => this.filter();
      this.cats = el('div', 'chips');
      for (const c of ['All', ...new Set(items.map((i) => i.cat))]) {
        const b = el('button', '', c);
        b.onclick = () => { this.cat = c; this.filter(); };
        this.cats.append(b);
      }
      this.none = el('p', 'hint', 'Nothing matches. Try another word, like zoom or shake.');
      this.grid = el('div', 'fx-grid');
      this.tiles = new Map(items.map((i) => {
        const t = HC.fx.pictureTile(i.name, paint(i), () => pick(i.id === this.current ? 'none' : i.id), pose); // again to turn it off
        t.dataset.item = i.id;
        return [i.id, t];
      }));
      const clear = el('button', 'fx-tile none', 'None');
      clear.onclick = () => pick('none');
      this.tiles.set('none', clear);
      this.grid.append(clear, ...items.map((i) => this.tiles.get(i.id)));
      root.append(this.box, this.cats, this.none, this.grid);
      this.filter();
    }
    filter() {
      const words = this.box.value.toLowerCase().split(/\s+/).filter(Boolean);
      let n = 0;
      for (const i of this.items) {
        const ok = (this.cat === 'All' || i.cat === this.cat) && words.every((w) => i.find.includes(w));
        this.tiles.get(i.id).hidden = !ok;
        if (ok) n++;
      }
      this.none.hidden = n > 0;
      for (const b of this.cats.children) b.setAttribute('aria-pressed', String(b.textContent === this.cat));
    }
    mark(id) {
      this.current = id;
      for (const [k, t] of this.tiles) t.setAttribute('aria-pressed', String(k === (id || 'none')));
    }
  }

  /** A panel that needs something to work on; shows `empty` when there is nothing. */
  class Panel extends HC.Controls {
    constructor(app, id, target, empty, build) {
      const root = $('panel-' + id);
      const body = el('div');
      super(app, body, target);
      this.hint = el('p', 'hint', empty);
      root.append(this.hint, body);
      this.build = build;
      this.host = root;
    }
    render() {
      if (this.host.hidden) return;
      if (this.build) { const b = this.build; this.build = null; b(this); } // first time it is opened
      const has = !!this.c;
      this.hint.hidden = has;
      this.root.hidden = !has && !this.idle;
      if (!has && this.idle) this.idle();
      if (has) for (const u of this.updaters) u();
    }
  }

  HC.buildPanels = (app) => {
    const player = app.player;
    const visual = () => app.target((c) => c.kind !== 'audio');
    const clipHint = 'Add a video, photo or text first, then pick an animation for it.';
    const nothingYet = () => app.toast('Add a clip first: open Media and press + on a file.');

    /* ---------- Animation ---------- */
    const animation = new Panel(app, 'animation', visual, clipHint, (p) => {
      let mode = 'animIn';
      const tabs = el('div', 'segments');
      for (const [k, name] of [['animIn', 'In'], ['animOut', 'Out'], ['animLoop', 'Whole clip']]) {
        const b = el('button', '', name);
        b.dataset.mode = k;
        b.onclick = () => { mode = k; p.render(); };
        tabs.append(b);
      }
      p.root.append(tabs);
      const lengths = el('div'), power = el('div');
      p.slider(lengths, 'Length', 0.1, () => Math.max(0.5, Math.min(10, p.c.dur)), 0.1, ...p.num('animDur'), sec, 0.6);
      p.slider(power, 'Strength', 0.05, 1, 0.05, ...p.num('animPower'), pct, 0.5);
      const stops = el('div');
      p.slider(stops, 'Lasts', 0.3, () => Math.max(0.5, Math.min(10, p.c.dur)), 0.1, ...p.num('animStop'), sec, 1.6);
      p.root.append(lengths, power, stops);
      const libs = {};
      const pick = (k) => (id) => {
        const c = p.c;
        if (!c) { nothingYet(); return; }
        app.selected = c.id;
        c[k] = id;
        app.commit();
        if (id === 'none') { player.endPart(); return; }
        const end = M.clipEnd(c);
        if (k === 'animIn') player.playPart(c.start, Math.min(end, c.start + c.animDur + 0.5));
        else if (k === 'animOut') player.playPart(Math.max(c.start, end - c.animDur - 0.5), end - 0.02);
        else player.playPart(c.start, Math.min(end, c.start + 3));
      };
      const holders = {};
      for (const k of ['animIn', 'animOut', 'animLoop']) p.root.append((holders[k] = el('div')));
      const make = {
        animIn: () => new Library(holders.animIn, HC.motion.ANIMS, { paint: HC.motion.paint.in, pose: 0.35, pick: pick('animIn'), noun: 'animations' }),
        animOut: () => new Library(holders.animOut, HC.motion.ANIMS, { paint: HC.motion.paint.out, pose: 1.1, pick: pick('animOut'), noun: 'animations' }),
        animLoop: () => new Library(holders.animLoop, HC.motion.LOOPS, { paint: HC.motion.paint.loop, pose: 0.4, pick: pick('animLoop'), noun: 'moves' }),
      };
      const choose = () => {
        libs[mode] = libs[mode] || make[mode]();
        for (const k of Object.keys(holders)) holders[k].hidden = k !== mode;
        for (const b of tabs.children) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
        lengths.hidden = power.hidden = stops.hidden = true;
        libs[mode].mark(null);
      };
      p.idle = choose; // the list shows even before there is a clip
      p.updaters.push(() => {
        choose();
        lengths.hidden = mode === 'animLoop';
        power.hidden = mode !== 'animLoop';
        const move = HC.motion.loops[p.c.animLoop];
        stops.hidden = power.hidden || !move || move.cat !== 'Then stop';
        libs[mode].mark(p.c[mode]);
      });
    });

    /* ---------- Transitions ---------- */
    /** The clip that starts at the chosen cut. */
    const cut = () => {
      const pr = app.project, all = M.cuts(pr);
      const sel = app.selected && M.getClip(pr, app.selected);
      if (sel && all.includes(sel)) return sel;
      const next = sel && M.after(pr, sel);
      if (next && all.includes(next)) return next;
      return all.sort((a, b) => Math.abs(a.start - player.t) - Math.abs(b.start - player.t))[0] || null;
    };
    const transitions = new Panel(app, 'transitions', cut, 'Put two clips side by side on the timeline, then pick how one turns into the next.', (p) => {
      const where = el('p', 'hint');
      p.root.append(where);
      p.updaters.push(() => { where.textContent = `At the join at ${HC.time(p.c.start, true)}. Click a square between clips to choose another.`; });
      const more = el('div');
      p.slider(more, 'Length', 0.2, () => { const b = M.before(app.project, p.c); return Math.max(0.5, Math.min(6, p.c.dur, b ? b.dur : 6)); }, 0.1, () => (p.c.trans ? p.c.trans.dur : 0.8), (v) => { if (p.c.trans) p.c.trans.dur = v; }, sec, 0.8);
      const all = el('button', 'wide', 'Use on every join');
      all.onclick = () => {
        const t = p.c.trans;
        for (const c of M.cuts(app.project)) c.trans = t && { ...t };
        M.resync(app.project);
        app.commit();
      };
      more.append(all);
      p.root.append(more);
      p.updaters.push(() => { more.hidden = !p.c.trans; });
      const lib = new Library(p.root, HC.motion.TRANS, {
        paint: HC.motion.paint.trans, pose: 1.05, noun: 'transitions',
        pick(id) {
          const c = p.c;
          if (!c) { app.toast('Put two clips side by side first.'); return; }
          c.trans = id === 'none' ? null : { type: id, dur: c.trans ? c.trans.dur : 0.8 };
          M.resync(app.project);
          app.selected = c.id; // stay on this join while the preview plays
          app.commit();
          if (!c.trans) player.endPart();
          else player.playPart(Math.max(0, c.start - 0.5), c.start + c.trans.dur + 0.4);
        },
      });
      p.updaters.push(() => { where.hidden = false; lib.mark(p.c.trans && p.c.trans.type); });
      p.idle = () => { where.hidden = more.hidden = true; lib.mark(null); };
    });

    /* ---------- Adjust ---------- */
    const LOOK = ['brightness', 'contrast', 'saturation', 'warmth', 'blur'];
    const adjust = new Panel(app, 'adjust', () => app.fxTarget(), 'Click a video or photo on the timeline first.', (p) => {
      const looks = el('div', 'looks');
      for (const [name, v] of Object.entries(HC.render.LOOKS)) {
        const b = el('button', '', name);
        b.onclick = () => {
          const on = Object.keys(v).every((k) => p.c[k] === v[k]);
          Object.assign(p.c, on ? HC.render.LOOKS.None : v);
          app.change(p.c);
        };
        p.updaters.push(() => b.setAttribute('aria-pressed', String(Object.keys(v).every((k) => p.c[k] === v[k]))));
        looks.append(b);
      }
      p.root.append(looks);
      p.slider(p.root, 'Brightness', 0.2, 2, 0.01, ...p.num('brightness'), pct, 1);
      p.slider(p.root, 'Contrast', 0.2, 2, 0.01, ...p.num('contrast'), pct, 1);
      p.slider(p.root, 'Colour', 0, 2, 0.01, ...p.num('saturation'), pct, 1);
      p.slider(p.root, 'Warmth', 0, 1, 0.01, ...p.num('warmth'), pct, 0);
      p.slider(p.root, 'Blur', 0, 40, 0.5, ...p.num('blur'), (v) => String(v), 0);
      p.slider(p.root, 'Opacity', 0.05, 1, 0.01, ...p.num('opacity'), pct, 1);
      const all = el('button', 'wide', 'Use on all clips');
      all.onclick = () => {
        const from = p.c;
        for (const c of app.project.clips) if (c.kind === 'video' || c.kind === 'image') for (const k of LOOK) c[k] = from[k];
        app.commit();
      };
      const reset = el('button', 'wide', 'Reset');
      reset.onclick = () => { Object.assign(p.c, HC.render.LOOKS.None, { blur: 0, opacity: 1 }); for (const k of p.c.keys) k.opacity = 1; app.change(p.c); };
      p.root.append(all, reset);
    });

    /* ---------- Stickers ---------- */
    {
      const root = $('panel-stickers');
      const box = el('input', 'search');
      Object.assign(box, { type: 'search', placeholder: 'Search stickers' });
      box.setAttribute('aria-label', 'Search stickers');
      const grid = el('div', 'stickers');
      const add = (id, words, color) => {
        const b = el('button');
        b.title = SHAPES[id] ? id : words;
        b.setAttribute('aria-label', 'Add sticker: ' + b.title);
        const c = el('canvas');
        c.width = c.height = 96;
        const g = c.getContext('2d');
        g.translate(48, 48);
        HC.stickers.draw(g, { id, color }, 92);
        b.append(c);
        b.dataset.find = (id + ' ' + words).toLowerCase();
        b.onclick = () => app.addSticker(id, color);
        grid.append(b);
      };
      const { SHAPES, EMOJI } = HC.stickers;
      for (const [id, [, color]] of Object.entries(SHAPES)) add(id, 'shape', color);
      for (const [id, words] of Object.entries(EMOJI)) add(id, words, '#ffffff');
      box.oninput = () => { for (const b of grid.children) b.hidden = !b.dataset.find.includes(box.value.trim().toLowerCase()); };
      root.append(box, grid, el('p', 'hint after', 'Make a sticker move with Animation.'));
    }

    /* ---------- Music ---------- */
    {
      const root = $('panel-music');
      const audio = new Audio();
      audio.volume = 0.7;
      let playing = null; // the button being heard
      const cache = new Map();
      const stop = () => { audio.pause(); if (playing) { playing.textContent = '▶'; playing = null; } };
      audio.onended = stop;
      HC.stopMusicPreview = stop;
      const own = el('button', 'wide', 'Import music or a video');
      const songs = el('input');
      Object.assign(songs, { type: 'file', multiple: true, hidden: true, id: 'music-file', accept: 'audio/*,video/*,.mp4,.mov,.mp3,.m4a,.aac,.wav,.ogg,.flac,.opus' });
      own.onclick = () => songs.click();
      songs.onchange = async () => {
        const files = [...songs.files];
        songs.value = '';
        own.disabled = true;
        try { await app.importFiles(files); } finally { own.disabled = false; }
      };
      const mine = el('section', 'tracks-list');
      const made = new Set([...HC.music.TUNES.map((t) => t.name), ...HC.music.SOUNDS].map((n) => n + '.wav'));
      const box = el('input', 'search');
      Object.assign(box, { type: 'search', placeholder: 'Search music and sounds' });
      box.setAttribute('aria-label', 'Search music and sounds');
      /* Beat sync: listens to the music, and changes photos and clips on its beats. */
      const sync = el('section', 'beat');
      const go = el('button', 'wide primary', 'Switch photos to the beat');
      const speeds = el('div', 'segments four');
      const said = el('p', 'hint after');
      said.setAttribute('role', 'status');
      const SAY = 'Finds the beat in your music and changes to the next photo or video in time with it.';
      let every = 2, done = null; // the project it was last used on, so another speed applies straight away
      for (const [n, name] of [[1, 'Fast'], [2, 'Medium'], [4, 'Slow'], [8, 'Very slow']]) {
        const b = el('button', '', name);
        b.dataset.every = n;
        b.onclick = () => { every = n; HC.renderMusic(); if (done === app.project.id) run(); };
        speeds.append(b);
      }
      const run = async () => {
        const p = app.project;
        stop();
        player.pause();
        player.prime(); // while the tap still counts
        const off = new Set(p.tracks.filter((t) => t.off).map((t) => t.id));
        const longest = (list) => list.sort((a, b) => b.dur - a.dur)[0];
        const sel = app.selected && M.getClip(p, app.selected);
        let music = sel && sel.kind === 'audio' ? sel : longest(p.clips.filter((c) => c.kind === 'audio' && !off.has(c.track)));
        const song = !music && p.media.filter((m) => m.kind === 'audio').sort((a, b) => b.duration - a.duration)[0];
        if (!music && !song) { app.toast('Add some music first: import a song, or press + on a tune below.'); return; }
        const main = M.mainTrack(p).id;
        const spare = p.media.filter((m) => m.kind !== 'audio' && !p.clips.some((c) => c.mediaId === m.id));
        const have = M.onTrack(p, main).length;
        if (have + (have < 2 ? spare.length : 0) < 2) { app.toast('Add at least two photos or videos first, so there is something to switch between.'); return; }
        go.disabled = true;
        go.textContent = 'Listening to the music…';
        try {
          const m = song || M.getMedia(p, music.mediaId);
          const beats = await HC.media.findBeats(m);
          if (app.project !== p) return;
          if (beats.length < 4) { app.toast('There isn\'t a steady beat in that music. Try a song with drums.'); return; }
          if (!music) {
            music = M.newClip('audio', { mediaId: m.id, start: 0, dur: m.duration });
            music.track = M.trackWithRoom(p, 'audio', 0, m.duration).id;
            p.clips.push(music);
          }
          if (have < 2) {
            for (const s of spare) p.clips.push(M.newClip(s.kind, { mediaId: s.id, track: main, start: M.duration({ clips: M.onTrack(p, main) }), dur: s.kind === 'image' ? app.prefs.photo : s.duration }));
          }
          M.syncToBeats(p, music, m.bpm > 150 ? every * 2 : every);
          done = p.id;
          app.selected = null;
          app.commit();
          app.timeline.fit();
          player.seek(0);
          player.play();
        } catch (e) {
          console.error(e);
          app.toast('That music could not be read.');
        } finally {
          go.disabled = false;
          go.textContent = 'Switch photos to the beat';
        }
      };
      go.onclick = run;
      const undo = el('button', 'wide', 'Remove beat sync');
      undo.onclick = () => {
        stop();
        player.pause();
        M.removeBeats(app.project, app.prefs.photo);
        done = null;
        app.commit();
        app.timeline.fit();
        player.seek(0);
        app.toast('Beat sync is off, and your clips are back to their old lengths.');
      };
      sync.append(el('h3', '', 'Beat sync'), said, speeds, go, undo);

      root.append(sync, own, songs, mine, el('p', 'hint after', 'The tunes below are made by HorizonCut, so you can use them in any video.'), box);

      /** `url` gives something to play; `add` puts it on the timeline. */
      const tuneRow = (name, sub, url, add) => {
        const row = el('div', 'tune');
        row.dataset.find = `${name} ${sub}`.toLowerCase();
        const listen = el('button', 'listen', '▶');
        listen.setAttribute('aria-label', 'Listen to ' + name);
        listen.onclick = async () => {
          const same = playing === listen;
          stop();
          if (same) return;
          player.pause();
          playing = listen;
          listen.textContent = '…';
          const src = await url();
          if (playing !== listen) return;
          listen.textContent = '■';
          audio.src = src;
          audio.play().catch(stop);
        };
        const plus = el('button', 'plus', '+');
        plus.setAttribute('aria-label', 'Add ' + name);
        plus.onclick = async () => {
          stop();
          plus.disabled = true;
          plus.textContent = '…';
          try { await add(); } finally { plus.disabled = false; plus.textContent = '+'; }
        };
        const label = el('span');
        label.append(el('strong', '', name), el('small', '', sub));
        row.append(listen, label, plus);
        return row;
      };
      const list = (title, items, make, add) => {
        const s = el('section', 'tracks-list');
        s.append(el('h3', '', title));
        for (const [name, sub, item] of items) {
          s.append(tuneRow(name, sub, async () => {
            if (!cache.has(name)) cache.set(name, URL.createObjectURL(await make(item, 16)));
            return cache.get(name);
          }, () => add(item)));
        }
        root.append(s);
      };
      const search = () => {
        const q = box.value.trim().toLowerCase();
        for (const r of root.querySelectorAll('.tune')) r.hidden = !r.dataset.find.includes(q);
        for (const s of root.querySelectorAll('.tracks-list')) s.hidden = !s.querySelector('.tune:not([hidden])');
      };
      let shown = '';
      HC.renderMusic = () => {
        if (root.hidden) return;
        undo.hidden = !M.hasBeats(app.project);
        for (const b of speeds.children) b.setAttribute('aria-pressed', String(+b.dataset.every === every));
        const heard = done === app.project.id && app.project.media.find((m) => m.bpm && app.project.clips.some((c) => c.kind === 'audio' && c.mediaId === m.id));
        said.textContent = heard ? `The music has ${heard.bpm} beats a minute. Pick another speed to change how often it switches.` : SAY;
        const files = app.project.media.filter((m) => m.kind !== 'image' && !made.has(m.name));
        const key = app.project.id + files.map((m) => m.id + app.project.clips.some((c) => c.mediaId === m.id));
        if (key === shown) return; // keeps the play button as it is while other things change
        shown = key;
        if (playing && mine.contains(playing)) stop();
        mine.replaceChildren(el('h3', '', 'Your music'), ...files.map((m) => {
          const row = tuneRow(m.name.replace(/\.[^.]+$/, ''), HC.time(m.duration) + (m.kind === 'video' ? ', sound from a video' : ''), async () => HC.media.store.get(m.id).url,
            () => app.addMusic(m, M.duration({ clips: app.project.clips.filter((c) => c.kind !== 'audio') })));
          if (!app.project.clips.some((c) => c.mediaId === m.id)) {
            const x = el('button', 'icon', '×');
            x.setAttribute('aria-label', 'Remove ' + m.name);
            x.onclick = () => { stop(); app.project.media = app.project.media.filter((o) => o.id !== m.id); app.commit(); };
            row.append(x);
          }
          return row;
        }));
        search();
      };
      list('Music', HC.music.TUNES.map((t) => [t.name, t.mood, t]), HC.music.tune, async (t) => {
        const length = M.duration(app.project);
        const [m] = await app.importFiles([await HC.music.tune(t, Math.min(240, Math.max(20, length)))]);
        if (m) app.addMusic(m, length);
      });
      list('Sounds', HC.music.SOUNDS.map((n) => [n, 'Sound effect', n]), HC.music.sound, async (n) => {
        const [m] = await app.importFiles([await HC.music.sound(n)]);
        if (m) app.addFromMedia(m.id);
      });
      box.oninput = search;
    }

    /* ---------- Captions ---------- */
    const STYLES = {
      Clean: { size: 56, font: 'sans', color: '#ffffff', outline: 6, box: false, words: 'none' },
      Boxed: { size: 52, font: 'sans', color: '#ffffff', outline: 0, box: true, words: 'none' },
      Loud: { size: 84, font: 'display', bold: false, color: '#ffe14a', outline: 8, box: false, words: 'none' },
      'Colour words': { size: 64, font: 'sans', color: '#ffffff', outline: 7, box: false, words: 'karaoke', accent: '#ffd23f' },
      'Box words': { size: 64, font: 'sans', color: '#ffffff', outline: 5, box: false, words: 'box', accent: '#e8452c' },
      'One by one': { size: 64, font: 'sans', color: '#ffffff', outline: 7, box: false, words: 'reveal', accent: '#ffffff' },
    };
    let style = 'Clean';
    const dress = (c) => { Object.assign(c.text, { bold: true, shadow: false }, STYLES[style]); c.y = 0.36; };
    {
      const root = $('panel-captions');
      const script = el('textarea');
      script.rows = 4;
      script.placeholder = 'Paste or type what is said in your video';
      script.setAttribute('aria-label', 'Script');
      const go = el('button', 'wide primary', 'Make captions');
      go.onclick = async () => {
        const p = app.project, total = M.duration(p);
        if (!script.value.trim()) { app.toast('Type or paste your words first.'); return; }
        if (!total) { app.toast('Add a video or some sound first, so there is something to caption.'); return; }
        // Waits for the sound to be read, so the words land where someone is talking.
        go.disabled = true;
        go.textContent = 'Listening…';
        const files = new Set(p.clips.filter(M.isTimed).map((c) => c.mediaId));
        await Promise.all([...files].map((id) => (HC.media.store.get(id) || {}).heard));
        go.disabled = false;
        go.textContent = 'Make captions';
        if (app.project !== p) return;
        let spans = M.speech(p, (id) => (HC.media.store.get(id) || {}).peaks, HC.media.PEAKS_PER_SEC);
        if (!spans.length) spans = [[0, total]];
        const [w, h] = M.size(p);
        M.setCaptions(p, M.fitScript(script.value, spans, h > w ? 24 : 38), dress);
        app.commit();
      };
      const file = el('input');
      Object.assign(file, { type: 'file', accept: '.srt,.vtt', hidden: true, id: 'srt-file' });
      file.onchange = async () => {
        const f = file.files[0];
        const items = f ? M.parseSrt(await f.text()) : [];
        file.value = '';
        if (!items.length) { app.toast('No captions found in that file.'); return; }
        M.setCaptions(app.project, items, dress);
        app.commit();
      };
      const load = el('button', '', 'Open SRT');
      load.onclick = () => file.click();
      const save = el('button', '', 'Save SRT');
      save.onclick = () => {
        const a = el('a');
        a.href = URL.createObjectURL(new Blob([M.toSrt(app.project)], { type: 'text/plain' }));
        a.download = 'captions.srt';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      };
      const one = el('button', '', 'Add one here');
      one.onclick = () => {
        const p = app.project, track = M.captionTrack(p).id;
        const c = M.newClip('text', { track, dur: 2, caption: true });
        c.start = M.nearestFree(p, track, player.t, 2);
        c.text.value = 'New caption';
        dress(c);
        p.clips.push(c);
        app.selected = c.id;
        app.change(c);
      };
      const row = el('div', 'buttons');
      row.append(one, load, save);
      const styles = el('div', 'looks');
      for (const n of Object.keys(STYLES)) {
        const b = el('button', '', n);
        b.onclick = () => {
          style = n;
          for (const c of M.captions(app.project)) Object.assign(c.text, { bold: true, shadow: false }, STYLES[n]);
          app.commit();
        };
        styles.append(b);
      }
      const lines = el('div', 'caption-list');
      root.append(script, go, el('p', 'hint after', 'Spreads your words over the sound in your video. Fix any timing by dragging the captions on the timeline.'),
        row, file, el('h3', '', 'Style'), styles, lines);
      HC.renderCaptions = () => {
        if (root.hidden) return;
        const all = M.captions(app.project);
        save.disabled = !all.length;
        for (const b of styles.children) b.setAttribute('aria-pressed', String(b.textContent === style));
        if (lines.contains(document.activeElement)) return;
        lines.replaceChildren(...all.map((c) => {
          const r = el('div', 'caption-row');
          const t = el('button', '', HC.time(c.start, true));
          t.onclick = () => { app.select(c.id); player.seek(c.start + 0.02); };
          const i = el('input');
          i.value = c.text.value;
          i.setAttribute('aria-label', 'Caption at ' + HC.time(c.start, true));
          i.oninput = () => { const now = M.getClip(app.project, c.id); if (now) now.text.value = i.value; player.refresh(); };
          i.onchange = () => { const at = document.activeElement; if (at === i) i.blur(); app.commit(); };
          r.append(t, i);
          return r;
        }));
      };
    }

    /* ---------- Background ---------- */
    const background = new Panel(app, 'background', () => app.project, '', (p) => {
      const isPic = () => p.c.background === 'blur' || p.c.background.startsWith('m:');
      const use = (value, blur) => {
        p.c.background = value;
        if (blur !== undefined) { p.c.bgBlur = blur; p.c.bgZoom = 1; }
        if (!p.c.frame && value !== '#000000') p.c.frame = 0.07; // so it can be seen
        app.commit();
      };
      const sizes = el('div');
      p.slider(sizes, 'Size', 0, 0.4, 0.005, ...p.num('frame'), (v) => pct(v / 0.4), 0);
      const quick = el('div', 'segments four');
      for (const [name, v] of [['None', 0], ['Small', 0.05], ['Medium', 0.12], ['Large', 0.22]]) {
        const b = el('button', '', name);
        b.onclick = () => { p.c.frame = v; app.commit(); };
        p.updaters.push(() => b.setAttribute('aria-pressed', String(Math.abs(p.c.frame - v) < 0.001)));
        quick.append(b);
      }
      sizes.append(quick);
      p.slider(sizes, 'Corners', 0, 0.15, 0.005, ...p.num('corners'), (v) => pct(v / 0.15), 0.04);
      p.root.append(el('p', 'hint', 'How much background shows around your video.'), sizes, el('h3', '', 'Background'));

      const swatches = el('div', 'swatches');
      const add = (value, name, css, blur) => {
        const b = el('button', 'swatch', value === 'blur' ? 'Blur' : '');
        b.style.background = css;
        b.title = name;
        b.setAttribute('aria-label', name + ' background');
        b.onclick = () => use(value, blur);
        p.updaters.push(() => b.setAttribute('aria-pressed', String(p.c.background === value)));
        swatches.append(b);
      };
      add('#000000', 'Black', '#000');
      add('#ffffff', 'White', '#fff');
      add('blur', 'Blurred video', '', 0.5);
      for (const [name, c] of Object.entries(HC.render.GRADIENTS)) add('g:' + name, name, `linear-gradient(135deg, ${c})`);
      p.root.append(swatches);
      p.color(p.root, 'Own colour', () => (p.c.background[0] === '#' ? p.c.background : '#000000'), (v) => { p.c.background = v; });

      const file = el('input');
      Object.assign(file, { type: 'file', accept: 'image/*', hidden: true, id: 'bg-file' });
      file.onchange = async () => {
        const f = file.files[0];
        file.value = '';
        const [m] = f ? await app.importFiles([f]) : [];
        if (!m) return;
        if (m.kind === 'image') use('m:' + m.id, 0);
        else app.toast('Choose a photo or picture for the background.');
      };
      const choose = el('button', 'wide', 'Use my own picture');
      choose.onclick = () => file.click();
      p.root.append(choose, file);
      const pic = el('div', 'after');
      p.slider(pic, 'Zoom', 1, 4, 0.05, ...p.num('bgZoom'), pct, 1);
      p.slider(pic, 'Blur', 0, 1, 0.01, ...p.num('bgBlur'), pct, 0.5);
      p.root.append(pic);
      p.updaters.push(() => { pic.hidden = !isPic(); });
    });

    /* ---------- Settings ---------- */
    const settings = new Panel(app, 'settings', () => app.project, '', (p) => {
      p.open = { Shortcuts: false };
      const s = p.section('Video');
      p.select(s, 'Size', [
        ['16:9', 'YouTube, X (16:9)'], ['9:16', 'TikTok, Reels, Shorts (9:16)'], ['4:5', 'Instagram post (4:5)'], ['1:1', 'Square (1:1)'],
        ['4:3', 'Classic TV (4:3)'], ['21:9', 'Cinema (21:9)'], ['3:1', 'X header (3:1)'], ['custom', 'My own size'],
      ], ...p.num('ratio'));

      const own = el('div', 'custom-size');
      const nums = [0, 1].map((i) => {
        const n = el('input');
        Object.assign(n, { type: 'number', min: 100, max: 8000 });
        n.setAttribute('aria-label', i ? 'Height' : 'Width');
        n.onchange = () => { if (+n.value >= 1) p.c.custom[i] = Math.round(+n.value); app.commit(); };
        p.updaters.push(() => { if (document.activeElement !== n) n.value = p.c.custom[i]; });
        return n;
      });
      own.append(nums[0], el('span', '', 'by'), nums[1]);
      s.append(own);
      p.updaters.push(() => { own.hidden = p.c.ratio !== 'custom'; });

      const e = p.section('Editor');
      const check = (label, key, note) => {
        const i = el('input');
        i.type = 'checkbox';
        i.checked = app.prefs[key];
        i.onchange = () => { app.setPref(key, i.checked); };
        const r = el('label', 'check');
        r.append(i, el('span', '', label));
        if (note) r.title = note;
        e.append(r);
      };
      check('Snap clips together', 'snap');
      check('Show where app buttons cover a phone video', 'safe', 'A rough guide for TikTok, Reels and Shorts. It is not exported.');
      const photo = el('input');
      Object.assign(photo, { type: 'number', min: 0.5, max: 60, step: 0.5, value: app.prefs.photo });
      photo.onchange = () => app.setPref('photo', Math.min(60, Math.max(0.5, +photo.value || 4)));
      p.field(e, 'New photos last (seconds)', photo);

      const k = p.section('Shortcuts');
      const list = el('dl', 'keys');
      for (const [key, what] of [
        ['Space', 'Play or pause'], ['S', 'Split at playhead'], ['Delete', 'Delete clip'], ['Esc', 'Let go, or cancel a drag'],
        ['Shift Delete', 'Delete and close gap'], ['Ctrl D', 'Duplicate'], ['Ctrl Z', 'Undo'],
        ['← →', 'One frame'], ['Shift ← →', 'One second'], ['Alt drag', 'Move without snapping'], ['Ctrl scroll', 'Zoom timeline'],
      ]) list.append(el('dt', '', key), el('dd', '', what));
      k.append(list);
    });

    return () => {
      for (const p of [animation, transitions, adjust, background, settings]) p.render();
      HC.renderCaptions();
      HC.renderMusic();
    };
  };
})(globalThis.HC);
