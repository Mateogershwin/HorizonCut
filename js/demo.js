/* HorizonCut: the picture on the home page that new visitors can touch. It uses the editor's real effects. */
(function (HC) {
  'use strict';
  const { el, fx } = HC;
  const $ = (id) => document.getElementById(id);
  const canvas = $('demo'), g = canvas.getContext('2d');
  const W = HC.madeFilters ? 480 : 800, H = Math.round((W * 9) / 16);
  canvas.width = W;
  canvas.height = H;
  const CHOICES = [
    ['midas', 'Touch it and watch the gold spread.'],
    ['neonedge', 'Slide across to see before and after.'],
    ['comic', 'Slide across to see before and after.'],
    ['hearts', 'Slide across to see before and after.'],
    ['aiblur', 'Finds the person and blurs the rest. Slide across.'],
    ['kaleido', 'Slide across to see before and after.'],
  ];
  const s = fx.samplePicture(W / 320);
  let pic = s.pic, mask = s.mask, own = false;
  let id = 'midas', point = null, began = 0, line = 0.5, until = 0, seen = false;

  function draw(now) {
    const t = now / 1000, e = fx.byId[id];
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(pic, 0, 0, W, H);
    if (e.touch) {
      if (point) g.drawImage(fx.process(pic, [pic.width, pic.height], [0, 0, 1, 1], W, H, [[e, 0.3, 0, point]], t - began, null), 0, 0);
      return;
    }
    if (e.person && !mask) return;
    const done = fx.process(pic, [pic.width, pic.height], [0, 0, 1, 1], W, H, [[e, 0.6]], t % 60, mask);
    const x = Math.round(line * W);
    if (x > 0) g.drawImage(done, 0, 0, x, H, 0, 0, x, H);
    g.fillStyle = '#fff';
    g.fillRect(x - 1.5, 0, 3, H);
    g.beginPath();
    g.arc(x, H / 2, H * 0.035, 0, 7);
    g.fill();
  }
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  function loop(now) {
    requestAnimationFrame(loop);
    if (!seen || document.hidden || !document.body.classList.contains('at-home')) return;
    if (still.matches && now > until) return; // only moves when asked to
    if (now - last < 33) return;
    last = now;
    draw(now);
  }
  let last = 0;
  new IntersectionObserver((l) => { seen = l[0].isIntersecting; }).observe(canvas);

  const wake = () => { until = performance.now() + 4000; };
  function at(e) {
    const r = canvas.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  }
  function touch(p) {
    $('demo-dot').hidden = true;
    if (fx.byId[id].touch) { point = p; began = performance.now() / 1000; } else line = p.x;
    $('demo-use').hidden = false;
    wake();
  }
  canvas.addEventListener('pointerdown', (e) => { touch(at(e)); });
  canvas.addEventListener('pointermove', (e) => { if (!fx.byId[id].touch && (e.pointerType === 'mouse' || e.buttons)) { line = at(e).x; wake(); } });
  canvas.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); touch({ x: 0.44, y: 0.7 }); }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); line = Math.min(1, Math.max(0, line + (e.key === 'ArrowLeft' ? -0.05 : 0.05))); wake(); }
  });

  function choose(next) {
    id = next;
    point = null;
    line = 0.62;
    $('demo-hint').textContent = CHOICES.find(([k]) => k === id)[1];
    $('demo-dot').hidden = id !== 'midas';
    $('demo-use').hidden = id === 'midas';
    canvas.style.touchAction = fx.byId[id].touch ? 'manipulation' : 'pan-y';
    for (const b of $('demo-chips').children) b.setAttribute('aria-pressed', String(b.dataset.pick === id));
    if (fx.byId[id].person && own && !mask) {
      const from = pic;
      $('demo-hint').textContent = 'Finding the person…';
      HC.ai.person(pic).then((m) => { if (from === pic) mask = m; wake(); }, () => {}).finally(() => { if (id === next) $('demo-hint').textContent = CHOICES.find(([k]) => k === next)[1]; });
    }
    wake();
    draw(performance.now());
  }
  $('demo-chips').replaceChildren(...CHOICES.map(([k]) => {
    const b = el('button', '', fx.byId[k].name);
    b.dataset.pick = k;
    b.onclick = () => choose(k);
    return b;
  }));
  $('demo-own').onclick = () => $('demo-file').click();
  $('demo-file').onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    const url = URL.createObjectURL(f);
    try {
      const { img } = await HC.media.loadImage(url);
      const c = document.createElement('canvas'), k = Math.max(W / img.width, H / img.height);
      c.width = W;
      c.height = H;
      c.getContext('2d').drawImage(img, (W - img.width * k) / 2, (H - img.height * k) / 2, img.width * k, img.height * k);
      pic = c;
      mask = null;
      own = true;
      choose(id);
    } catch (_) { HC.app.toast('That photo could not be opened. Try a JPG or PNG.'); } finally { URL.revokeObjectURL(url); }
  };
  $('demo-use').onclick = () => HC.home.pick(id);
  choose('midas');
  requestAnimationFrame(loop);
})(globalThis.HC);
