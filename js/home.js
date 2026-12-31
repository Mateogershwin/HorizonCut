/* HorizonCut: the home screen. */
(function (HC) {
  'use strict';
  const el = HC.el;
  const app = HC.app;
  const $ = (id) => document.getElementById(id);

  const SIZES = [
    ['16:9', 'YouTube, X', 'Wide'],
    ['9:16', 'TikTok, Reels, Shorts', 'Phone'],
    ['4:5', 'Instagram post', 'Tall'],
    ['1:1', 'Any feed', 'Square'],
  ];
  $('sizes').replaceChildren(...SIZES.map(([ratio, where, name]) => {
    const b = el('button', 'size');
    const [w, h] = HC.model.RATIOS[ratio];
    // A window onto the sample scene, cropped the way a real video would be.
    const scene = HC.fx.samplePicture().pic, pic = el('canvas');
    const k = Math.sqrt(52000 / (w * h)); // about the same area for each shape
    pic.width = w * k * 2;
    pic.height = h * k * 2;
    pic.style.width = w * k + 'px';
    pic.style.aspectRatio = `${w} / ${h}`;
    const z = Math.max(pic.width / scene.width, pic.height / scene.height);
    const g = pic.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(scene, Math.min(0, Math.max(pic.width - scene.width * z, pic.width / 2 - 150 * z)), (pic.height - scene.height * z) / 2, scene.width * z, scene.height * z);
    const words = el('span', 'words');
    words.append(el('strong', '', where), el('small', '', `${name}, ${ratio}`));
    b.append(pic, words);
    b.dataset.ratio = ratio;
    b.onclick = () => {
      const p = HC.model.newProject();
      p.ratio = ratio;
      app.openProject(p);
    };
    return b;
  }));

  let wanted = null; // effect picked before choosing a file
  function pick(id) {
    wanted = id;
    $('quick-file').click();
  }
  const GROUPS = {
    Trending: ['Trending', 'Pick one, choose a video or photo, and it opens ready to go.'],
    AI: ['For people', 'Finds the person in your video or photo. It runs on your computer, so nothing is uploaded.'],
    Blur: ['Blur', 'Pick one, choose a video or photo, and it opens ready to go.'],
  };
  {
    const section = el('section'), head = el('div', 'fx-head'), hint = el('p', 'hint');
    const chips = el('div', 'chips');
    chips.style.margin = 0;
    head.append(el('h2', '', 'Start with an effect'), chips);
    section.append(head, hint);
    const grids = {};
    const choose = (g) => {
      hint.textContent = GROUPS[g][1];
      for (const k of Object.keys(GROUPS)) grids[k].hidden = k !== g;
      for (const b of chips.children) b.setAttribute('aria-pressed', String(b.dataset.group === g));
    };
    for (const [g, [name]] of Object.entries(GROUPS)) {
      const b = el('button', '', name);
      b.dataset.group = g;
      b.onclick = () => choose(g);
      chips.append(b);
      grids[g] = el('div', 'fx-grid');
      for (const e of HC.fx.LIST) if (e.group === g && grids[g].children.length < 10) grids[g].append(HC.fx.tile(e.id, () => pick(e.id)));
      section.append(grids[g]);
    }
    choose('Trending');
    $('home-fx').append(section);
  }
  $('quick-file').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const p = HC.model.newProject();
    app.openProject(p);
    await app.importFiles([file]);
    const m = p.media[0];
    if (!m) return;
    if (m.h > m.w * 1.2) p.ratio = '9:16';
    app.addFromMedia(m.id);
    if (wanted && m.kind !== 'audio') app.toggleFx(wanted);
  };

  const ago = (ms) => {
    const f = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
    const min = (ms - Date.now()) / 60000;
    if (min > -1) return 'Just now';
    if (min > -60) return f.format(Math.round(min), 'minute');
    if (min > -1440) return f.format(Math.round(min / 60), 'hour');
    return f.format(Math.round(min / 1440), 'day');
  };

  // New visitors get something to play with first; people coming back go straight to making a video.
  let returning = false, signedIn = false;
  function greet(member) {
    signedIn = member;
    $('try').hidden = returning || member;
    $('claim').hidden = returning || member || !HC.cloud.on;
  }
  async function openFile(file) {
    $('project-import').disabled = true;
    try {
      const name = await HC.media.unpackProject(file);
      await show();
      app.toast(`${name} is now in your projects.`);
    } catch (e) {
      console.error(e);
      app.toast(e.name === 'QuotaExceededError' ? 'There isn\'t enough room in this browser for that project.' : e.message);
    } finally { $('project-import').disabled = false; }
  }
  $('project-import').onclick = () => $('project-file').click();
  $('project-file').onchange = (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) openFile(f);
  };
  HC.home = { greet, pick, openFile };

  let doomed = null, opening = false, rows = [];
  async function show() {
    document.body.classList.add('at-home');
    $('home').hidden = false;
    rows = [];
    try { rows = await HC.media.listProjects(); } catch (_) { app.toast('This browser is blocking storage, so projects will not be saved.'); }
    if (HC.social) HC.social.route();
    paint();
    cloud();
  }
  /** Finds out what is in the cloud, then shows it with the rest. */
  async function cloud() {
    if (!document.body.classList.contains('at-home')) return;
    if (!HC.cloud.signedIn) { paint(); return; }
    if (!(await HC.sync.refresh())) return;
    paint();
    HC.sync.catchUp().catch(() => {});
    HC.sync.tidy().catch(() => {});
  }
  HC.home.cloud = cloud;
  HC.sync.onChange = (id) => {
    if (id === app.project.id) app.saveSaid();
    if (!document.body.classList.contains('at-home')) return;
    const b = $('projects').querySelector(`[data-project="${id}"]`), now = HC.sync.status({ id, updated: 0 });
    if (b && b.classList.contains('on') && / /.test(now || '') && /ing/.test(now)) b.textContent = now; // progress: don't rebuild what someone may be about to press
    else again();
  };
  let queued = false;
  function again() {
    if (queued) return;
    queued = true;
    setTimeout(async () => {
      queued = false;
      if (!document.body.classList.contains('at-home')) return;
      rows = await HC.media.listProjects().catch(() => rows);
      paint();
    }, 150);
  }

  function paint() {
    const here = new Set(rows.map((r) => r.id));
    const away = HC.sync.known.filter((k) => !here.has(k.id)).map((k) => ({ id: k.id, name: k.name, thumb: k.thumb, duration: k.seconds, updated: Date.parse(k.updated), away: true }));
    const all = [...rows, ...away].sort((a, b) => b.updated - a.updated);
    $('projects-none').hidden = all.length > 0;
    returning = all.length > 0;
    greet(signedIn);
    $('projects').replaceChildren(...all.map(card));
  }

  const said = (r) => { const s = HC.sync.status(r); return r.away && /^Newer/.test(s) ? 'In your cloud' : s; };
  function card(r) {
    const card = el('div', 'project');
    const open = el('button', 'project-open');
    const pic = el('span', 'project-pic');
    if (/^data:image\/jpeg;/.test(r.thumb || '')) { const i = new Image(); i.src = r.thumb; i.alt = ''; pic.append(i); }
    open.append(pic, el('strong', '', r.name), el('small', '', `${HC.time(r.duration)}, ${ago(r.updated)}`));
    open.onclick = async () => {
      if (opening) return;
      opening = true;
      open.classList.add('busy');
      try {
        const lost = [];
        await HC.sync.ready(r.id);
        app.openProject(await HC.media.openProject(r.id, lost));
        if (lost.length) app.toast(`This browser couldn't read ${lost.join(', ')}, so this is a copy without it. Your original project is unchanged.`);
      } catch (e) {
        console.error(e);
        app.toast(`That project could not be opened. Reload the page and try again. (${e && e.message || e})`);
      } finally {
        opening = false;
        open.classList.remove('busy');
      }
    };
    const x = el('button', 'project-delete', '×');
    x.setAttribute('aria-label', 'Delete ' + r.name);
    x.onclick = () => {
      doomed = r.id;
      const inCloud = !!HC.sync.status(r);
      $('delete-name').textContent = r.name;
      $('delete-note').textContent = !inCloud ? 'will be gone for good. Your original files aren\'t touched.'
        : r.away ? 'is only in your cloud. Deleting it means it\'s gone for good.' : 'is on this device and in your cloud.';
      $('delete-here').hidden = !inCloud || r.away;
      $('delete-yes').textContent = inCloud && !r.away ? 'Delete both' : 'Delete';
      $('delete-dialog').returnValue = '';
      $('delete-dialog').showModal();
    };
    const acts = el('div', 'project-acts');
    if (HC.cloud.projects) {
      const state = said(r);
      const b = el('button', 'project-cloud' + (state ? ' on' : ''), state || 'Save to cloud');
      b.dataset.project = r.id;
      b.setAttribute('aria-label', state ? `${r.name}: ${state}` : `Save ${r.name} to the cloud`);
      b.onclick = () => (state ? inCloud(r) : toCloud(r.id));
      acts.append(b);
    }
    if (!r.away) {
      const keep = el('button', 'project-save', 'Save to file');
      keep.setAttribute('aria-label', `Save ${r.name} to a file`);
      keep.onclick = async () => {
        keep.disabled = true;
        try {
          const { blob, name, lost } = await HC.media.packProject(r.id);
          const a = el('a'), url = URL.createObjectURL(blob);
          a.href = url;
          a.download = (name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'Project') + '.horizoncut';
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 600000); // big files take a while to save
          app.toast(lost.length ? `Saved without ${lost.join(', ')}, which this browser couldn't read.` : 'Saved to your downloads, with its videos, photos and music inside.');
        } catch (e) { console.error(e); app.toast('That project could not be saved to a file.'); } finally { keep.disabled = false; }
      };
      acts.append(keep);
    }
    card.append(open, x, acts);
    return card;
  }

  /* ---------- Saving to the cloud ---------- */
  function cloudBox(title, text, act, fn) {
    $('cloud-title').textContent = title;
    $('cloud-text').textContent = text;
    $('cloud-error').textContent = '';
    $('cloud-go').textContent = act;
    $('cloud-go').disabled = false;
    $('cloud-go').onclick = async () => {
      $('cloud-go').disabled = true;
      try { await fn(); $('cloud-dialog').close(); } catch (e) { $('cloud-error').textContent = e.message; $('cloud-go').disabled = false; }
    };
    if (!$('cloud-dialog').open) $('cloud-dialog').showModal();
  }
  function toCloud(id) {
    HC.social.need(async () => {
      try {
        const [{ row, size }, room] = await Promise.all([HC.sync.measure(id), HC.cloud.call('cloud_space')]);
        const left = Math.max(0, room.limit - room.used);
        cloudBox('Save to your cloud?', `${row.name} and its videos, photos and music (${HC.sync.mb(size)}) will be uploaded, so you can open it anywhere you log in. After that, changes save there by themselves. `
          + `Only your account can open it in HorizonCut, though the people who run HorizonCut's storage could technically reach the files. You have ${HC.sync.mb(left)} of space left.`, 'Upload', async () => {
          if (size > left) throw new Error('There isn\'t enough space for this one. Take another project out of the cloud first, or use Save to file.');
          HC.sync.push(id, true).then(() => app.toast(`${row.name} is in your cloud. Log in on another device to open it there.`), (e) => app.toast(e.message));
        });
      } catch (e) { app.toast(e.message); }
    });
  }
  async function inCloud(r) {
    let room = null;
    try { room = await HC.cloud.call('cloud_space'); } catch (_) { /* no internet */ }
    cloudBox(r.name, `${said(r) || 'In your cloud'}. ` + (room ? `Your cloud is using ${HC.sync.mb(room.used)} of ${HC.sync.mb(room.limit)}. ` : '')
      + (r.away ? 'Open it once on this device before taking it out of the cloud, or it will be gone.' : 'Taking it out of the cloud frees that space. It stays on this device.'), 'Take out of the cloud', async () => {
      await HC.sync.remove(r.id);
      again();
      if (r.id === app.project.id) app.saveSaid();
    });
    $('cloud-go').hidden = !!r.away;
    $('cloud-dialog').addEventListener('close', () => { $('cloud-go').hidden = false; }, { once: true });
  }
  $('to-cloud').onclick = async () => {
    const p = app.project;
    await app.saveNow();
    if (HC.sync.linked(p.id)) inCloud(await HC.media.row(p.id));
    else toCloud(p.id);
  };

  $('delete-dialog').onclose = async () => {
    const what = $('delete-dialog').returnValue, id = doomed;
    if (what !== 'yes' && what !== 'here') return;
    try {
      if (what === 'yes' && HC.sync.status({ id, updated: 0 })) await HC.sync.remove(id);
      await HC.media.removeProject(id);
    } catch (e) { app.toast(e.message); }
    show();
  };
  $('go-home').onclick = async () => {
    await app.closeProject();
    show();
  };

  HC.ready = show();
})(globalThis.HC);
