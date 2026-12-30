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
    const pic = el('i');
    const [w, h] = HC.model.RATIOS[ratio];
    pic.style.aspectRatio = `${w} / ${h}`;
    pic.style[w >= h ? 'width' : 'height'] = '46px';
    const holder = el('span', 'size-pic');
    holder.append(pic);
    const words = el('span');
    words.append(el('strong', '', where), el('small', '', `${name}, ${ratio}`));
    b.append(holder, words);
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
  $('home-fx').replaceChildren(...['Trending', 'AI', 'Blur'].map((group) => {
    const s = el('section');
    s.append(el('h2', '', { AI: 'AI effects for people', Trending: 'Trending effects', Blur: 'Blur effects' }[group]));
    s.append(el('p', 'hint', group === 'AI'
      ? 'Finds the person in your video or photo. It runs on your computer, so nothing is uploaded.'
      : 'Pick one, choose a video or photo, and it opens ready to go.'));
    const grid = el('div', 'fx-grid');
    for (const e of HC.fx.LIST) if (e.group === group && grid.children.length < 10) grid.append(HC.fx.tile(e.id, () => pick(e.id)));
    s.append(grid);
    return s;
  }));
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

  let doomed = null;
  async function show() {
    document.body.classList.add('at-home');
    $('home').hidden = false;
    let rows = [];
    try { rows = await HC.media.listProjects(); } catch (_) { app.toast('This browser is blocking storage, so projects will not be saved.'); }
    $('projects-section').hidden = !rows.length;
    $('projects').replaceChildren(...rows.map((r) => {
      const card = el('div', 'project');
      const open = el('button', 'project-open');
      const pic = el('span', 'project-pic');
      if (r.thumb) { const i = new Image(); i.src = r.thumb; i.alt = ''; pic.append(i); }
      open.append(pic, el('strong', '', r.name), el('small', '', `${HC.time(r.duration)}, ${ago(r.updated)}`));
      open.onclick = async () => {
        try { app.openProject(await HC.media.openProject(r.id)); } catch (_) { app.toast('That project could not be opened.'); }
      };
      const x = el('button', 'project-delete', '×');
      x.setAttribute('aria-label', 'Delete ' + r.name);
      x.onclick = () => {
        doomed = r.id;
        $('delete-name').textContent = r.name;
        $('delete-dialog').returnValue = '';
        $('delete-dialog').showModal();
      };
      card.append(open, x);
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
