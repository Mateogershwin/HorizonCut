/* HorizonCut: projects kept in the cloud, so they open on any device you log in on. Only the ones someone turns
 * this on for. Everything still works from this device: the cloud holds a second copy.
 * A media file never changes once imported, so each is uploaded once, in parts (one file can be 50 MB at most). */
(function (HC) {
  'use strict';
  const { cloud } = HC;
  const PART = 40 * 1048576;
  const STORE = 'horizoncut-cloud'; // {person: {project: {v: version, at: when the copy here matched it}}}
  let links = {};
  try { links = JSON.parse(localStorage.getItem(STORE)) || {}; } catch (_) { /* none yet */ }
  const mine = () => (links[cloud.userId] = links[cloud.userId] || {});
  function link(id, l) {
    if (l) mine()[id] = l; else delete mine()[id];
    try { localStorage.setItem(STORE, JSON.stringify(links)); } catch (_) { /* asked again next time */ }
  }
  const on = () => cloud.projects && cloud.signedIn;
  const linked = (id) => (on() && mine()[id]) || null;

  let known = []; // what is in the cloud, as last heard
  const saying = new Map(); // project -> what it is doing right now
  function say(id, text) {
    if (text) saying.set(id, text); else saying.delete(id);
    HC.sync.onChange(id);
  }

  let line = Promise.resolve();
  /** One job at a time, so two saves never race. */
  function next(fn) {
    const job = line.then(fn);
    line = job.catch(() => {});
    return job;
  }

  const mb = (n) => (n < 1048576 ? 'less than 1 MB' : n > 1e9 ? (n / 1073741824).toFixed(1) + ' GB' : Math.round(n / 1048576) + ' MB');
  /** What saving this project would take. */
  async function measure(id) {
    const row = await HC.media.row(id);
    const files = await Promise.all(JSON.parse(row.data).media.map(async (m) => ({ m, file: await HC.media.file(m.id) })));
    const bad = files.find((f) => !f.file);
    if (bad) throw new Error(`This browser can't read ${bad.m.name}, so the project can't be uploaded.`);
    const have = new Set(await cloud.call('cloud_files'));
    const parts = files.flatMap(({ m, file }) => Array.from({ length: Math.max(1, Math.ceil(file.size / PART)) }, (_, i) => ({
      path: `${cloud.userId}/${m.id}/${i}`, blob: file.slice(i * PART, (i + 1) * PART),
    }))).filter((p) => !have.has(p.path));
    return { row, files, parts, size: parts.reduce((n, p) => n + p.blob.size, 0) };
  }

  /** Uploads what is new. `first` when it isn't in the cloud yet. */
  const push = (id, first) => next(async () => {
    const l = linked(id);
    if (!on() || (!l && !first)) return;
    say(id, 'Saving to the cloud…');
    try {
      const { row, files, parts, size } = await measure(id);
      if (l && row.updated <= l.at) return;
      if (size) {
        const { used, limit } = await cloud.call('cloud_space');
        if (used + size > limit) throw new Error(`Not enough cloud space: this needs ${mb(size)} and you have ${mb(Math.max(0, limit - used))} left. It's still safe on this device.`);
      }
      let sent = 0;
      for (const p of parts) {
        await cloud.put(p.path, p.blob, (k) => say(id, `Uploading ${Math.min(99, Math.floor((100 * (sent + k * p.blob.size)) / size))}%`));
        sent += p.blob.size;
      }
      const v = await cloud.call('cloud_save', {
        p_id: id, p_name: row.name.slice(0, 100) || 'Untitled project', p_data: JSON.parse(row.data), p_thumb: row.thumb || '', p_seconds: row.duration, p_version: l ? l.v : 0,
        p_files: files.map(({ m, file }) => ({ id: m.id, name: file.name || m.name, type: file.type, size: file.size, parts: Math.max(1, Math.ceil(file.size / PART)) })),
      });
      link(id, { v, at: row.updated });
      known = [{ id, name: row.name, thumb: row.thumb, seconds: row.duration, version: v, updated: new Date(row.updated).toISOString() }, ...known.filter((k) => k.id !== id)];
    } catch (e) {
      if (e.code === 'PT409' || e.status === 409) { link(id, { ...(l || { v: 0, at: 0 }), split: true }); e.message = 'This project was also changed on another device. Both versions will be kept the next time you open it.'; }
      if (e.code === 'PT410' || e.status === 410) link(id, null);
      throw e;
    } finally { say(id, null); }
  });

  /** Puts the cloud's copy on this device. */
  const pull = (id) => next(async () => {
    say(id, 'Downloading…');
    try {
      const d = await cloud.call('cloud_project', { p_id: id });
      if (!d) throw new Error('That project isn\'t in your cloud any more.');
      const got = [], size = d.files.reduce((n, f) => n + f.size, 0);
      let done = 0;
      for (const f of d.files) {
        if (!(await HC.media.file(f.id))) {
          const parts = [];
          for (let i = 0; i < f.parts; i++) {
            parts.push(await cloud.get(`${cloud.userId}/${f.id}/${i}`));
            say(id, `Downloading ${Math.min(99, Math.floor((100 * (done + parts.reduce((n, b) => n + b.size, 0))) / (size || 1)))}%`);
          }
          const file = new File(parts, f.name, { type: f.type });
          if (file.size !== f.size) throw new Error('The download was cut off. Try again.');
          got.push([f.id, file]);
        }
        done += f.size;
      }
      const at = Date.parse(d.updated);
      await HC.media.receive({ id, name: d.name, updated: at, duration: d.seconds, thumb: /^data:image\/jpeg;/.test(d.thumb) ? d.thumb : '', media: d.data.media.map((m) => m.id), data: JSON.stringify(d.data) }, got);
      link(id, { v: d.version, at });
    } finally { say(id, null); }
  });

  let waiting = null, waitingFor = null;
  /** The project was just saved on this device. Sends it once changes have stopped for a moment. */
  function changed(id) {
    const l = linked(id);
    if (!l || l.split) return;
    if (waitingFor && waitingFor !== id) flush();
    clearTimeout(waiting);
    waitingFor = id;
    waiting = setTimeout(flush, 6000);
  }
  function flush() {
    clearTimeout(waiting);
    const id = waitingFor;
    waiting = waitingFor = null;
    if (id) push(id).catch((e) => { HC.sync.onChange(id); if (e.status || !navigator.onLine) HC.sync.failed = e.message; if (e.code || /space/.test(e.message)) HC.app.toast(e.message); });
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
  window.addEventListener('online', () => HC.sync.catchUp());
  window.addEventListener('beforeunload', (e) => { if ([...saying.values()].some((s) => s.startsWith('Uploading'))) e.preventDefault(); });

  HC.sync = {
    onChange() {}, mb, measure, push, pull, changed, flush, linked,
    get known() { return on() ? known : []; },
    /** Asks what is in the cloud. Resolves to true if it could be reached. */
    async refresh() {
      if (!on()) { known = []; return false; }
      const who = cloud.userId;
      try {
        const list = await cloud.call('cloud_projects');
        if (who !== cloud.userId) return false;
        known = list;
      } catch (_) { return false; }
      for (const id of Object.keys(mine())) if (!known.some((k) => k.id === id)) link(id, null); // taken out on another device
      return true;
    },
    /** What to show under a project: null when it isn't in the cloud. */
    status(row) {
      if (saying.has(row.id)) return saying.get(row.id);
      const l = linked(row.id), c = HC.sync.known.find((k) => k.id === row.id);
      if (!l && !c) return null;
      if (c && (!l || c.version > l.v)) return 'Newer version in the cloud';
      return row.updated > l.at ? 'Waiting to save to the cloud' : 'Saved to the cloud';
    },
    /** Before a project opens: brings the newest version here. Work done in both places is kept as two projects. */
    async ready(id) {
      const c = HC.sync.known.find((k) => k.id === id);
      const l = linked(id), row = await HC.media.row(id);
      if (!row) { await pull(id); return; }
      if (!c || (l && c.version <= l.v)) return;
      if (!l || row.updated > l.at) {
        await HC.media.duplicate(id, `${row.name} (from this device)`);
        HC.app.toast('This project was changed on two devices, so you now have both versions.');
      }
      await pull(id);
    },
    /** Sends anything that changed while there was no internet. */
    async catchUp() {
      if (!on()) return;
      for (const r of await HC.media.listProjects()) {
        const l = linked(r.id), c = known.find((k) => k.id === r.id);
        if (l && !l.split && r.updated > l.at && (!c || c.version === l.v)) await push(r.id).catch(() => {});
      }
    },
    async remove(id) {
      if (waitingFor === id) { clearTimeout(waiting); waitingFor = null; }
      await next(async () => {
        const spare = await cloud.call('cloud_remove', { p_id: id });
        link(id, null);
        known = known.filter((k) => k.id !== id);
        for (const path of spare) await cloud.drop(path);
      });
    },
    /** Deletes files left behind by uploads that never finished. */
    async tidy() { for (const path of await cloud.call('cloud_spare')) await cloud.drop(path); },
    /** Deletes every project and file. For closing an account. */
    async removeAll() {
      for (const k of await cloud.call('cloud_projects')) await HC.sync.remove(k.id);
      for (const path of await cloud.call('cloud_files')) await cloud.drop(path);
      delete links[cloud.userId];
    },
  };
})(globalThis.HC);
