/* HorizonCut: ties the parts together. */
(function (HC) {
  'use strict';
  const M = HC.model;
  const el = HC.el;
  const $ = (id) => document.getElementById(id);

  const prefs = { snap: true, follow: true, safe: false, photo: 4 };
  try { Object.assign(prefs, JSON.parse(localStorage.getItem('horizoncut-prefs') || '{}')); } catch (_) { /* use the defaults */ }

  if (!prefs.look) prefs.look = document.documentElement.dataset.theme;

  const app = (HC.app = {
    prefs,
    project: M.newProject(),
    selected: null,
    dragMedia: null,

    select(id) {
      if (!id && document.body.dataset.sheet === 'clip') this.sheet(null);
      if (picking && picking.clip !== id) stopPicking();
      this.selected = id;
      document.querySelectorAll('.clip').forEach((n) => n.classList.toggle('selected', n.dataset.clip === id));
      inspector.render();
      renderPanels();
      updateButtons();
      updateFrame();
      player.refresh();
    },

    /** A change in progress (dragging a slider): show it, don't record it. */
    live() {
      this.reveal();
      player.live();
      updateFrame();
    },

    /** A finished change: record for undo, save, and redraw everything. */
    commit() {
      if (history.push(this.project)) save();
      this.refresh();
    },

    /** Drops a drag that is still going, back to the last finished change. */
    undoDrag() {
      player.scrubbing = false;
      $('guide-v').hidden = $('guide-h').hidden = true;
      timeline.showSnap(null);
      this.project = history.current();
      this.refresh(true);
    },

    refreshPanel: () => inspector.render(),

    /** A finished change to a clip's settings: make sure it can be seen, then commit. */
    change(clip) {
      if (clip && this.project.clips.includes(clip)) this.selected = clip.id;
      this.reveal();
      this.commit();
    },

    /** Moves the playhead onto the selected clip if it is somewhere else. */
    reveal() {
      const c = this.selected && M.getClip(this.project, this.selected);
      if (!c || c.kind === 'audio' || player.playing) return;
      if (player.t < c.start) player.seek(c.start);
      else if (player.t >= M.clipEnd(c)) player.seek(Math.max(c.start, M.clipEnd(c) - 0.05));
    },

    setPref(key, value) {
      prefs[key] = value;
      try { localStorage.setItem('horizoncut-prefs', JSON.stringify(prefs)); } catch (_) { /* only lasts this visit */ }
      layoutStage();
    },

    /** On a phone the panels slide up over the timeline: 'tools', 'clip', or null for neither. */
    sheet(name) {
      if (name) document.body.dataset.sheet = name;
      else delete document.body.dataset.sheet;
      const tab = document.querySelector('[role=tab][aria-selected=true]');
      $('sheet-title').textContent = name === 'clip' ? 'Edit clip' : tab.textContent;
    },

    openTab(name) {
      HC.stopMusicPreview();
      for (const t of document.querySelectorAll('[role=tab]')) {
        const on = t.dataset.tab === name;
        t.setAttribute('aria-selected', String(on));
        $(t.getAttribute('aria-controls')).hidden = !on;
      }
      $('library').scrollTop = 0;
      renderPanels();
      this.sheet('tools');
    },

    refresh(rebuild) {
      if (this.selected && !M.getClip(this.project, this.selected)) this.selected = null;
      if (!this.selected && document.body.dataset.sheet === 'clip') this.sheet(null);
      const [w, h] = M.size(this.project);
      const k = (HC.madeFilters ? 480 : watching ? Math.min(1080, Math.max(720, Math.min(screen.width, screen.height) * devicePixelRatio)) : 720) / Math.min(w, h); // a lighter preview where filters are done by hand; export is full size
      player.full = [Math.round(w * k), Math.round(h * k)];
      if (document.activeElement !== $('name')) $('name').value = this.project.name;
      timeline.render();
      inspector.render(rebuild);
      renderPanels();
      renderBin();
      layoutStage();
      updateButtons();
      showTime(player.t);
      player.refresh();
    },

    /** The clip a panel works on: the selected one, or else the front one at the playhead. */
    target(ok) {
      const p = this.project, t = player.shownTime();
      const sel = this.selected && M.getClip(p, this.selected);
      if (sel && ok(sel)) return sel;
      for (const k of p.tracks) {
        const c = p.clips.find((o) => o.track === k.id && ok(o) && t >= o.start && t <= M.clipEnd(o));
        if (c) return c;
      }
      const far = (c) => Math.min(Math.abs(c.start - t), Math.abs(M.clipEnd(c) - t));
      return p.clips.filter(ok).sort((a, b) => far(a) - far(b))[0] || null;
    },
    fxTarget() { return this.target((c) => c.kind === 'video' || c.kind === 'image'); },

    toggleFx(id) {
      const c = this.fxTarget();
      if (!c) { toast('Click a video or photo on the timeline first, then pick an effect.'); return; }
      if (c.fx[id] === undefined) c.fx[id] = HC.fx.byId[id].def || HC.fx.DEFAULT;
      else { delete c.fx[id]; delete c.fxAt[id]; delete c.fxPoint[id]; }
      this.selected = c.id;
      if (player.t < c.start || player.t >= M.clipEnd(c)) player.seek(c.start);
      this.commit();
      if (HC.fx.byId[id].touch && c.fx[id] !== undefined) this.playFx(c, id); // nothing to see until it spreads
    },

    playFx(c, id) {
      const [from] = M.fxSpan(c, id);
      player.playPart(c.start + from, Math.min(M.clipEnd(c), c.start + from + 3.5));
    },

    /** Adds a keyframe to the selected clip at the playhead, or removes the one there. */
    toggleKey() {
      const c = this.selected && M.getClip(this.project, this.selected);
      if (!c || c.kind === 'audio') return;
      player.pause();
      const local = Math.min(c.dur, Math.max(0, player.t - c.start)), at = M.keyAt(c, local);
      if (at) M.removeKey(c, at);
      else M.addKey(c, local);
      this.change(c);
    },

    /** The next click on the picture sets where a spreading effect starts. */
    pickPoint(id) {
      const c = this.selected && M.getClip(this.project, this.selected);
      if (!c) return;
      player.pause();
      this.reveal();
      picking = { clip: c.id, id };
      $('pick').hidden = false;
      $('view').classList.add('picking');
    },

    crop() {
      const c = this.fxTarget();
      if (!c) return;
      player.pause();
      const e = player.els.get(c.id);
      const s = HC.media.store.get(c.mediaId);
      const src = c.kind === 'image' ? s.img : e && e.el.readyState >= 2 ? e.el : s.thumbs && s.thumbs[0];
      if (!src) return;
      const m = M.getMedia(this.project, c.mediaId);
      HC.crop.open(src, m.w, m.h, c.crop, (crop) => { M.getClip(this.project, c.id).crop = crop; this.commit(); });
    },

    toast: (msg) => toast(msg),
    importFiles: (files) => importFiles(files),

    openProject(p) {
      if (location.hash) window.history.replaceState(null, '', location.pathname + location.search);
      this.sheet(null);
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); // ask the browser not to clear projects
      this.project = p;
      this.selected = null;
      history = new M.History(p);
      $('saved').textContent = '';
      $('to-cloud').setAttribute('aria-pressed', String(!!HC.sync.linked(p.id)));
      savedAt = 0;
      $('home').hidden = true;
      document.body.classList.remove('at-home');
      player.easy();
      player.seek(0);
      this.refresh(true);
      timeline.fit();
      for (const m of p.media) HC.media.analyse(m, analysed);
    },

    async closeProject() {
      HC.stopMusicPreview();
      player.pause();
      if (document.activeElement) document.activeElement.blur(); // finishes a half-typed name or text
      await saveNow();
      HC.sync.flush();
      this.project = M.newProject();
      this.selected = null;
      player.t = 0;
      player.sync(); // lets go of the media elements
      HC.media.unload();
    },

    onZoom(z) { $('zoom').value = Math.log(z); },

    addFromMedia(id, at) {
      const p = this.project;
      const m = M.getMedia(p, id);
      if (!m) return;
      const dur = m.kind === 'image' ? prefs.photo : m.duration;
      let track, start;
      const target = at && p.tracks.find((t) => t.id === at.track);
      const kind = m.kind === 'video' && target && target.type === 'audio' ? 'audio' : m.kind; // just its sound
      const type = M.trackType(kind);
      if (target && target.type === type) {
        track = target.id;
        start = M.nearestFree(p, track, at.start, dur);
      } else if (type === 'visual') {
        // Straight onto the end of the main track.
        track = p.tracks.filter((t) => t.type === 'visual').pop().id;
        start = Math.max(0, ...M.onTrack(p, track).map(M.clipEnd));
      } else {
        start = at ? at.start : player.t;
        track = M.trackWithRoom(p, type, start, dur).id;
      }
      const c = M.newClip(kind, { mediaId: id, track, start, dur });
      p.clips.push(c);
      this.selected = c.id;
      this.commit();
      this.sheet(null);
      if (matchMedia('(max-width: 760px)').matches) timeline.fit(); // small screens: keep every clip big enough to touch
    },

    /** Lays a tune under the whole video, quietly, with a fade at the end. */
    addMusic(m, length) {
      const p = this.project;
      const dur = Math.min(m.duration, length > 1 ? length : m.duration);
      const c = M.newClip('audio', { mediaId: m.id, start: 0, dur, volume: 0.5, fadeOut: Math.min(2, dur / 3) });
      c.track = M.trackWithRoom(p, 'audio', 0, dur).id;
      p.clips.push(c);
      this.selected = c.id;
      this.commit();
    },

    addSticker(id, color) {
      const p = this.project;
      const c = M.newClip('sticker', { sticker: { id, color }, start: player.t, dur: 3, animIn: 'pop' });
      c.track = M.trackWithRoom(p, 'visual', c.start, c.dur).id;
      p.clips.push(c);
      this.selected = c.id;
      this.commit();
      player.playPart(c.start, c.start + 1);
    },

    addText(preset) {
      const p = this.project;
      const start = player.t;
      const c = M.newClip('text', { start, dur: 3 });
      const { text, ...rest } = preset;
      Object.assign(c.text, text);
      Object.assign(c, rest);
      c.track = M.trackWithRoom(p, 'visual', start, c.dur).id;
      p.clips.push(c);
      this.selected = c.id;
      this.commit();
      this.sheet('clip');
      const area = $('text-value');
      if (area && matchMedia('(pointer: fine)').matches) { area.focus(); area.select(); }
    },
  });

  const canvas = $('canvas');
  const player = (app.player = new HC.Player(canvas, () => app.project));
  const timeline = (app.timeline = new HC.Timeline(app, {
    heads: $('heads'), scroll: $('scroll'), inner: $('inner'), ruler: $('ruler'),
    tracks: $('tracks'), playhead: $('playhead'), snap: $('snap'),
  }));
  const inspector = new HC.Inspector(app, $('inspector'));
  const renderPanels = HC.buildPanels(app);
  let history = new M.History(app.project);

  /* ---------- Messages ---------- */
  function toast(msg) {
    const n = el('div', 'toast', msg);
    $('toasts').append(n);
    setTimeout(() => n.remove(), 6000);
  }

  /* ---------- Saving ---------- */
  let saveTimer = null;
  const shot = document.createElement('canvas');
  function thumbnail() {
    if (!app.project.clips.length) return '';
    shot.width = 320;
    shot.height = Math.round((320 * canvas.height) / canvas.width);
    shot.getContext('2d').drawImage(canvas, 0, 0, shot.width, shot.height);
    return shot.toDataURL('image/jpeg', 0.7);
  }
  /** Under the project's name: where it is saved. */
  function saveSaid() {
    if (saveTimer) return;
    const at = HC.sync.linked(app.project.id) && HC.sync.status({ id: app.project.id, updated: savedAt });
    $('saved').textContent = at || 'Saved in this browser';
    $('to-cloud').setAttribute('aria-pressed', String(!!at));
  }
  let savedAt = 0;
  app.saveSaid = saveSaid;
  let saveWarned = false;
  function saveFailed() {
    $('saved').textContent = 'Not saved';
    if (!saveWarned) toast('This browser could not save your work. Export before you close the page.');
    saveWarned = true;
  }
  app.saveNow = () => { if (!saveTimer) saveTimer = 1; return saveNow(); };
  function save() {
    clearTimeout(saveTimer);
    $('saved').textContent = 'Saving…';
    saveTimer = setTimeout(saveNow, 400);
  }
  async function saveNow() {
    if (!saveTimer) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    try {
      savedAt = Date.now();
      await HC.media.saveProject(app.project, thumbnail());
      saveSaid();
      HC.sync.changed(app.project.id);
    } catch (_) { saveFailed(); }
  }

  /* ---------- Importing ---------- */
  async function importFiles(files) {
    const added = [];
    for (const file of files) {
      try {
        const m = await HC.media.importFile(file);
        app.project.media.push(m);
        added.push(m);
        HC.media.saveFile(m.id).catch(saveFailed);
        app.commit();
        HC.media.analyse(m, analysed);
      } catch (e) {
        toast(`${file.name}: ${e.message}`);
      }
    }
    return added;
  }
  let analysedQueued = false;
  function analysed() {
    if (analysedQueued) return;
    analysedQueued = true;
    setTimeout(() => { analysedQueued = false; renderBin(); timeline.render(); }, 100);
  }

  function renderBin() {
    const p = app.project;
    $('stage-empty').hidden = p.clips.length > 0;
    $('stage-empty-text').textContent = p.media.length
      ? 'Press + on a file to put it on the timeline.'
      : 'Drop videos, photos or music here to start.';
    $('stage-import').hidden = p.media.length > 0;
    $('bin').replaceChildren(...p.media.map((m) => {
      const s = HC.media.store.get(m.id) || {};
      const card = el('div', 'card ' + m.kind);
      card.draggable = true;
      card.title = m.name;
      const pic = el('canvas');
      pic.width = 160;
      pic.height = 90;
      const src = m.kind === 'image' ? s.img : s.thumbs && s.thumbs[0];
      if (src) {
        const k = Math.min(160 / m.w, 90 / m.h);
        pic.getContext('2d').drawImage(src, 80 - (m.w * k) / 2, 45 - (m.h * k) / 2, m.w * k, m.h * k);
      } else if (m.kind === 'audio' && s.peaks) {
        const g = pic.getContext('2d');
        g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--audio-hi');
        for (let x = 0; x < 160; x += 3) {
          const h = Math.max(1, Math.min(1, s.peaks[Math.floor((x / 160) * s.peaks.length)] || 0) * 70);
          g.fillRect(x, 45 - h / 2, 2, h);
        }
      }
      const add = el('button', 'add', '+');
      add.setAttribute('aria-label', 'Add ' + m.name + ' to the timeline');
      add.onclick = () => app.addFromMedia(m.id);
      card.append(pic, add);
      if (m.kind !== 'image') card.append(el('span', 'len', HC.time(m.duration)));
      card.append(el('span', 'card-name', m.name));
      const used = p.clips.some((c) => c.mediaId === m.id) || p.background === 'm:' + m.id;
      if (!used) {
        const x = el('button', 'remove', '×');
        x.setAttribute('aria-label', 'Remove ' + m.name);
        x.onclick = () => { p.media = p.media.filter((o) => o !== m); app.commit(); };
        card.append(x);
      }
      card.ondblclick = (e) => { if (e.target.tagName !== 'BUTTON') app.addFromMedia(m.id); };
      card.ondragstart = (e) => {
        app.dragMedia = m.id;
        e.dataTransfer.setData('text/plain', m.name);
        e.dataTransfer.effectAllowed = 'copy';
      };
      card.ondragend = () => { app.dragMedia = null; };
      return card;
    }));
  }

  const hasFiles = (e) => !app.dragMedia && [...e.dataTransfer.types].includes('Files');
  window.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    document.body.classList.add('dropping');
  });
  window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('dropping'); });
  window.addEventListener('drop', (e) => {
    document.body.classList.remove('dropping');
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (document.body.classList.contains('at-home')) {
      const file = [...e.dataTransfer.files].find((f) => /\.horizoncut$/i.test(f.name));
      if (file) { HC.home.openFile(file); return; }
      app.openProject(M.newProject());
    }
    importFiles([...e.dataTransfer.files]);
  });
  $('file').onchange = (e) => { importFiles([...e.target.files]); e.target.value = ''; };
  $('import').onclick = $('stage-import').onclick = () => $('file').click();

  /* ---------- Text presets ---------- */
  const PRESETS = [
    ['Title', { text: { value: 'Your title', size: 150, font: 'display', bold: false }, animIn: 'pop', animOut: 'fade' }],
    ['Heading', { text: { value: 'Heading', size: 90 }, animIn: 'fade', animOut: 'fade' }],
    ['Caption', { text: { value: 'Caption goes here', size: 54, outline: 5, shadow: false }, y: 0.36 }],
    ['Name tag', { text: { value: 'Your name', size: 48, box: true, align: 'left' }, x: -0.3, y: 0.34, animIn: 'slide-from-left', animOut: 'fade' }],
    ['Note', { text: { value: 'A quick note', size: 70, font: 'hand', bold: false }, animIn: 'slide-from-bottom' }],
    ['Quote', { text: { value: '“Something worth saying”', size: 72, font: 'serif', bold: false, italic: true }, animIn: 'fade' }],
  ];
  $('presets').replaceChildren(...PRESETS.map(([name, preset]) => {
    const b = el('button', 'preset', name);
    b.style.fontFamily = HC.render.FONTS[preset.text.font || 'sans'][1];
    b.onclick = () => app.addText(preset);
    return b;
  }));
  $('fx-groups').replaceChildren(...HC.fx.GROUPS.map((group) => {
    const s = el('section');
    s.append(el('h3', '', group === 'AI' ? 'AI, for people' : group));
    const grid = el('div', 'fx-grid');
    for (const e of HC.fx.LIST) if (e.group === group) grid.append(HC.fx.tile(e.id, () => app.toggleFx(e.id)));
    s.append(grid);
    return s;
  }));
  $('fx-search').placeholder = `Search ${HC.fx.LIST.length} effects`;
  $('fx-search').oninput = () => {
    const q = $('fx-search').value.trim().toLowerCase();
    for (const s of $('fx-groups').children) {
      for (const b of s.querySelectorAll('.fx-tile')) b.hidden = !(b.textContent + ' ' + s.firstChild.textContent).toLowerCase().includes(q);
      s.hidden = !s.querySelector('.fx-tile:not([hidden])');
    }
  };
  HC.ai.onLoading = (on) => { $('ai-busy').hidden = !on; };
  player.editing = () => app.selected;
  HC.media.busy = () => player.moving || player.loading || !!document.querySelector('#export-dialog[open]');
  player.onError = (e) => toast('AI effect failed: ' + e.message);

  for (const t of document.querySelectorAll('[role=tab]')) t.onclick = () => {
    const again = document.body.dataset.sheet === 'tools' && t.getAttribute('aria-selected') === 'true';
    if (again) app.sheet(null);
    else app.openTab(t.dataset.tab);
  };
  $('sheet-done').onclick = () => app.sheet(null);
  $('edit-clip').onclick = () => app.sheet(document.body.dataset.sheet === 'clip' ? null : 'clip');

  /* ---------- Stage: move and resize on the picture ---------- */
  function layoutStage() {
    const wrap = $('stage').getBoundingClientRect();
    const [w, h] = M.size(app.project);
    const k = Math.max(0.01, Math.min((wrap.width - (watching ? 0 : 32)) / w, (wrap.height - (watching ? 0 : 76)) / h));
    $('view').style.width = w * k + 'px';
    $('view').style.height = h * k + 'px';
    $('safe').hidden = watching || !prefs.safe || app.project.ratio !== '9:16';
    updateFrame();
  }
  new ResizeObserver(layoutStage).observe($('stage'));

  /* ---------- Full screen: just the video, with its own controls ---------- */
  let watching = false, picked = null, quiet = null;
  /** Shows the controls, and hides them again once nothing has moved for a while. */
  function stir() {
    $('stage').classList.remove('still');
    clearTimeout(quiet);
    quiet = setTimeout(() => { if (watching && player.playing && !player.scrubbing) $('stage').classList.add('still'); }, 2500);
  }
  function watch(on) {
    if (on === watching || (on && !app.project.clips.length)) return;
    watching = on;
    document.body.classList.toggle('watching', on);
    if (on) {
      stopPicking();
      picked = app.selected;
      app.select(null); // no box around a clip
      // iPhones can't make a page full screen, so there it only fills the window.
      const ask = $('stage').requestFullscreen || $('stage').webkitRequestFullscreen;
      const r = ask && ask.call($('stage'));
      if (r && r.then) r.then(() => {
        const [w, h] = M.size(app.project);
        if (watching && matchMedia('(pointer: coarse)').matches && screen.orientation && screen.orientation.lock) return screen.orientation.lock(w > h ? 'landscape' : 'portrait');
      }).catch(() => {});
      $('watch-play').focus({ preventScroll: true });
      if (!player.playing) player.play();
      stir();
    } else {
      clearTimeout(quiet);
      $('stage').classList.remove('still');
      player.pause();
      player.scrubbing = false;
      const open = document.fullscreenElement || document.webkitFullscreenElement;
      if (open) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      if (picked && M.getClip(app.project, picked)) app.select(picked);
      $('watch').focus({ preventScroll: true });
    }
    app.refresh();
  }
  $('watch').onclick = () => watch(true);
  $('watch-close').onclick = () => watch(false);
  $('watch-play').onclick = () => { player.toggle(); stir(); };
  for (const name of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(name, () => {
    if (!(document.fullscreenElement || document.webkitFullscreenElement)) watch(false); // Esc, or the phone's back button
  });
  $('stage').addEventListener('pointermove', () => { if (watching) stir(); });
  $('watch-at').oninput = (e) => { player.scrubbing = true; player.seek(+e.target.value); stir(); };
  $('watch-at').onchange = () => { player.scrubbing = false; player.refresh(); };

  const visibleNow = (c) => player.t >= c.start - 1e-3 && player.t <= M.clipEnd(c);
  function updateFrame() {
    const c = app.selected && M.getClip(app.project, app.selected);
    const f = $('frame');
    f.hidden = !c || c.kind === 'audio' || !visibleNow(c) || player.playing;
    if (f.hidden) return;
    const [W] = M.size(app.project);
    const k = $('view').clientWidth / W;
    const b = HC.render.box(app.project, M.posed(c, player.t));
    f.style.width = b.w * k + 'px';
    f.style.height = b.h * k + 'px';
    f.style.transform = `translate(${(b.cx - b.w / 2) * k}px, ${(b.cy - b.h / 2) * k}px) rotate(${b.rot}deg)`;
  }

  function hit(x, y) {
    const p = app.project;
    for (const t of p.tracks) {
      if (t.type !== 'visual' || t.off) continue;
      for (const c of p.clips) {
        if (c.track !== t.id || !visibleNow(c)) continue;
        const b = HC.render.box(p, M.posed(c, player.t));
        const r = (-b.rot * Math.PI) / 180, dx = x - b.cx, dy = y - b.cy;
        const lx = dx * Math.cos(r) - dy * Math.sin(r), ly = dx * Math.sin(r) + dy * Math.cos(r);
        if (Math.abs(lx) <= b.w / 2 && Math.abs(ly) <= b.h / 2) return c;
      }
    }
    return null;
  }

  let picking = null;
  function stopPicking() {
    picking = null;
    $('pick').hidden = true;
    $('view').classList.remove('picking');
  }
  function pickAt(x, y) {
    const { clip, id } = picking;
    stopPicking();
    const c = M.getClip(app.project, clip);
    if (!c || c.fx[id] === undefined) return;
    const b = HC.render.box(app.project, M.posed(c, player.t)), r = (-b.rot * Math.PI) / 180, dx = x - b.cx, dy = y - b.cy;
    const share = (v) => Math.min(1, Math.max(0, v + 0.5));
    c.fxPoint[id] = { x: share((dx * Math.cos(r) - dy * Math.sin(r)) / b.w), y: share((dx * Math.sin(r) + dy * Math.cos(r)) / b.h) };
    app.commit();
    app.playFx(c, id);
  }

  $('view').addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (watching) { player.toggle(); stir(); return; }
    if (picking) {
      const q = $('view').getBoundingClientRect(), [w, h] = M.size(app.project);
      pickAt(((e.clientX - q.left) / q.width) * w, ((e.clientY - q.top) / q.height) * h);
      return;
    }
    if (document.activeElement) document.activeElement.blur();
    if (player.playing) player.pause();
    const r = $('view').getBoundingClientRect();
    const [W, H] = M.size(app.project);
    const pos = (ev) => [((ev.clientX - r.left) / r.width) * W, ((ev.clientY - r.top) / r.height) * H];
    const [x0, y0] = pos(e);
    const resizing = e.target.classList.contains('handle');
    const c = resizing ? M.getClip(app.project, app.selected) : hit(x0, y0);
    app.select(c ? c.id : null);
    if (!c) return;
    const local = Math.min(c.dur, Math.max(0, player.t - c.start));
    const o = M.pose(c, local);
    const b = HC.render.box(app.project, { ...c, ...o });
    const d0 = Math.hypot(x0 - b.cx, y0 - b.cy);
    let moved = false;
    timeline.track((ev) => {
      const [x, y] = pos(ev);
      if (!moved && Math.hypot(x - x0, y - y0) < W * 0.004) return;
      moved = true;
      if (resizing) {
        M.setPose(c, local, { scale: Math.min(10, Math.max(0.05, (o.scale * Math.hypot(x - b.cx, y - b.cy)) / d0)) });
      } else {
        const to = { x: o.x + (x - x0) / W, y: o.y + (y - y0) / H };
        const near = !ev.altKey && 0.012;
        if (Math.abs(to.x) < near) to.x = 0;
        if (Math.abs(to.y) < near) to.y = 0;
        M.setPose(c, local, to);
        $('guide-v').hidden = to.x !== 0;
        $('guide-h').hidden = to.y !== 0;
      }
      app.live();
      inspector.render();
    }, () => {
      $('guide-v').hidden = $('guide-h').hidden = true;
      if (moved) app.commit();
    });
  });

  /* ---------- Transport and edit buttons ---------- */
  function showTime(t) {
    const whole = M.duration(app.project);
    $('watch').hidden = !app.project.clips.length;
    $('watch-at').max = whole;
    $('watch-at').value = t;
    $('watch-time').textContent = `${HC.time(t)} / ${HC.time(whole)}`;
    $('time').textContent = `${HC.time(t, true)} / ${HC.time(M.duration(app.project), true)}`;
  }
  let lastCut = null;
  player.onTick = (t) => {
    if (player.playing) HC.stopMusicPreview();
    else if (lastCut !== t) { 
      lastCut = t;
      const c = app.selected && M.getClip(app.project, app.selected);
      if (!c) renderPanels();
      else if (M.hasKeys(c)) { inspector.render(); renderPanels(); } // the sliders show how it looks here
      else inspector.render();
    }
    showTime(t);
    timeline.movePlayhead(t, player.playing);
    if (document.body.classList.contains('playing') !== player.playing) {
      document.body.classList.toggle('playing', player.playing);
      for (const id of ['play', 'watch-play']) $(id).setAttribute('aria-label', player.playing ? 'Pause' : 'Play');
      if (watching) stir();
    }
    updateFrame();
    updateButtons();
  };

  /** The clip to split: the selected one, or else the front one under the playhead. */
  function splitTarget() {
    const p = app.project, t = player.t;
    const ok = (c) => c && t >= c.start + M.MIN_DUR && t <= M.clipEnd(c) - M.MIN_DUR;
    const sel = app.selected && M.getClip(p, app.selected);
    if (sel) return ok(sel) ? sel : null;
    const main = p.tracks.filter((k) => k.type === 'visual').pop();
    return p.clips.find((c) => c.track === main.id && ok(c)) || p.clips.find(ok) || null;
  }

  function updateButtons() {
    const none = !app.selected;
    const c = app.fxTarget();
    for (const b of $('fx-groups').querySelectorAll('.fx-tile')) b.setAttribute('aria-pressed', String(!!c && c.fx[b.dataset.fx] !== undefined));
    $('undo').disabled = !history.canUndo;
    $('redo').disabled = !history.canRedo;
    $('split').disabled = !splitTarget();
    $('delete').disabled = $('duplicate').disabled = $('edit-clip').disabled = none;
    $('play').disabled = $('export').disabled = !app.project.clips.length;
  }

  function travel(p) {
    if (!p) return;
    p.media = p.media.filter((m) => HC.media.store.has(m.id));
    app.project = p;
    save();
    app.refresh(true);
  }

  for (const b of document.querySelectorAll('.look')) {
    b.onclick = () => {
      app.setPref('look', prefs.look === 'night' ? 'day' : 'night');
      document.documentElement.dataset.theme = prefs.look;
      timeline.render();
    };
  }
  const showFollow = () => $('follow').setAttribute('aria-pressed', String(prefs.follow));
  $('follow').onclick = () => { app.setPref('follow', !prefs.follow); showFollow(); };
  showFollow();

  const actions = {
    undo: () => travel(history.undo()),
    redo: () => travel(history.redo()),
    split() {
      const c = splitTarget();
      const right = c && M.split(app.project, c.id, player.t);
      if (!right) return;
      app.selected = right.id;
      app.commit();
    },
    delete(closeGap) {
      if (!app.selected) return;
      const c = M.getClip(app.project, app.selected);
      const main = c.track === M.mainTrack(app.project).id; // elsewhere, things are timed to the video
      M.remove(app.project, c.id, closeGap === true || (prefs.follow && main));
      app.selected = null;
      app.commit();
    },
    duplicate() {
      if (!app.selected) return;
      app.selected = M.duplicate(app.project, app.selected).id;
      app.commit();
    },
    play: () => player.toggle(),
    start: () => player.seek(0),
    end: () => player.seek(M.duration(app.project)),
    fit: () => timeline.fit(),
  };
  for (const id of Object.keys(actions)) $(id).onclick = () => actions[id]();
  $('zoom').min = Math.log(4);
  $('zoom').max = Math.log(400);
  $('zoom').oninput = (e) => timeline.setZoom(Math.exp(+e.target.value));

  $('name').onchange = (e) => { app.project.name = e.target.value.trim() || 'Untitled project'; e.target.blur(); app.commit(); };
  $('name').onkeydown = (e) => { if (e.key === 'Enter') e.target.blur(); };

  window.addEventListener('keydown', (e) => {
    const n = e.target;
    if (watching) {
      stir();
      if (e.key === 'Escape') { watch(false); return; }
      if (e.target.matches('button') && e.key === ' ') return; // presses the button
      if (!/^( |f|home|end|arrowleft|arrowright)$/i.test(e.key)) return; // nothing that edits
    }
    if (e.key === 'Escape' && !document.querySelector('dialog[open]') && !document.body.classList.contains('at-home')) {
      if (picking) { stopPicking(); return; }
      // Finish whatever is being typed or slid, then let go of the clip.
      if (n !== document.body) n.blur();
      if (n.type !== 'search') app.select(null);
      return;
    }
    const typing = n.matches('textarea, select, input:not([type=range]):not([type=color])');
    if (typing || document.querySelector('dialog[open]') || document.body.classList.contains('at-home')) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    let run = null;
    if (mod && key === 'z') run = e.shiftKey ? actions.redo : actions.undo;
    else if (mod && key === 'y') run = actions.redo;
    else if (mod && key === 'd') run = actions.duplicate;
    else if (mod || e.altKey) return;
    else if (key === ' ') { if (n.matches('button')) n.blur(); if (!$('play').disabled) run = actions.play; else return; }
    else if (key === 's') run = actions.split;
    else if (key === 'k') run = () => app.toggleKey();
    else if (key === 'f') run = () => watch(!watching);
    else if (key === 'delete' || key === 'backspace') run = () => actions.delete(e.shiftKey);
    else if (n.type === 'range') return;
    else if (key === 'arrowleft') run = () => player.seek(player.t - (e.shiftKey ? 1 : 1 / 30));
    else if (key === 'arrowright') run = () => player.seek(player.t + (e.shiftKey ? 1 : 1 / 30));
    else if (key === 'home') run = actions.start;
    else if (key === 'end') run = actions.end;
    if (run) { e.preventDefault(); run(); }
  });

  /* ---------- Export ---------- */
  let job = null;
  let doneUrl = null;
  $('export').onclick = () => {
    player.pause();
    $('ex-form').hidden = false;
    $('ex-busy').hidden = $('ex-done').hidden = true;
    $('ex-error').textContent = '';
    $('export-dialog').showModal();
  };
  $('ex-start').onclick = async () => {
    job = new AbortController();
    const mine = job;
    $('ex-form').hidden = true;
    $('ex-busy').hidden = false;
    $('ex-error').textContent = '';
    const awake = navigator.wakeLock && navigator.wakeLock.request('screen').catch(() => null); // no sleeping halfway
    try {
      const r = await HC.exporter.run(app.project, {
        height: +$('ex-size').value, fps: +$('ex-fps').value, quality: +$('ex-quality').value, signal: job.signal,
        onProgress(v, label) {
          if (mine !== job) return;
          $('ex-bar').value = v;
          $('ex-label').textContent = label;
        },
      });
      if (doneUrl) URL.revokeObjectURL(doneUrl);
      doneUrl = URL.createObjectURL(r.blob);
      const a = $('ex-link');
      a.href = doneUrl;
      a.download = (app.project.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'HorizonCut') + '.mp4';
      const names = { avc: 'H.264', vp9: 'VP9', av1: 'AV1', aac: 'AAC', opus: 'Opus' };
      const plain = r.codec === 'avc' && (!r.audioCodec || r.audioCodec === 'aac');
      $('ex-info').textContent =
        `${(r.blob.size / 1048576).toFixed(1)} MB, ${names[r.codec]} video${r.audioCodec ? ', ' + names[r.audioCodec] + ' sound' : ''}. ` +
        (plain ? '' : 'Some players and phones may not open this format; Chrome or Edge on Windows or Mac gives the widest support. ') + r.warning;
      $('ex-busy').hidden = true;
      $('ex-done').hidden = false;
      // Phones: hand the video to the share sheet, where "Save Video" puts it in Photos.
      const file = new File([r.blob], a.download, { type: 'video/mp4' });
      const share = matchMedia('(pointer: coarse)').matches && navigator.canShare && navigator.canShare({ files: [file] });
      $('ex-share').hidden = !share;
      $('ex-share').onclick = () => navigator.share({ files: [file] }).catch(() => {});
      $('ex-post').hidden = !HC.cloud.clips;
      $('ex-post').onclick = () => HC.social.post(r.blob);
      $('ex-ready').textContent = share ? 'Your video is ready. Press Save or share to keep it.' : 'Your video is ready and should be in your downloads.';
      a.hidden = !!(share && HC.apple);
      a.textContent = share ? 'Download' : 'Download again';
      a.classList.toggle('primary', !share);
      if (!share) a.click();
    } catch (e) {
      $('ex-busy').hidden = true;
      $('ex-form').hidden = false;
      if (e.name !== 'AbortError') $('ex-error').textContent = 'Export stopped: ' + e.message;
    } finally {
      if (awake) awake.then((l) => l && l.release());
      if (mine === job) job = null;
    }
  };
  $('ex-cancel').onclick = () => job && job.abort();
  $('export-dialog').onclose = () => job && job.abort();
  for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close('');
})(globalThis.HC);
