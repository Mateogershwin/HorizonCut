/* HorizonCut: the crop window. */
(function (HC) {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const MIN = 0.05;
  const SHAPES = [['Free', 0], ['16:9', 16 / 9], ['9:16', 9 / 16], ['1:1', 1], ['4:5', 4 / 5]];
  let box, shape, aspect, done; // box in shares of the picture: {x, y, w, h}

  function show() {
    const s = $('crop-box').style;
    s.left = box.x * 100 + '%';
    s.top = box.y * 100 + '%';
    s.width = box.w * 100 + '%';
    s.height = box.h * 100 + '%';
    for (const b of $('crop-shapes').children) b.setAttribute('aria-pressed', String(+b.value === shape));
  }

  function setShape(r) {
    shape = r;
    if (r) { // largest box of this shape, in the middle
      const k = r / aspect;
      box.w = Math.min(1, k);
      box.h = Math.min(1, 1 / k);
      box.x = (1 - box.w) / 2;
      box.y = (1 - box.h) / 2;
    } else box = { x: 0, y: 0, w: 1, h: 1 };
    show();
  }

  /** @param src the current picture, @param crop {l,t,r,b}, @param onDone called with the new crop */
  function open(src, w, h, crop, onDone) {
    aspect = w / h;
    shape = 0;
    done = onDone;
    box = { x: crop.l, y: crop.t, w: 1 - crop.l - crop.r, h: 1 - crop.t - crop.b };
    const c = $('crop-pic');
    const k = Math.min(1, 1200 / Math.max(w, h));
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    $('crop-area').style.aspectRatio = `${w} / ${h}`;
    $('crop-area').style.width = `min(100%, ${aspect * 52}vh)`;
    show();
    $('crop-dialog').showModal();
  }

  $('crop-shapes').replaceChildren(...SHAPES.map(([name, r]) => {
    const b = HC.el('button', '', name);
    b.value = r;
    b.onclick = () => setShape(r);
    return b;
  }));

  $('crop-box').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const area = $('crop-area').getBoundingClientRect();
    const o = { ...box }, x0 = e.clientX, y0 = e.clientY;
    const corner = e.target.dataset.corner || '';
    HC.app.timeline.track((ev) => {
      const dx = (ev.clientX - x0) / area.width, dy = (ev.clientY - y0) / area.height;
      if (!corner) {
        box.x = Math.min(1 - o.w, Math.max(0, o.x + dx));
        box.y = Math.min(1 - o.h, Math.max(0, o.y + dy));
      } else {
        const left = corner.includes('w'), top = corner.includes('n');
        const maxW = left ? o.x + o.w : 1 - o.x, maxH = top ? o.y + o.h : 1 - o.y;
        let w = Math.min(maxW, Math.max(MIN, o.w + (left ? -dx : dx)));
        let h = Math.min(maxH, Math.max(MIN, o.h + (top ? -dy : dy)));
        if (shape) {
          const k = shape / aspect; // w / h in shares
          h = w / k;
          if (h > maxH) { h = maxH; w = h * k; }
        }
        box = { x: left ? o.x + o.w - w : o.x, y: top ? o.y + o.h - h : o.y, w, h };
      }
      show();
    });
  });
  $('crop-reset').onclick = () => setShape(0);
  $('crop-apply').onclick = () => {
    const z = (v) => (Math.abs(v) < 0.002 ? 0 : v);
    done({ l: z(box.x), t: z(box.y), r: z(1 - box.x - box.w), b: z(1 - box.y - box.h) });
    $('crop-dialog').close();
  };

  HC.crop = { open };
})(globalThis.HC);
