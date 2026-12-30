/* HorizonCut: project model.
 * Pure data and timeline maths. No DOM in here, so it can be tested in Node. */
(function (root) {
  'use strict';
  const HC = (root.HC = root.HC || {});

  const MIN_DUR = 0.1;
  const EPS = 1e-4;

  const RATIOS = {
    '16:9': [1920, 1080],
    '9:16': [1080, 1920],
    '1:1': [1080, 1080],
    '4:5': [1080, 1350],
  };

  let counter = 0;
  const uid = (prefix) => prefix + Date.now().toString(36) + (counter++).toString(36);

  function newProject() {
    return {
      version: 1,
      id: uid('p'),
      name: 'Untitled project',
      ratio: '16:9',
      background: '#000000', // a colour, 'g:<name>' for a gradient, or 'blur' for the blurred main clip
      frame: 0, // gap around main-track clips, as a share of the short side
      corners: 0.04,
      media: [], // {id, name, kind: 'video'|'audio'|'image', duration, w, h}
      tracks: [
        // Top of the list is drawn in front.
        { id: 'v2', type: 'visual', name: 'Overlay', off: false },
        { id: 'v1', type: 'visual', name: 'Main', off: false },
        { id: 'a1', type: 'audio', name: 'Audio', off: false },
      ],
      clips: [],
    };
  }

  const size = (p) => RATIOS[p.ratio] || RATIOS['16:9'];
  const trackType = (kind) => (kind === 'audio' ? 'audio' : 'visual');
  const isTimed = (c) => c.kind === 'video' || c.kind === 'audio';
  const clipEnd = (c) => c.start + c.dur;
  const getClip = (p, id) => p.clips.find((c) => c.id === id);
  const getMedia = (p, id) => p.media.find((m) => m.id === id);
  const duration = (p) => p.clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0);
  const onTrack = (p, trackId) =>
    p.clips.filter((c) => c.track === trackId).sort((a, b) => a.start - b.start);

  function newClip(kind, props) {
    const c = { id: uid('c'), kind, mediaId: null, track: null, start: 0, dur: 4, in: 0, speed: 1 };
    if (kind === 'video' || kind === 'audio') {
      Object.assign(c, { volume: 1, fadeIn: 0, fadeOut: 0 });
    }
    if (kind !== 'audio') {
      Object.assign(c, {
        x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, fit: 'contain',
        brightness: 1, contrast: 1, saturation: 1, warmth: 0, blur: 0,
        animIn: 'none', animOut: 'none', animDur: 0.5,
        fx: {}, // effect id -> amount 0..1
        crop: { l: 0, t: 0, r: 0, b: 0 }, // share cut from each side
      });
    }
    if (kind === 'text') {
      c.text = {
        value: 'Your text', size: 90, font: 'sans', bold: true, italic: false,
        color: '#ffffff', align: 'center', outline: 0, outlineColor: '#000000',
        box: false, boxColor: '#000000', shadow: true,
      };
    }
    return Object.assign(c, props);
  }

  function isFree(p, trackId, start, dur, ignoreId) {
    if (start < -EPS) return false;
    return !p.clips.some(
      (c) => c.track === trackId && c.id !== ignoreId &&
        start < clipEnd(c) - EPS && start + dur > c.start + EPS
    );
  }

  /** Closest start time to `start` where a clip of `dur` fits without overlapping. */
  function nearestFree(p, trackId, start, dur, ignoreId) {
    start = Math.max(0, start);
    if (isFree(p, trackId, start, dur, ignoreId)) return start;
    const options = [0];
    for (const c of p.clips) {
      if (c.track !== trackId || c.id === ignoreId) continue;
      options.push(clipEnd(c), c.start - dur);
    }
    return options
      .filter((s) => isFree(p, trackId, s, dur, ignoreId))
      .map((s) => Math.max(0, s))
      .sort((a, b) => Math.abs(a - start) - Math.abs(b - start))[0];
  }

  function addTrack(p, type) {
    const n = p.tracks.filter((t) => t.type === type).length;
    const track = {
      id: uid('t'), type, off: false,
      name: type === 'audio' ? 'Audio ' + (n + 1) : 'Overlay ' + n,
    };
    if (type === 'audio') p.tracks.push(track);
    else p.tracks.unshift(track);
    return track;
  }

  /** A track in front of the main one with room at this time; adds one if they are all busy. */
  function trackWithRoom(p, type, start, dur) {
    let list = p.tracks.filter((t) => t.type === type);
    if (type === 'visual') list = list.slice(0, -1).reverse();
    return list.find((t) => isFree(p, t.id, start, dur)) || addTrack(p, type);
  }

  function split(p, id, t) {
    const c = getClip(p, id);
    if (!c || t < c.start + MIN_DUR || t > clipEnd(c) - MIN_DUR) return null;
    const right = JSON.parse(JSON.stringify(c));
    right.id = uid('c');
    right.start = t;
    right.dur = clipEnd(c) - t;
    c.dur = t - c.start;
    if (isTimed(c)) {
      right.in = c.in + c.dur * c.speed;
      right.fadeIn = 0;
      c.fadeOut = 0;
    }
    if (c.kind !== 'audio') {
      right.animIn = 'none';
      c.animOut = 'none';
    }
    p.clips.push(right);
    return right;
  }

  function trimStart(p, id, t) {
    const c = getClip(p, id);
    const end = clipEnd(c);
    let min = 0;
    for (const o of p.clips) {
      if (o.track === c.track && o.id !== id && clipEnd(o) <= c.start + EPS) min = Math.max(min, clipEnd(o));
    }
    if (isTimed(c)) min = Math.max(min, c.start - c.in / c.speed);
    t = Math.min(Math.max(t, min), end - MIN_DUR);
    if (isTimed(c)) c.in = Math.max(0, c.in + (t - c.start) * c.speed);
    c.start = t;
    c.dur = end - t;
  }

  function maxEnd(p, c) {
    let max = Infinity;
    for (const o of p.clips) {
      if (o.track === c.track && o.id !== c.id && o.start >= clipEnd(c) - EPS) max = Math.min(max, o.start);
    }
    if (isTimed(c)) {
      const footage = c.start + (getMedia(p, c.mediaId).duration - c.in) / c.speed;
      max = Math.min(max, Math.max(footage, clipEnd(c))); // keep a held last frame
    }
    return max;
  }

  function trimEnd(p, id, t) {
    const c = getClip(p, id);
    c.dur = Math.max(MIN_DUR, Math.min(t, maxEnd(p, c)) - c.start);
  }

  /** Keeps the same footage and changes its length. Later clips on the track move to suit. */
  function setSpeed(p, id, speed) {
    const c = getClip(p, id);
    const oldEnd = clipEnd(c);
    c.dur = Math.max(MIN_DUR, (c.dur * c.speed) / speed);
    c.speed = speed;
    const shift = clipEnd(c) - oldEnd;
    for (const o of p.clips) {
      if (o.track === c.track && o.id !== id && o.start >= oldEnd - EPS) o.start = Math.max(0, o.start + shift);
    }
  }

  /** Makes a clip longer or shorter and moves later clips to suit.
   *  A video asked to outlast its footage holds its last frame; sound can't. */
  function setLength(p, id, dur) {
    const c = getClip(p, id);
    const oldEnd = clipEnd(c);
    if (c.kind === 'audio') dur = Math.min(dur, (getMedia(p, c.mediaId).duration - c.in) / c.speed);
    c.dur = Math.max(MIN_DUR, dur);
    const shift = clipEnd(c) - oldEnd;
    for (const o of p.clips) {
      if (o.track === c.track && o.id !== id && o.start >= oldEnd - EPS) o.start = Math.max(0, o.start + shift);
    }
  }

  const mainTrack = (p) => p.tracks.filter((t) => t.type === 'visual').pop();

  /** Fills in anything a project saved by an older version lacks. */
  function upgrade(p) {
    const fresh = newProject();
    for (const k of Object.keys(fresh)) if (p[k] === undefined) p[k] = fresh[k];
    p.clips = p.clips.map((c) => Object.assign(newClip(c.kind), c));
    return p;
  }

  function remove(p, id, closeGap) {
    const c = getClip(p, id);
    if (!c) return;
    p.clips = p.clips.filter((o) => o.id !== id);
    if (closeGap) {
      for (const o of p.clips) if (o.track === c.track && o.start >= clipEnd(c) - EPS) o.start -= c.dur;
    }
  }

  function duplicate(p, id) {
    const c = getClip(p, id);
    const copy = JSON.parse(JSON.stringify(c));
    copy.id = uid('c');
    copy.start = nearestFree(p, c.track, clipEnd(c), c.dur);
    p.clips.push(copy);
    return copy;
  }

  /** Pulls `t` onto a clip edge, the playhead or zero when it is within `tol` seconds. */
  function snap(p, t, tol, ignoreId, extra) {
    let best = null;
    const points = [0].concat(extra || []);
    for (const c of p.clips) if (c.id !== ignoreId) points.push(c.start, clipEnd(c));
    for (const pt of points) {
      const d = Math.abs(pt - t);
      if (d <= tol && (best === null || d < Math.abs(best - t))) best = pt;
    }
    return best;
  }

  /** Fade lengths, shrunk if together they are longer than the clip. */
  function fades(c) {
    const total = c.fadeIn + c.fadeOut;
    const k = total > c.dur ? c.dur / total : 1;
    return [c.fadeIn * k, c.fadeOut * k];
  }

  function gainAt(c, t) {
    const [fi, fo] = fades(c);
    const a = t - c.start, b = clipEnd(c) - t;
    let g = c.volume;
    if (fi > 0 && a < fi) g *= Math.max(0, a / fi);
    if (fo > 0 && b < fo) g *= Math.max(0, b / fo);
    return g;
  }

  const sourceTime = (c, t) => c.in + (t - c.start) * c.speed;

  class History {
    constructor(p) { this.stack = [JSON.stringify(p)]; this.i = 0; }
    push(p) {
      const s = JSON.stringify(p);
      if (s === this.stack[this.i]) return false;
      this.stack.length = this.i + 1;
      this.stack.push(s);
      if (this.stack.length > 200) this.stack.shift();
      this.i = this.stack.length - 1;
      return true;
    }
    get canUndo() { return this.i > 0; }
    get canRedo() { return this.i < this.stack.length - 1; }
    undo() { return this.canUndo ? JSON.parse(this.stack[--this.i]) : null; }
    redo() { return this.canRedo ? JSON.parse(this.stack[++this.i]) : null; }
  }

  HC.model = {
    MIN_DUR, RATIOS, uid, newProject, newClip, size, trackType, isTimed, clipEnd, getClip, getMedia,
    duration, onTrack, isFree, nearestFree, addTrack, trackWithRoom, split, trimStart, trimEnd,
    setSpeed, setLength, mainTrack, upgrade, remove, duplicate, snap, fades, gainAt, sourceTime, History,
  };
  if (typeof module !== 'undefined') module.exports = HC.model;
})(globalThis);
