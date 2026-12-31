const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../js/model.js');

function setup() {
  const p = M.newProject();
  p.media.push({ id: 'm', name: 'a.mp4', kind: 'video', duration: 10, w: 16, h: 9 });
  const add = (start, dur, extra) => {
    const c = M.newClip('video', { mediaId: 'm', track: 'v1', start, dur, ...extra });
    p.clips.push(c);
    return c;
  };
  return { p, add };
}

test('split keeps the footage continuous', () => {
  const { p, add } = setup();
  const a = add(1, 4, { in: 2, speed: 2, fadeIn: 1, fadeOut: 1 });
  const b = M.split(p, a.id, 3);
  assert.equal(a.dur, 2);
  assert.equal(b.start, 3);
  assert.equal(b.in, 6);
  assert.deepEqual([a.fadeIn, a.fadeOut, b.fadeIn, b.fadeOut], [1, 0, 0, 1]);
  assert.equal(M.split(p, a.id, 9), null);
});

test('trimming stops at the source and at neighbours', () => {
  const { p, add } = setup();
  const a = add(0, 3);
  const b = add(5, 3, { in: 1 });
  M.trimEnd(p, a.id, 99);
  assert.equal(M.clipEnd(a), 5);
  M.trimEnd(p, b.id, 99);
  assert.equal(M.clipEnd(b), 14); // 9s of footage left
  M.trimEnd(p, a.id, 2);
  M.trimStart(p, b.id, 0);
  assert.equal(b.start, 4); // only 1s of footage before the in point
  assert.equal(b.in, 0);
  assert.equal(M.clipEnd(b), 14);
});

test('nearestFree never overlaps', () => {
  const { p, add } = setup();
  add(0, 3);
  add(4, 3);
  assert.equal(M.nearestFree(p, 'v1', 2.5, 1), 3);
  assert.equal(M.nearestFree(p, 'v1', 3.5, 2), 7);
  assert.equal(M.nearestFree(p, 'v1', 20, 2), 20);
});

test('speed changes length and moves later clips', () => {
  const { p, add } = setup();
  const a = add(0, 4);
  const b = add(4, 2);
  M.setSpeed(p, a.id, 2);
  assert.equal(a.dur, 2);
  assert.equal(b.start, 2);
  M.setSpeed(p, a.id, 0.5);
  assert.equal(a.dur, 8);
  assert.equal(b.start, 8);
});

test('delete can close the gap', () => {
  const { p, add } = setup();
  const a = add(0, 4);
  const b = add(5, 2);
  M.remove(p, a.id, true);
  assert.equal(b.start, 1);
});

test('fades multiply the volume and shrink to fit', () => {
  const { add } = setup();
  const c = add(0, 2, { volume: 0.5, fadeIn: 2, fadeOut: 2 });
  assert.equal(M.gainAt(c, 1), 0.5);
  assert.equal(M.gainAt(c, 0.5), 0.25);
  assert.equal(M.gainAt(c, 2), 0);
});

test('text goes to a free track in front, adding one if needed', () => {
  const { p } = setup();
  const first = M.trackWithRoom(p, 'visual', 0, 3);
  assert.equal(first.id, 'v2');
  p.clips.push(M.newClip('text', { track: 'v2', start: 0, dur: 3 }));
  const second = M.trackWithRoom(p, 'visual', 1, 3);
  assert.equal(p.tracks[0], second);
});

test('history undoes and redoes', () => {
  const { p, add } = setup();
  const h = new M.History(p);
  add(0, 1);
  assert.equal(h.push(p), true);
  assert.equal(h.push(p), false);
  assert.equal(h.undo().clips.length, 0);
  assert.equal(h.redo().clips.length, 1);
  assert.equal(h.redo(), null);
});

