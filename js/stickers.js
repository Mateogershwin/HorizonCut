/* HorizonCut: stickers. Shapes are SVG paths in a 100 x 100 box; emoji use the computer's own font. */
(function (HC) {
  'use strict';
  const SHAPES = {
    Heart: ['M50 88C20 64 8 48 8 31 8 17 19 8 31 8c8 0 15 4 19 11C54 12 61 8 69 8c12 0 23 9 23 23 0 17-12 33-42 57z', '#ff4f6d'],
    Star: ['M50 6l13 28 31 4-23 21 6 31-27-15-27 15 6-31L6 38l31-4z', '#ffc93c'],
    Arrow: ['M8 38h46V16l38 34-38 34V62H8z', '#ff5a36'],
    'Curved arrow': ['M10 86C10 44 34 26 60 26V8l32 28-32 28V46C42 46 26 56 10 86z', '#ff5a36'],
    'Speech bubble': ['M14 10h72c5 0 8 3 8 8v44c0 5-3 8-8 8H46L26 90V70H14c-5 0-8-3-8-8V18c0-5 3-8 8-8z', '#ffffff'],
    Burst: ['M50 2l9 20 17-14-1 22 22-3-13 18 16 5-16 12 13 16-22-1 3 21-18-12-10 18-10-18-18 12 3-21-22 1 13-16L0 50l16-5L3 27l22 3-1-22 17 14z', '#ffde37'],
    Lightning: ['M58 4L16 56h26l-8 40 46-56H52z', '#ffd22e'],
    Tick: ['M12 54l14-14 16 16 34-38 14 13-47 53z', '#3ecf74'],
    Cross: ['M20 8l30 30L80 8l12 12-30 30 30 30-12 12-30-30-30 30L8 80l30-30L8 20z', '#ff4a4a'],
    Crown: ['M8 80L4 26l24 20L50 12l22 34 24-20-4 54z', '#ffc21a'],
    Sparkle: ['M50 4c5 30 16 41 46 46-30 5-41 16-46 46-5-30-16-41-46-46C34 45 45 34 50 4z', '#fff3b0'],
    Ring: ['M50 6a44 44 0 100 88 44 44 0 000-88zm0 12a32 32 0 110 64 32 32 0 010-64z', '#ff3b3b'],
    Flame: ['M52 4c4 18 28 30 28 56 0 20-13 34-30 34S20 80 20 62c0-14 8-22 13-32 4 6 6 10 7 15C48 34 54 20 52 4z', '#ff7a1f'],
    Cloud: ['M28 80C14 80 6 71 6 60s8-19 19-20C28 26 39 18 52 18c15 0 26 10 28 24 9 1 15 9 15 18 0 12-9 20-20 20z', '#e8f4ff'],
    Banner: ['M4 28h92L82 50l14 22H4l14-22z', '#e8476a'],
    Pin: ['M50 4c-19 0-33 14-33 32 0 24 33 60 33 60s33-36 33-60C83 18 69 4 50 4zm0 20a13 13 0 110 26 13 13 0 010-26z', '#f0453a'],
  };
  const EMOJI = {
    '😂': 'laugh funny', '😍': 'love eyes', '😎': 'cool sunglasses', '🤯': 'mind blown', '😭': 'cry sad', '😱': 'scream shock', '🥳': 'party',
    '🤔': 'think', '😴': 'sleep', '😡': 'angry', '👍': 'yes thumbs up', '👎': 'no thumbs down', '👏': 'clap', '🙌': 'hands praise', '👀': 'eyes look',
    '💪': 'strong arm', '🔥': 'fire hot', '💯': 'hundred', '🎉': 'party celebrate', '✨': 'sparkles', '❤️': 'heart love', '💔': 'broken heart', '💀': 'skull dead',
    '🚀': 'rocket', '💸': 'money', '🎵': 'music', '📍': 'place pin', '⏰': 'clock time', '🍕': 'pizza food', '☕': 'coffee', '🏆': 'trophy win', '⚽': 'football',
    '🐶': 'dog', '🐱': 'cat', '🌈': 'rainbow', '☀️': 'sun', '🌍': 'world', '👇': 'point down', '👉': 'point right', '👆': 'point up',
  };
  const paths = {};
  /** Draws a sticker `size` wide around 0,0. */
  function draw(ctx, s, size, k = 1) {
    if (!SHAPES[s.id]) {
      ctx.font = `${size * 0.8}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fff';
      ctx.fillText(s.id, 0, size * 0.05);
      return;
    }
    const p = (paths[s.id] = paths[s.id] || new Path2D(SHAPES[s.id][0]));
    ctx.save();
    ctx.scale(size / 118, size / 118);
    ctx.translate(-50, -50);
    ctx.lineJoin = 'round';
    ctx.lineWidth = 9;
    ctx.strokeStyle = s.id === 'Speech bubble' ? '#1d2830' : '#fff';
    ctx.shadowColor = 'rgba(0,0,0,.35)';
    ctx.shadowBlur = 8 * k;
    ctx.stroke(p);
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = s.color;
    ctx.fill(p, 'evenodd');
    ctx.restore();
  }
  HC.stickers = { SHAPES, EMOJI, draw, SIZE: 320 };
})(globalThis.HC);
