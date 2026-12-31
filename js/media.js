/* HorizonCut: importing files, thumbnails, waveforms, and saving to the browser (IndexedDB). */
(function (HC) {
  'use strict';
  const THUMB_H = 48;
  const PEAKS_PER_SEC = 50;
  const MAX_WAVE_BYTES = 400 * 1024 * 1024;

  // Runtime-only data for each media id: {file, url, img, thumbs, peaks}
  const store = new Map();

  const once = (el, ok, ms = 20000) =>
    new Promise((res, rej) => {
      const done = (fn, v) => { clearTimeout(timer); el.removeEventListener(ok, good); el.removeEventListener('error', bad); fn(v); };
      const good = () => done(res);
      const bad = () => done(rej, new Error('This browser cannot read the file'));
      const timer = setTimeout(() => done(rej, new Error('Timed out reading the file')), ms);
      el.addEventListener(ok, good);
      el.addEventListener('error', bad);
    });

  async function seek(video, t) {
    if (Math.abs(video.currentTime - t) < 1e-4 && video.readyState >= 2) return;
    const p = once(video, 'seeked');
    video.currentTime = t;
    await p;
    // Safari says it has arrived a moment before the new picture is there to draw.
    if (HC.madeFilters && video.requestVideoFrameCallback) {
      await new Promise((ok) => { const late = setTimeout(ok, 90); video.requestVideoFrameCallback(() => { clearTimeout(late); ok(); }); });
    }
  }

  /** Loads a photo. Very large ones are scaled down once here: browsers can fail to draw a
   *  huge picture with filters on it, which made photos vanish while being adjusted. */
  const MAX_SIDE = 2560;
  async function loadImage(url) {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = img.naturalWidth || 1000, h = img.naturalHeight || 1000;
    const k = Math.min(1, MAX_SIDE / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, c.width, c.height);
    return { img: c, w, h };
  }

  function kindOf(file) {
    const type = file.type.split('/')[0];
    if (type === 'video' || type === 'audio' || type === 'image') return type;
    const ext = file.name.split('.').pop().toLowerCase();
    if (/^(mp4|mov|m4v|webm|mkv|ogv)$/.test(ext)) return 'video';
    if (/^(mp3|wav|m4a|aac|ogg|flac|opus)$/.test(ext)) return 'audio';
    if (/^(png|jpe?g|webp|gif|avif|bmp|svg)$/.test(ext)) return 'image';
    return null;
  }

  /** Reads a file and returns its project entry. */
  async function importFile(file) {
    let kind = kindOf(file);
    if (!kind) throw new Error('Not a video, audio or image file');
    const url = URL.createObjectURL(file);
    const m = { id: HC.model.uid('m'), name: file.name, kind, duration: 0, w: 0, h: 0 };
    try {
      if (kind === 'image') {
        const { img, w, h } = await loadImage(url);
        m.w = w;
        m.h = h;
        store.set(m.id, { file, url, img });
      } else {
        const el = document.createElement(kind);
        el.preload = 'auto';
        el.muted = true;
        el.playsInline = true; // iPhones load nothing without this
        el.src = url;
        await once(el, 'loadedmetadata');
        if (!isFinite(el.duration)) {
          // Browser recordings carry no length. Seeking far past the end makes it work it out.
          const p = once(el, 'durationchange');
          el.currentTime = 1e7;
          await p;
        }
        m.duration = el.duration;
        if (kind === 'video') {
          m.w = el.videoWidth;
          m.h = el.videoHeight;
          if (!m.w) m.kind = 'audio'; // audio in a video container
        }
        el.removeAttribute('src');
        el.load();
        store.set(m.id, { file, url });
      }
    } catch (e) {
      URL.revokeObjectURL(url);
      throw e;
    }
    return m;
  }

  /** Fills in thumbnails and the waveform. `onChange` fires as each part is ready. */
  async function analyse(m, onChange) {
    const s = store.get(m.id);
    if (!s || s.analysed) return;
    s.analysed = true;
    await Promise.all([
      m.kind === 'video' ? makeThumbs(m, s, onChange).catch(() => {}) : null,
      m.kind !== 'image' ? makePeaks(m, s, onChange).catch(() => {}) : null,
    ]);
  }

  async function makeThumbs(m, s, onChange) {
    const v = document.createElement('video');
    v.muted = true;
    v.preload = 'auto';
    v.playsInline = true;
    v.src = s.url;
    await once(v, 'loadedmetadata'); // iPhones wait for a seek before loading any picture
    const n = Math.max(1, Math.min(24, Math.ceil(m.duration)));
    s.thumbs = [];
    for (let i = 0; i < n; i++) {
      await seek(v, ((i + 0.5) / n) * m.duration);
      const c = document.createElement('canvas');
      c.height = THUMB_H;
      c.width = Math.max(1, Math.round((THUMB_H * m.w) / m.h));
      c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
      s.thumbs.push(c);
      if (i === 0 || i === n - 1 || i % 6 === 0) onChange();
    }
    v.removeAttribute('src');
    v.load();
  }

  async function makePeaks(m, s, onChange) {
    if (s.file.size > MAX_WAVE_BYTES) return;
    const data = await s.file.arrayBuffer();
    // A low sample rate keeps memory small; this is only for drawing.
    const buf = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(data);
    const step = Math.floor(8000 / PEAKS_PER_SEC);
    const ch = buf.getChannelData(0);
    const peaks = new Float32Array(Math.ceil(ch.length / step));
    for (let i = 0; i < ch.length; i++) {
      const v = Math.abs(ch[i]);
      const k = (i / step) | 0;
      if (v > peaks[k]) peaks[k] = v;
    }
    s.peaks = peaks;
    onChange();
  }

  /* ---------- Saving ---------- */
  let dbPromise = null;
  function db() {
    return (dbPromise = dbPromise || new Promise((res, rej) => {
      const r = indexedDB.open('horizon-cut', 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('files');
        r.result.createObjectStore('projects');
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }));
  }
  async function tx(name, mode, fn) {
    const d = await db();
    return new Promise((res, rej) => {
      const t = d.transaction(name, mode);
      const req = fn(t.objectStore(name));
      t.oncomplete = () => res(req && req.result);
      t.onerror = t.onabort = () => rej(t.error);
    });
  }
  const saveFile = (id) => tx('files', 'readwrite', (o) => o.put(store.get(id).file, id));
  const saveProject = (p, thumb) => tx('projects', 'readwrite', (o) => o.put({
    id: p.id, name: p.name, updated: Date.now(), duration: HC.model.duration(p), thumb, media: p.media.map((m) => m.id),
    data: JSON.stringify(p),
  }, p.id));

  /** Saved projects, newest first. Also clears out files that no project uses. */
  async function listProjects() {
    const old = await tx('projects', 'readonly', (o) => o.get('current')); // the first beta kept only one
    if (old) {
      const p = HC.model.upgrade(JSON.parse(old));
      if (p.media.length || p.clips.length) await saveProject(p, '');
      await tx('projects', 'readwrite', (o) => o.delete('current'));
    }
    const all = await tx('projects', 'readonly', (o) => o.getAll());
    const keep = new Set(all.flatMap((r) => r.media));
    for (const id of await tx('files', 'readonly', (o) => o.getAllKeys())) {
      if (!keep.has(id) && !store.has(id)) await tx('files', 'readwrite', (o) => o.delete(id));
    }
    return all.sort((a, b) => b.updated - a.updated);
  }
  const removeProject = (id) => tx('projects', 'readwrite', (o) => o.delete(id));

  function unload() {
    for (const s of store.values()) URL.revokeObjectURL(s.url);
    store.clear();
  }

  /** Loads a project and its files. If a file is gone or can't be read, the rest opens as a copy, so the saved
   *  original is not overwritten. `lost` gets the names of those files. */
  async function openProject(id, lost = []) {
    const row = await tx('projects', 'readonly', (o) => o.get(id));
    const p = HC.model.upgrade(JSON.parse(row.data));
    unload();
    for (const m of p.media) {
      const read = () => tx('files', 'readonly', (o) => o.get(m.id));
      const file = await read().catch(read).catch(() => null);
      if (!file) { lost.push(m.name); continue; }
      const s = { file, url: URL.createObjectURL(file) };
      if (m.kind === 'image') {
        const pic = await loadImage(s.url).catch(() => null);
        if (!pic) { lost.push(m.name); continue; }
        s.img = pic.img;
      }
      store.set(m.id, s);
    }
    p.media = p.media.filter((m) => store.has(m.id));
    p.clips = p.clips.filter((c) => !c.mediaId || store.has(c.mediaId));
    if (lost.length) {
      p.id = HC.model.uid('p');
      p.name += ' (copy)';
    }
    return p;
  }

  HC.media = { store, loadImage, importFile, analyse, seek, once, saveFile, saveProject, listProjects, removeProject, openProject, unload, THUMB_H, PEAKS_PER_SEC };
})(globalThis.HC);