test('longer clips push the rest along; sound stops at its end', () => {
  const { p, add } = setup();
  const a = add(0, 4);
  const b = add(4, 2);
  M.setLength(p, a.id, 12); // 10s of footage, then a held frame
  assert.equal(a.dur, 12);
  assert.equal(b.start, 12);
  M.setLength(p, a.id, 3);
  assert.equal(b.start, 3);
  const s = M.newClip('audio', { mediaId: 'm', track: 'a1', dur: 4, in: 1 });
  p.clips.push(s);
  M.setLength(p, s.id, 60);
  assert.equal(s.dur, 9);
});

test('old projects gain the newer settings', () => {
  const p = M.newProject();
  const c = M.newClip('image', { dur: 2 });
  delete c.fx;
  delete c.crop;
  delete p.frame;
  p.clips.push(c);
  const q = M.upgrade(JSON.parse(JSON.stringify(p)));
  assert.deepEqual(q.clips[0].fx, {});
  assert.equal(q.clips[0].crop.l, 0);
  assert.equal(q.frame, 0);
  assert.equal(q.clips[0].id, c.id);
});

test('transitions need touching clips and keep the old one on screen', () => {
  const { p, add } = setup();
  const a = add(0, 4);
  const b = add(4, 2, { trans: { type: 'dissolve', dur: 3 } });
  assert.equal(M.transOf(p, b).dur, 2);
  assert.equal(M.tail(p, a), 2);
  assert.deepEqual(M.cuts(p), [b]);
  b.start = 5;
  assert.equal(M.transOf(p, b), null);
  assert.equal(M.tail(p, a), 0);
});

test('captions: script timing and SRT round trip', () => {
  const p = M.newProject();
  const spans = [[1, 3], [6, 8]];
  const list = M.fitScript('Hello there everyone. This is the second part of it.', spans, 30);
  assert.equal(list[0].text, 'Hello there everyone.');
  assert.equal(list[0].start, 1);
  assert.ok(Math.abs(list[list.length - 1].end - 8) < 0.01);
  M.setCaptions(p, list, () => {});
  const back = M.parseSrt(M.toSrt(p));
  assert.equal(back.length, M.captions(p).length);
  assert.equal(back[0].text, 'Hello there everyone.');
  assert.ok(Math.abs(back[1].start - M.captions(p)[1].start) < 0.002);
});

test('speech finds the loud parts', () => {
  const { p, add } = setup();
  add(1, 4, { in: 0 });
  const peaks = Float32Array.from({ length: 500 }, (_, i) => (i >= 50 && i < 100 ? 0.5 : 0.001));
  const [span, ...rest] = M.speech(p, () => peaks, 50);
  assert.equal(rest.length, 0);
  assert.ok(Math.abs(span[0] - 2) < 0.03 && Math.abs(span[1] - 3) < 0.03);
});

test('effects can run for part of a clip and stay on the same footage', () => {
  const { p, add } = setup();
  const c = add(2, 6, { fx: { blur: 0.5 } });
  assert.equal(M.fxOn(c, 'blur', 5.9), true);
  M.setFxSpan(c, 'blur', 1, 3);
  assert.deepEqual([0.5, 1, 2.9, 3].map((t) => M.fxOn(c, 'blur', t)), [false, true, true, false]);
  const right = M.split(p, c.id, 4); // 2s in, halfway through the effect
  assert.deepEqual(M.fxSpan(c, 'blur'), [1, 2]);
  assert.deepEqual(M.fxSpan(right, 'blur'), [0, 1]);
  assert.equal(M.fxOn(right, 'blur', 1.5), false);
  M.setSpeed(p, right.id, 0.5);
  assert.deepEqual(M.fxSpan(right, 'blur'), [0, 2]);
  M.setFxSpan(right, 'blur', 0, 99);
  assert.equal(right.fxAt.blur, undefined);
});

test('moving a clip takes the later ones with it, and can swap back', () => {
  const { p, add } = setup();
  const a = add(0, 2), b = add(2, 3), c = add(5, 1);
  const at = () => [a.start, b.start, c.start];
  M.moveWithLater(p, b.id, 4);
  assert.deepEqual(at(), [0, 4, 7]);
  M.moveWithLater(p, b.id, 1); // blocked by a, but not past its middle
  assert.deepEqual(at(), [0, 2, 5]);
  M.moveWithLater(p, b.id, -1);
  assert.deepEqual(at(), [3, 0, 5]);
});

