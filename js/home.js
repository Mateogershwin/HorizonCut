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

  let doomed = null, opening = false;
  async function show() {
    document.body.classList.add('at-home');
    $('home').hidden = false;
    let rows = [];
    try { rows = await HC.media.listProjects(); } catch (_) { app.toast('This browser is blocking storage, so projects will not be saved.'); }
    $('projects-none').hidden = rows.length > 0;
    returning = rows.length > 0;
    greet(signedIn);
    if (HC.social) HC.social.route();
    $('projects').replaceChildren(...rows.map((r) => {
      const card = el('div', 'project');
      const open = el('button', 'project-open');
      const pic = el('span', 'project-pic');
      if (r.thumb) { const i = new Image(); i.src = r.thumb; i.alt = ''; pic.append(i); }
      open.append(pic, el('strong', '', r.name), el('small', '', `${HC.time(r.duration)}, ${ago(r.updated)}`));
      open.onclick = async () => {
        if (opening) return;
        opening = true;
        open.classList.add('busy');
        try {
          const lost = [];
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
        $('delete-name').textContent = r.name;
        $('delete-dialog').returnValue = '';
        $('delete-dialog').showModal();
      };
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
      card.append(open, x, keep);
      return card;
    }));
  }
  $('delete-dialog').onclose = async () => {
    if ($('delete-dialog').returnValue !== 'yes') return;
    await HC.media.removeProject(doomed);
    show();
  };
  $('go-home').onclick = async () => {
    await app.closeProject();
    show();
  };

  HC.ready = show();
})(globalThis.HC);
