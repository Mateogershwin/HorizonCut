/* HorizonCut: profiles, posted clips and followers. Pages are picked by the address: #/clips, #/@name, #/clip/<id>. */
(function (HC) {
  'use strict';
  const { el, cloud, app } = HC;
  const $ = (id) => document.getElementById(id);
  const NAME = /^[a-z0-9_]{3,20}$/;
  let me = null;
  const button = (text, cls, fn) => { const b = el('button', cls, text); b.type = 'button'; b.onclick = fn; return b; };
  const count = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
  const link = (href, cls, text) => { const a = el('a', cls, text); a.href = href; return a; };

  function avatar(p, size) {
    const a = el('span', 'avatar');
    a.style.width = a.style.height = size + 'px';
    a.style.fontSize = size * 0.45 + 'px';
    if (p.avatar) {
      const i = new Image();
      i.src = cloud.fileUrl(p.avatar);
      i.alt = '';
      a.append(i);
    } else {
      a.textContent = (p.name || p.username || '?')[0].toUpperCase();
      a.style.background = `hsl(${[...p.username].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)} 55% 38%)`;
    }
    return a;
  }
  /** Runs a button's job once at a time and shows anything that goes wrong. */
  async function busy(b, fn, where) {
    b.disabled = true;
    if (where) where.textContent = '';
    try { return await fn(); } catch (e) { if (where) where.textContent = e.message; else app.toast(e.message); return undefined; } finally { b.disabled = false; }
  }

  /* ---------- Joining and logging in ---------- */
  let after = null; // what the person was doing when asked to join
  const MODES = {
    join: ['Join HorizonCut', 'Join', 'It\'s free, and we don\'t ask for your email.'],
    login: ['Log in', 'Log in', ''],
    recover: ['Set a new password', 'Change password', 'Use the recovery code you were given when you joined.'],
  };
  let mode = 'join';
  function setMode(m) {
    mode = m;
    const [title, go, hint] = MODES[m];
    $('join-title').textContent = title;
    $('join-go').textContent = go;
    $('join-hint').textContent = hint;
    $('join-error').textContent = '';
    $('join-code-row').hidden = m !== 'recover';
    $('join-age-row').hidden = m !== 'join';
    $('join-pass-label').textContent = m === 'recover' ? 'New password' : 'Password';
    $('join-pass').autocomplete = m === 'login' ? 'current-password' : 'new-password';
    $('to-join').hidden = m === 'join';
    $('to-login').hidden = m === 'login';
    $('to-recover').hidden = m !== 'login';
    $('join-form').hidden = false;
    $('join-done').hidden = true;
  }
  function ask(m = 'join', then = null, name = '') {
    after = then;
    setMode(m);
    if (name) $('join-name').value = name;
    if (!$('join-dialog').open) $('join-dialog').showModal();
  }
  /** Runs `fn` if signed in; otherwise offers to join and runs it afterwards. */
  const need = (fn) => (me ? fn() : ask('join', fn));

  function showCode(code) {
    $('join-form').hidden = true;
    $('join-done').hidden = false;
    $('join-title').textContent = `Welcome, @${me.username}`;
    $('code').textContent = code;
    $('code-copy').textContent = 'Copy';
  }
  $('code-copy').onclick = async () => {
    try { await navigator.clipboard.writeText($('code').textContent); $('code-copy').textContent = 'Copied'; } catch (_) { getSelection().selectAllChildren($('code')); }
  };
  $('join-form').onsubmit = (e) => {
    e.preventDefault();
    const name = $('join-name').value.trim().toLowerCase().replace(/^@/, ''), pass = $('join-pass').value;
    busy($('join-go'), async () => {
      if (!NAME.test(name)) throw new Error('Usernames are 3 to 20 letters, numbers or underscores.');
      if (mode !== 'login' && pass.length < 8) throw new Error('Use at least 8 characters for the password.');
      if (mode === 'join') {
        if (!$('join-age').checked) throw new Error('Tick the box to say you\'re 13 or over and agree to the rules.');
        const code = await cloud.join(name, pass);
        await signedIn();
        showCode(code);
        return;
      }
      if (mode === 'recover' && !(await cloud.recover(name, $('join-code').value, pass))) throw new Error('That username and recovery code don\'t match.');
      await cloud.login(name, pass);
      let code = null;
      if (!(await cloud.me())) code = await cloud.begin(); // joined, but was cut off before the profile was made
      await signedIn();
      if (code) showCode(code);
      else $('join-dialog').close();
    }, $('join-error'));
  };
  $('to-join').onclick = () => setMode('join');
  $('to-login').onclick = () => setMode('login');
  $('to-recover').onclick = () => setMode('recover');
  $('join-dialog').onclose = () => {
    $('join-pass').value = $('join-code').value = $('code').textContent = '';
    const fn = after;
    after = null;
    if (me && fn) fn();
  };

  async function signedIn() {
    me = await cloud.me();
    paintAccount();
    HC.home.greet(!!me);
    route();
    HC.home.cloud();
  }
  function paintAccount() {
    $('join').hidden = !cloud.on || !!me;
    $('my-page').hidden = !me;
    if (me) {
      $('my-page').href = '#/@' + me.username;
      $('my-page').replaceChildren(avatar(me, 34));
      $('my-page').setAttribute('aria-label', 'Your profile');
    }
    $('nav-me').href = me ? '#/@' + me.username : '#/join';
  }

  /* ---------- Pages ---------- */
  const VIEWS = ['create', 'clips', 'profile'];
  function show(view) {
    for (const v of VIEWS) $('view-' + v).hidden = v !== view;
    for (const [id, v] of [['nav-create', 'create'], ['nav-clips', 'clips'], ['nav-me', 'profile']]) {
      if (v === view && (v !== 'profile' || (me && location.hash === '#/@' + me.username))) $(id).setAttribute('aria-current', 'page');
      else $(id).removeAttribute('aria-current');
    }
  }
  let turn = 0; // ignores answers that arrive after moving on
  function route() {
    const h = location.hash;
    let m;
    if (!cloud.on || (!cloud.clips && /^#\/clip/.test(h))) { show('create'); return; }
    if ((m = h.match(/^#\/clip\/([0-9a-f-]{36})$/))) {
      if ($('view-profile').hidden) { show('clips'); if (!$('clips-grid').children.length) loadClips('new'); }
      openClip(m[1]);
      return;
    }
    if ($('clip-dialog').open) $('clip-dialog').close();
    if (h === '#/clips') { show('clips'); loadClips(feed); }
    else if ((m = h.match(/^#\/@([a-z0-9_]{3,20})$/i))) { show('profile'); loadProfile(m[1].toLowerCase()); }
    else if (h === '#/join') { history.replaceState(null, '', '#/'); show('create'); if (!me) ask('join'); }
    else show('create');
  }
  window.addEventListener('hashchange', () => { if (document.body.classList.contains('at-home')) { route(); scrollTo(0, 0); } });

  function card(c) {
    const a = link('#/clip/' + c.id, 'clip-card');
    const pic = el('span', 'clip-pic'), i = new Image();
    i.loading = 'lazy';
    i.alt = '';
    i.src = cloud.fileUrl(c.thumb);
    pic.append(i, el('span', 'len', HC.time(c.seconds)));
    if (c.hidden) pic.append(el('span', 'held', 'Hidden while we check it'));
    a.append(pic, el('strong', '', c.caption || 'Untitled'), el('small', '', '@' + c.username));
    return a;
  }
  /** Fills a grid, with a button for more. */
  async function fill(grid, args, empty, mine = ++turn) {
    grid.replaceChildren(el('p', 'hint', 'Loading…'));
    let more = null;
    const next = async (before) => {
      const list = await cloud.call('feed', { ...args, p_before: before });
      if (mine !== turn) return;
      if (!before) grid.replaceChildren(...(list.length ? [] : [empty()]));
      if (more) more.remove();
      grid.append(...list.map(card));
      if (list.length === 24) grid.append((more = button('Show more', 'wide more', () => busy(more, () => next(list[23].created)))));
    };
    try { await next(null); } catch (e) { if (mine === turn) grid.replaceChildren(el('p', 'hint', e.message)); }
  }

  let feed = 'new';
  function loadClips(kind) {
    feed = kind;
    $('feed-new').setAttribute('aria-pressed', String(kind === 'new'));
    $('feed-following').setAttribute('aria-pressed', String(kind === 'following'));
    return fill($('clips-grid'), { p_kind: kind }, () => {
      const d = el('div', 'nothing');
      d.append(el('h2', '', kind === 'new' ? 'Nobody has posted yet' : 'No clips here yet'),
        el('p', 'hint', kind === 'new' ? 'Make something, export it, then press Post. Yours could be the first.' : 'Follow people and their clips show up here.'),
        kind === 'new' ? button('Start a video', 'primary', () => { location.hash = '#/'; }) : button('See everyone\'s clips', '', () => loadClips('new')));
      return d;
    });
  }
  $('feed-new').onclick = () => loadClips('new');
  $('feed-following').onclick = () => need(() => loadClips('following'));

  function followButton(p, done) {
    const b = button(p.followed ? 'Following' : 'Follow', p.followed ? '' : 'primary', () => need(() => busy(b, async () => {
      if (me.username === p.username) return;
      const now = await cloud.call('set_follow', { p_username: p.username, p_on: !p.followed });
      Object.assign(p, now);
      if (!b.isConnected) { route(); return; } // the page was redrawn while joining
      b.textContent = p.followed ? 'Following' : 'Follow';
      b.className = p.followed ? '' : 'primary';
      b.setAttribute('aria-pressed', String(p.followed));
      done(p);
    })));
    b.setAttribute('aria-pressed', String(!!p.followed));
    return b;
  }

  async function loadProfile(username) {
    const mine = ++turn, head = $('profile-head'), grid = $('profile-grid');
    head.replaceChildren(el('p', 'hint', 'Loading…'));
    grid.replaceChildren();
    let p;
    try { p = await cloud.call('profile', { p_username: username }); } catch (e) { if (mine === turn) head.replaceChildren(el('p', 'hint', e.message)); return; }
    if (mine !== turn) return;
    if (!p) { head.replaceChildren(el('h1', '', 'No one here'), el('p', 'hint', `There's no profile called @${username}.`)); return; }
    const words = el('div', 'who');
    words.append(el('h1', '', p.name), el('p', 'at-name', '@' + p.username));
    const stats = el('p', 'stats');
    const paint = () => {
      stats.replaceChildren(
        button(count(p.followers, 'follower', 'followers'), 'stat', () => people(p, 'followers')),
        button(`${p.following.toLocaleString()} following`, 'stat', () => people(p, 'following')),
        ...(cloud.clips ? [el('span', 'stat', count(p.clips, 'clip', 'clips'))] : []));
    };
    paint();
    words.append(stats);
    if (p.bio) words.append(el('p', 'bio', p.bio));
    const acts = el('div', 'acts');
    if (p.mine) {
      if (cloud.clips) acts.append(button('Post a clip', 'primary', () => $('post-file').click()));
      acts.append(button('Edit profile', '', () => editProfile()), button('Log out', '', async () => {
        await cloud.logout();
        me = null;
        paintAccount();
        HC.home.greet(false);
        location.hash = '#/';
        HC.home.cloud();
      }));
      if (me && me.staff) acts.append(button('Reports', '', () => reports()));
    } else {
      if (!p.blocked) acts.append(followButton(p, paint));
      acts.append(button(p.blocked ? 'Unblock' : 'Block', '', (e) => need(() => busy(e.target, async () => {
        await cloud.call('set_block', { p_username: p.username, p_on: !p.blocked });
        app.toast(p.blocked ? `You unblocked @${p.username}.` : `You blocked @${p.username}. You won't see each other.`);
        loadProfile(username);
      }))), button('Report', '', () => need(() => report(null, p.username))));
    }
    words.append(acts);
    head.replaceChildren(avatar(p, 104), words);
    if (cloud.clips) fill(grid, { p_kind: 'by', p_username: username }, () => el('p', 'hint', p.mine ? 'Nothing posted yet. Export a video, then press Post.' : 'Nothing posted yet.'), mine);
  }

  async function people(p, kind) {
    $('people-title').textContent = kind === 'followers' ? `@${p.username}'s followers` : `People @${p.username} follows`;
    $('people-list').replaceChildren(el('p', 'hint', 'Loading…'));
    $('people-dialog').showModal();
    try {
      const list = await cloud.call('people', { p_username: p.username, p_kind: kind });
      $('people-list').replaceChildren(...(list.length ? list.map((q) => {
        const a = link('#/@' + q.username, 'person'), w = el('span');
        w.append(el('strong', '', q.name), el('small', '', '@' + q.username));
        a.append(avatar(q, 40), w);
        a.onclick = () => $('people-dialog').close();
        return a;
      }) : [el('p', 'hint', 'No one yet.')]));
    } catch (e) { $('people-list').replaceChildren(el('p', 'hint', e.message)); }
  }

  /* ---------- One clip ---------- */
  let cameFrom = '#/clips';
  async function openClip(id) {
    const v = $('clip-video');
    $('clip-words').replaceChildren(el('p', 'hint', 'Loading…'));
    if (!$('clip-dialog').open) $('clip-dialog').showModal();
    let c = null, err = '';
    try { c = await cloud.call('clip', { p_id: id }); } catch (e) { err = e.message; }
    if (!location.hash.endsWith(id)) return;
    v.hidden = !c;
    if (!c) { $('clip-words').replaceChildren(el('p', 'hint', err || 'This clip has been taken down or never existed.')); return; }
    v.poster = cloud.fileUrl(c.thumb);
    v.style.aspectRatio = `${c.w} / ${c.h}`;
    v.src = cloud.fileUrl(c.video);
    v.play().catch(() => {});
    const by = el('div', 'by'), who = link('#/@' + c.username, 'person'), w = el('span');
    w.append(el('strong', '', c.name), el('small', '', '@' + c.username));
    who.append(avatar(c, 40), w);
    by.append(who);
    if (!c.mine) by.append(followButton({ username: c.username, followed: c.following }, () => {}));
    const acts = el('div', 'acts');
    acts.append(button('Share', '', async () => {
      const url = location.href;
      if (navigator.share) { navigator.share({ title: c.caption || 'A HorizonCut clip', url }).catch(() => {}); return; }
      try { await navigator.clipboard.writeText(url); app.toast('Link copied.'); } catch (_) { app.toast(url); }
    }));
    if (c.mine) {
      const del = button('Delete', '', () => {
        if (del.dataset.sure !== 'yes') { del.dataset.sure = 'yes'; del.textContent = 'Delete for good?'; return; }
        busy(del, async () => {
          await cloud.call('delete_clip', { p_id: c.id });
          await Promise.all([cloud.removeFile(c.video), cloud.removeFile(c.thumb)]);
          cameFrom = '#/@' + me.username;
          $('clip-dialog').close();
          route();
          app.toast('Clip deleted.');
        });
      });
      acts.append(del);
    } else acts.append(button('Report', '', () => need(() => report(c.id, null))));
    $('clip-words').replaceChildren(...[c.caption && el('p', 'caption', c.caption), c.hidden && el('p', 'hint', 'Only you can see this while we check some reports about it.'), by, acts].filter(Boolean));
  }
  $('clip-dialog').onclose = () => {
    const v = $('clip-video');
    v.pause();
    v.removeAttribute('src');
    v.load();
    if (location.hash.startsWith('#/clip/')) history.replaceState(null, '', cameFrom);
  };
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#/clip/"]');
    if (a) cameFrom = location.hash || '#/';
  }, true);

  /* ---------- Reporting ---------- */
  let reporting = null;
  function report(clip, username) {
    reporting = { p_clip: clip, p_username: username };
    $('report-error').textContent = '';
    $('report-more').value = '';
    $('report-dialog').showModal();
  }
  $('report-form').onsubmit = (e) => {
    e.preventDefault();
    busy($('report-go'), async () => {
      const more = $('report-more').value.trim();
      await cloud.call('report', { ...reporting, p_reason: $('report-why').value + (more ? ': ' + more : '') });
      $('report-dialog').close();
      app.toast('Thank you. We\'ll take a look.');
    }, $('report-error'));
  };
  async function reports() {
    const head = $('profile-head'), grid = $('profile-grid');
    turn++;
    head.replaceChildren(el('h1', '', 'Reports'));
    try {
      const list = await cloud.call('reports_open');
      grid.replaceChildren(...(list.length ? list.map((r) => {
        const d = el('div', 'reported');
        const judge = (keep) => (e) => busy(e.target, async () => {
          if (!keep && !r.clip && e.target.dataset.sure !== 'yes') { e.target.dataset.sure = 'yes'; e.target.textContent = 'Close it for good?'; return; }
          await cloud.call('judge', { p_clip: r.clip ? r.clip.id : null, p_username: r.username, p_keep: keep });
          d.remove();
        });
        d.append(r.clip ? card(r.clip) : link('#/@' + r.username, '', '@' + r.username), el('p', '', `${count(r.count, 'report', 'reports')}: ${r.reasons.join('; ')}`));
        const acts = el('div', 'acts');
        acts.append(button('Keep', '', judge(true)), button(r.clip ? 'Take down' : 'Close account', '', judge(false)));
        d.append(acts);
        return d;
      }) : [el('p', 'hint', 'Nothing to look at.')]));
    } catch (e) { grid.replaceChildren(el('p', 'hint', e.message)); }
  }

  /* ---------- Editing your profile ---------- */
  let face = null; // a new picture, not uploaded yet
  function editProfile() {
    face = null;
    $('me-name').value = me.name;
    $('me-bio').value = me.bio;
    $('me-face').replaceChildren(avatar(me, 72));
    $('me-error').textContent = '';
    $('me-delete').textContent = 'Delete my account';
    $('me-delete').dataset.sure = '';
    $('me-dialog').showModal();
  }
  $('me-pick').onclick = () => $('me-file').click();
  $('me-file').onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      const url = URL.createObjectURL(f), { img } = await HC.media.loadImage(url);
      URL.revokeObjectURL(url);
      const c = document.createElement('canvas'), s = Math.min(img.width, img.height);
      c.width = c.height = 256;
      c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 256, 256);
      face = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.85));
      const a = avatar({ username: me.username }, 72);
      c.style.width = c.style.height = '100%';
      a.replaceChildren(c);
      $('me-face').replaceChildren(a);
    } catch (_) { $('me-error').textContent = 'That picture could not be opened.'; }
  };
  $('me-form').onsubmit = (e) => {
    e.preventDefault();
    busy($('me-save'), async () => {
      if (!$('me-name').value.trim()) throw new Error('Your name can\'t be empty.');
      const old = me.avatar, now = face ? await cloud.upload(face, 'jpg') : old;
      me = await cloud.call('save_profile', { p_name: $('me-name').value, p_bio: $('me-bio').value, p_avatar: now });
      if (face && old) cloud.removeFile(old);
      $('me-dialog').close();
      paintAccount();
      loadProfile(me.username);
    }, $('me-error'));
  };
  $('me-delete').onclick = (e) => {
    const b = e.target;
    if (b.dataset.sure !== 'yes') { b.dataset.sure = 'yes'; b.textContent = 'Delete my account and everything in it?'; return; }
    busy(b, async () => {
      for (let list; (list = await cloud.call('feed', { p_kind: 'by', p_username: me.username })).length;) {
        for (const c of list) {
          await cloud.call('delete_clip', { p_id: c.id });
          await Promise.all([cloud.removeFile(c.video), cloud.removeFile(c.thumb)]);
        }
      }
      await HC.sync.removeAll();
      if (me.avatar) await cloud.removeFile(me.avatar);
      await cloud.call('delete_account');
      await cloud.logout();
      me = null;
      $('me-dialog').close();
      paintAccount();
      HC.home.greet(false);
      location.hash = '#/';
      app.toast('Your account is gone. Projects in this browser are still here.');
    }, $('me-error'));
  };

  /* ---------- Posting ---------- */
  const MAX = 50 * 1048576;
  let draft = null;
  async function post(blob) {
    if (blob.size > MAX) { app.toast('Clips can be up to 50 MB. Export it at a smaller size or as "Smaller file", then post that.'); return; }
    draft = null;
    $('post-caption').value = '';
    $('post-error').textContent = '';
    $('post-bar').hidden = true;
    $('post-pic').replaceChildren();
    $('post-go').disabled = true;
    $('post-dialog').showModal();
    const url = URL.createObjectURL(blob);
    try {
      const v = document.createElement('video');
      v.muted = true;
      v.playsInline = true;
      v.preload = 'auto';
      v.src = url;
      await HC.media.once(v, 'loadedmetadata');
      await HC.media.seek(v, Math.min(1, v.duration / 3));
      const c = document.createElement('canvas'), k = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight));
      c.width = Math.round(v.videoWidth * k);
      c.height = Math.round(v.videoHeight * k);
      c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
      $('post-pic').replaceChildren(c);
      draft = { blob, w: v.videoWidth, h: v.videoHeight, seconds: v.duration, thumb: await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.8)) };
      v.removeAttribute('src');
      v.load();
      $('post-go').disabled = false;
    } catch (_) { $('post-error').textContent = 'That video could not be read. Post an MP4 made with HorizonCut.'; } finally { URL.revokeObjectURL(url); }
  }
  $('post-form').onsubmit = (e) => {
    e.preventDefault();
    const d = draft;
    if (!d) return;
    busy($('post-go'), async () => {
      const bar = $('post-bar');
      bar.hidden = false;
      bar.value = 0;
      const thumb = await cloud.upload(d.thumb, 'jpg');
      let video;
      try {
        video = await cloud.upload(d.blob, 'mp4', (x) => { bar.value = x; });
        await cloud.call('post_clip', { p_caption: $('post-caption').value, p_video: video, p_thumb: thumb, p_w: d.w, p_h: d.h, p_seconds: d.seconds });
      } catch (err) {
        bar.hidden = true;
        cloud.removeFile(thumb);
        if (video) cloud.removeFile(video);
        throw err;
      }
      $('post-dialog').close();
      if ($('export-dialog').open) $('export-dialog').close();
      app.toast('Posted. It\'s on your profile.');
      if (document.body.classList.contains('at-home')) { if (location.hash === '#/@' + me.username) route(); else location.hash = '#/@' + me.username; }
    }, $('post-error'));
  };
  $('post-file').onchange = (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) post(f);
  };

  /* ---------- Pick a name on the home page ---------- */
  let looking = 0, timer = null;
  function tryName() {
    const n = $('claim-name').value.trim().toLowerCase().replace(/^@/, '');
    $('claim-handle').textContent = '@' + (n || 'yourname');
    $('claim-face').replaceChildren(avatar({ username: n || 'yourname' }, 52));
    const say = (t) => { $('claim-say').textContent = t; };
    const mine = ++looking;
    clearTimeout(timer);
    $('claim-go').textContent = NAME.test(n) ? `Claim @${n}` : 'Join free';
    if (!n) { say(''); return; }
    if (!NAME.test(n)) { say(n.length < 3 ? 'A little longer: at least 3 letters.' : 'Letters, numbers and underscores only, up to 20.'); return; }
    say('Checking…');
    timer = setTimeout(async () => {
      try {
        const free = await cloud.call('name_free', { p_username: n });
        if (mine === looking) say(free ? `@${n} is free.` : `@${n} is taken. Try another.`);
      } catch (_) { if (mine === looking) say(''); }
    }, 350);
  }
  $('claim-name').oninput = tryName;
  $('claim-form').onsubmit = (e) => { e.preventDefault(); ask('join', null, $('claim-name').value.trim().toLowerCase().replace(/^@/, '')); };
  $('join').onclick = () => ask('join');
  for (const b of document.querySelectorAll('.rules-link')) b.onclick = () => $('rules-dialog').showModal();

  HC.social = { on: cloud.on, route, need, post: (blob) => need(() => post(blob)), get me() { return me; } };
  for (const n of document.querySelectorAll('[data-cloud]')) n.hidden = !cloud.on;
  for (const n of document.querySelectorAll('[data-clips]')) n.hidden = !cloud.clips;
  for (const n of document.querySelectorAll('[data-projects]')) n.hidden = !cloud.projects;
  if (cloud.on) tryName();
  paintAccount();
  route();
  HC.socialReady = cloud.on && cloud.signedIn ? signedIn().catch(() => {}) : Promise.resolve();
})(globalThis.HC);
