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

  /* Reading videos for their timeline pictures and waveforms is by far the heaviest thing opening a project does.
   * So: one video at a time, never while something is moving, within a time limit, and only once. The results
   * are kept in a database of their own, so the one with people's projects never needs changing. */
  const PICTURE_TIME = 12000;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const lanes = { pictures: Promise.resolve(), sound: Promise.resolve() };
  /** Runs `fn` after the others in its lane, once things are quiet, unless its project has been closed. */
  function inLane(lane, m, s, fn) {
    const job = lanes[lane].then(async () => {
      if (await quiet(m, s)) await fn();
    }).catch(() => {});
    lanes[lane] = job;
    return job;
  }
  /** Waits until nobody is playing or dragging. False once the project has been closed. */
  async function quiet(m, s) {
    while (HC.media.busy() && store.get(m.id) === s) await sleep(250);
    return store.get(m.id) === s;
  }

  let extras = null;
  function extra(mode, fn) {
    extras = extras || new Promise((res, rej) => {
      const r = indexedDB.open('horizoncut-extras', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('media');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return extras.then((d) => new Promise((res, rej) => {
      const t = d.transaction('media', mode), req = fn(t.objectStore('media'));
      t.oncomplete = () => res(req && req.result);
      t.onerror = t.onabort = () => rej(t.error);
    }));
  }

  /** Fills in thumbnails and the waveform. `onChange` fires as each part is ready. */
  function analyse(m, onChange) {
    const s = store.get(m.id);
    if (!s || s.analysed || m.kind === 'image') return;
    s.analysed = true;
    s.heard = (async () => {
      const kept = await extra('readonly', (o) => o.get(m.id)).catch(() => null) || {};
      if (kept.strip) await cutStrip(s, kept).catch(() => { kept.strip = null; });
      if (kept.peaks) s.peaks = Float32Array.from(kept.peaks, (v) => v / 255);
      if (kept.strip || kept.peaks) onChange();
      const keep = () => extra('readwrite', (o) => o.put(kept, m.id)).catch(() => {});
      const pictures = m.kind !== 'video' || kept.strip ? null : inLane('pictures', m, s, async () => {
        kept.strip = await makeThumbs(m, s, onChange);
        if (kept.strip) { kept.n = s.thumbs.length; await keep(); }
      });
      const sound = kept.peaks || kept.silent ? null : inLane('sound', m, s, async () => {
        await makePeaks(m, s, onChange).catch(() => { kept.silent = true; }); // no sound in it
        if (s.peaks) kept.peaks = Uint8Array.from(s.peaks, (v) => Math.min(255, Math.round(v * 255)));
        await keep();
      });
      Promise.all([pictures, sound]).then(() => { s.done = true; });
      await sound;
    })();
  }

  async function cutStrip(s, { strip, n }) {
    const pic = await createImageBitmap(strip), w = pic.width / n;
    s.thumbs = Array.from({ length: n }, (_, i) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = THUMB_H;
      c.getContext('2d').drawImage(pic, -i * w, 0);
      return c;
    });
    pic.close();
  }

  /** Resolves to all the thumbnails in one picture, or null if the project was closed. */
  async function makeThumbs(m, s, onChange) {
    const v = document.createElement('video');
    v.muted = true;
    v.preload = 'auto';
    v.playsInline = true;
    v.src = s.url;
    try {
      await once(v, 'loadedmetadata'); // iPhones wait for a seek before loading any picture
      const n = Math.max(1, Math.min(24, Math.ceil(m.duration)));
      const w = Math.max(1, Math.round((THUMB_H * m.w) / m.h));
      // The start, then spread out, so a video that is slow to read still has pictures all along it.
      const order = [];
      for (let step = 32; step >= 1; step /= 2) for (let i = 0; i < n; i += step) if (!order.includes(i)) order.push(i);
      const got = new Map();
      let spent = 0;
      for (const i of order) {
        if (!(await quiet(m, s))) return null;
        const from = performance.now();
        await seek(v, ((i + 0.5) / n) * m.duration);
        const c = document.createElement('canvas');
        c.height = THUMB_H;
        c.width = w;
        c.getContext('2d').drawImage(v, 0, 0, w, THUMB_H);
        got.set(i, c);
        const near = (k) => got.get([...got.keys()].reduce((a, b) => (Math.abs(b - k) < Math.abs(a - k) ? b : a)));
        s.thumbs = Array.from({ length: n }, (_, k) => near(k));
        if (got.size === 1 || got.size % 6 === 0) onChange();
        spent += performance.now() - from;
        if (spent > PICTURE_TIME) break;
      }
      onChange();
      const all = document.createElement('canvas');
      all.width = w * n;
      all.height = THUMB_H;
      s.thumbs.forEach((c, i) => all.getContext('2d').drawImage(c, i * w, 0));
      return await new Promise((r) => all.toBlob(r, 'image/jpeg', 0.8));
    } finally {
      v.removeAttribute('src');
      v.load();
    }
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

  /** Finds the beats in a file once, and keeps them with the project. */
  async function findBeats(m) {
    if (m.beats) return m.beats;
    const data = await store.get(m.id).file.arrayBuffer();
    const buf = await new OfflineAudioContext(1, 1, HC.beats.RATE).decodeAudioData(data);
    const { beats, bpm } = await HC.beats.find(buf.getChannelData(0));
    m.beats = beats;
    m.bpm = bpm;
    return beats;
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
    const keep = new Set([...all.flatMap((r) => r.media), ...arriving]);
    for (const id of await tx('files', 'readonly', (o) => o.getAllKeys())) {
      if (!keep.has(id) && !store.has(id)) await tx('files', 'readwrite', (o) => o.delete(id));
    }
    extra('readonly', (o) => o.getAllKeys()).then((ids) => {
      for (const id of ids) if (!keep.has(id) && !store.has(id)) extra('readwrite', (o) => o.delete(id));
    }).catch(() => {});
    return all.sort((a, b) => b.updated - a.updated);
  }
  const row = (id) => tx('projects', 'readonly', (o) => o.get(id));
  const file = (id) => tx('files', 'readonly', (o) => o.get(id)).catch(() => null);
  const arriving = new Set(); // files whose project isn't stored yet, so they don't look unused
  /** Stores a project from the cloud, files first. */
  async function receive(r, files) {
    for (const [id] of files) arriving.add(id);
    try {
      for (const [id, f] of files) await tx('files', 'readwrite', (o) => o.put(f, id));
      await tx('projects', 'readwrite', (o) => o.put(r, r.id));
    } finally { for (const [id] of files) arriving.delete(id); }
  }
  /** A second copy of a project, sharing its files. */
  async function duplicate(id, name) {
    const r = await row(id), p = JSON.parse(r.data);
    p.id = HC.model.uid('p');
    p.name = name;
    await tx('projects', 'readwrite', (o) => o.put({ ...r, id: p.id, name, data: JSON.stringify(p) }, p.id));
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

  /* A project file is one line of text, one with the length of the details, the details as JSON, then every
   * video, photo and song, end to end. Blobs are joined and cut without reading them into memory. */
  const MARK = 'HorizonCut project 1';

  async function packProject(id) {
    const row = await tx('projects', 'readonly', (o) => o.get(id));
    const project = JSON.parse(row.data), files = [], blobs = [], lost = [];
    for (const m of project.media) {
      const read = () => tx('files', 'readonly', (o) => o.get(m.id));
      const f = await read().catch(read).catch(() => null);
      if (!f) { lost.push(m.name); continue; }
      files.push({ id: m.id, name: f.name || m.name, type: f.type, size: f.size });
      blobs.push(f);
    }
    const head = new Blob([JSON.stringify({ project, files, thumb: row.thumb, duration: row.duration })]);
    return { blob: new Blob([`${MARK}\n${head.size}\n`, head, ...blobs], { type: 'application/octet-stream' }), name: row.name, lost };
  }

  /** Adds the project in a file to this browser, as a new one. Resolves to its name. */
  async function unpackProject(file) {
    const [mark, length] = (await file.slice(0, 64).text()).split('\n');
    if (mark !== MARK || !/^\d+$/.test(length)) throw new Error('That isn\'t a HorizonCut project file.');
    let at = MARK.length + length.length + 2;
    let d;
    try { d = JSON.parse(await file.slice(at, (at += +length)).text()); } catch (_) { throw new Error('That project file is damaged.'); }
    if (at + d.files.reduce((n, f) => n + f.size, 0) !== file.size) throw new Error('That project file isn\'t complete. Save it again and try once more.');
    const p = HC.model.upgrade(d.project), ids = new Map();
    p.id = HC.model.uid('p');
    for (const f of d.files) {
      ids.set(f.id, HC.model.uid('m'));
      const part = new File([file.slice(at, (at += f.size))], f.name, { type: f.type });
      await tx('files', 'readwrite', (o) => o.put(part, ids.get(f.id)));
    }
    p.media = p.media.filter((m) => ids.has(m.id));
    p.clips = p.clips.filter((c) => !c.mediaId || ids.has(c.mediaId));
    for (const m of p.media) m.id = ids.get(m.id);
    for (const c of p.clips) if (c.mediaId) c.mediaId = ids.get(c.mediaId);
    if (p.background.startsWith('m:')) p.background = ids.has(p.background.slice(2)) ? 'm:' + ids.get(p.background.slice(2)) : '#000000';
    await saveProject(p, /^data:image\/jpeg;/.test(d.thumb) ? d.thumb : '');
    return p.name;
  }

  HC.media = { busy: () => false, store, loadImage, importFile, analyse, seek, once, saveFile, saveProject, listProjects, removeProject, openProject, packProject, unpackProject, findBeats, row, file, receive, duplicate, unload, THUMB_H, PEAKS_PER_SEC };
})(globalThis.HC);