test('dragging an edge makes room, both ways', () => {
  const { p, add } = setup();
  const a = add(0, 2), b = add(2, 3, { in: 1 }), c = add(5, 1);
  M.stretchEnd(p, b.id, 7, true);
  assert.deepEqual([b.dur, c.start], [5, 7]);
  M.stretchEnd(p, b.id, 4, true);
  assert.deepEqual([b.dur, c.start], [2, 4]);
  M.stretchStart(p, b.id, 0.5, true); // only 1s of footage in front
  assert.deepEqual([b.start, b.dur, b.in, c.start], [2, 3, 0, 5]);
  M.stretchEnd(p, a.id, 1, false); // "Move together" off: nothing else moves
  assert.deepEqual([a.dur, b.start, c.start], [1, 2, 5]);
  M.stretchEnd(p, a.id, 2.5, false); // unless it is in the way
  assert.deepEqual([b.start, c.start], [2.5, 5.5]);
});

test('gold keeps spreading across a cut', () => {
  const { p, add } = setup();
  const c = add(0, 6, { fx: { midas: 0.3 } });
  const right = M.split(p, c.id, 2);
  assert.equal(right.fxAt.midas.from, -2);
  assert.equal(M.fxOn(right, 'midas', 3.9), true);
  assert.deepEqual(M.fxSpan(right, 'midas'), [0, 4]);
});

test('a video can be just its sound, and gets its look back', () => {
  const { p, add } = setup();
  const a = add(0, 12, { scale: 0.5, fx: { blur: 0.4 } }), b = add(12, 2);
  M.showPicture(p, a.id, false);
  assert.deepEqual([a.kind, a.track, a.start, a.dur, b.start], ['audio', 'a1', 0, 10, 12]); // no frozen frame to hold
  M.showPicture(p, a.id, true);
  assert.deepEqual([a.kind, a.track, a.scale, a.fx.blur], ['video', 'v1', 0.5, 0.4]);
  const song = M.newClip('audio', { mediaId: 'm', track: 'a1', start: 0, dur: 4 });
  p.clips.push(song);
  M.showPicture(p, song.id, true); // Main is busy, so it goes in front
  assert.deepEqual([song.kind, song.track, song.scale], ['video', 'v2', 1]);
});

test('clips change on the beat, and the music ends with them', () => {
  const { p, add } = setup();
  p.media.push({ id: 'song', name: 's', kind: 'audio', duration: 60, beats: Array.from({ length: 120 }, (_, i) => 0.1 + i / 2) });
  p.media.push({ id: 'pic', name: 'p', kind: 'image', duration: 0, w: 1, h: 1 });
  const pics = [0, 1, 2].map((i) => { const c = M.newClip('image', { mediaId: 'pic', track: 'v1', start: i * 4 }); p.clips.push(c); return c; });
  const short = add(12, 1, { in: 9.2 }); // 0.8s of footage left
  const music = M.newClip('audio', { mediaId: 'song', track: 'a1', start: 0, dur: 60 });
  p.clips.push(music);
  const near = (list) => list.map((v) => +v.toFixed(3));
  M.syncToBeats(p, music, 2);
  assert.deepEqual(near(pics.map((c) => c.start)), [0, 1.1, 2.1]);
  assert.deepEqual(near([short.start, short.dur, music.dur]), [3.1, 0.5, 3.6]); // the last beat it can reach
  M.syncToBeats(p, music, 4); // slower: the rest of the song is used again
  assert.deepEqual(near(pics.map((c) => c.start)), [0, 2.1, 4.1]);
  // The middle of a transition is on the beat, not its start.
  pics[1].trans = { type: 'fade', dur: 0.8 };
  M.resync(p);
  assert.deepEqual(near([pics[1].start, pics[1].trans.dur, pics[2].start]), [1.9, 0.4, 4.1]);
  pics[1].trans = null;
  M.resync(p);
  assert.deepEqual(near([pics[1].start, pics[2].start]), [2.1, 4.1]);
  pics[1].trans = { type: 'fade', dur: 0.8 };
  // Taking it off puts everything back, however many speeds were tried.
  const marks = p.media.find((m) => m.id === 'song').beats;
  M.removeBeats(p, 4);
  assert.deepEqual([...pics, short].map((c) => [c.start, c.dur]), [[0, 4], [4, 4], [8, 4], [12, 1]]);
  assert.equal(pics[1].trans.dur, 0.8);
  assert.deepEqual([music.dur, music.fadeOut, M.hasBeats(p), p.beforeBeats], [60, 0, false, null]);
  // With a clip deleted in between, the rest close up. In older projects the lengths weren't kept.
  p.media.find((m) => m.id === 'song').beats = marks;
  M.syncToBeats(p, music, 2);
  M.remove(p, pics[1].id, true);
  M.removeBeats(p, 4);
  assert.deepEqual([pics[0], pics[2], short].map((c) => [c.start, c.dur]), [[0, 4], [4, 4], [8, 1]]);
  p.media.find((m) => m.id === 'song').beats = marks;
  M.syncToBeats(p, music, 2);
  p.beforeBeats = null;
  M.removeBeats(p, 4);
  assert.deepEqual([pics[0].dur, pics[2].start, music.dur], [4, 4, 60]);
});

test('the beat finder hears a steady drum, and nothing in noise', async () => {
  const { find, RATE } = require('../js/beats.js');
  let s = 7;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647 - 0.5;
  const x = Float32Array.from({ length: RATE * 20 }, () => rnd() * 0.02);
  for (let t = 0.25; t < 19; t += 0.6) for (let i = 0; i < RATE * 0.15; i++) x[Math.floor(t * RATE) + i] += Math.sin(i * 0.035) * Math.exp(-i / 400);
  const { bpm, beats } = await find(x);
  assert.equal(bpm, 100);
  assert.ok(beats.length > 28 && beats.filter((b) => Math.abs((b - 0.25) / 0.6 - Math.round((b - 0.25) / 0.6)) < 0.06).length / beats.length > 0.95, beats.join());
  assert.equal((await find(Float32Array.from({ length: RATE * 20 }, rnd))).beats.length, 0);
});

test('keyframes move between their moments, through cuts, trims and speed', () => {
  const { p, add } = setup();
  const c = add(1, 8, { keyMove: 'steady' });
  M.setPose(c, 3, { x: 0.1 }); // none yet: it just moves
  assert.deepEqual([c.keys.length, c.x], [0, 0.1]);
  M.addKey(c, 2);
  M.setPose(c, 6, { x: 0.5, scale: 3 });
  assert.equal(c.keys.length, 2);
  const x = (clip, t) => +M.posed(clip, t).x.toFixed(3);
  assert.deepEqual([x(c, 1), x(c, 3), x(c, 5), x(c, 7), x(c, 8)], [0.1, 0.1, 0.3, 0.5, 0.5]);
  assert.equal(M.pose(c, 4).scale, 2);
  M.setPose(c, 6.03, { x: 0.6 }); // close enough to be the same one
  assert.deepEqual([c.keys.length, c.keys[1].x], [2, 0.6]);
  M.setPose(c, 6, { x: 0.5 });
  const right = M.split(p, c.id, 5);
  assert.deepEqual([x(c, 4), x(c, 4.999), x(right, 5), x(right, 6)], [0.2, 0.3, 0.3, 0.4]);
  M.stretchStart(p, right.id, 6, false);
  assert.equal(x(right, 6), 0.4);
  M.setSpeed(p, right.id, 2, false);
  assert.equal(x(right, 6.25), 0.45);
  M.removeKey(c, c.keys[0]);
  M.removeKey(c, c.keys[0]);
  assert.deepEqual([c.keys.length, c.x, c.scale], [0, 0.5, 3]);
});
