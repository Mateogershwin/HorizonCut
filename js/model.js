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
    '4:3': [1440, 1080],
    '21:9': [2520, 1080],
    '3:1': [3240, 1080],
  };

  let counter = 0;
  const uid = (prefix) => prefix + Date.now().toString(36) + (counter++).toString(36);

  function newProject() {
    return {
      version: 1,
      id: uid('p'),
      name: 'Untitled project',
      ratio: '16:9',
      background: '#000000', // a colour, 'g:<name>' for a gradient, 'm:<media id>' for a picture, or 'blur' for the main clip
      bgBlur: 0.5, // for 'blur' and picture backgrounds
      bgZoom: 1,
      custom: [1920, 1080], // used when ratio is 'custom'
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
      beforeBeats: null, // lengths before beat sync, so it can be taken off: {clips: [{id, start, dur}], music: {id: {dur, fadeOut}}}
    };
  }

  /** Project size. The short side is always 1080, so text and effects look alike in every shape. */
  function size(p) {
    if (p.ratio !== 'custom') return RATIOS[p.ratio] || RATIOS['16:9'];
    const r = Math.min(4, Math.max(0.25, p.custom[0] / p.custom[1] || 1));
    return r >= 1 ? [Math.round(1080 * r), 1080] : [1080, Math.round(1080 / r)];
  }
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
        animIn: 'none', animOut: 'none', animDur: 0.6, animLoop: 'none', animPower: 0.5,
        animStop: 1.6, // seconds until a "then stop" move is still
        trans: null, // {type, dur}: how this clip takes over from the one touching its start
        fx: {}, // effect id -> amount 0..1
        fxPoint: {}, // effect id -> {x, y}: where a spreading effect starts, as shares of the picture
        fxAt: {}, // effect id -> {from, len} in seconds from the clip's start; missing means the whole clip
        crop: { l: 0, t: 0, r: 0, b: 0 }, // share cut from each side
        keys: [], // keyframes: {t, x, y, scale, rotation, opacity}, t in seconds from the clip's start
        keyMove: 'smooth', // or 'steady': how it gets from one keyframe to the next
      });
    }
    if (kind === 'text') {
      c.text = {
        value: 'Your text', size: 90, font: 'sans', bold: true, italic: false,
        color: '#ffffff', align: 'center', outline: 0, outlineColor: '#000000',
        box: false, boxColor: '#000000', shadow: true, words: 'none', accent: '#ffd23f',
      };
      c.caption = false;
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
    let list = p.tracks.filter((t) => t.type === type && !t.captions && (!t.off || t === mainTrack(p)));
    if (type === 'visual') list = list.slice(0, -1).reverse();
    return list.find((t) => isFree(p, t.id, start, dur)) || addTrack(p, type);
  }

  /* ---------- Keyframes ---------- */
  const KEYED = ['x', 'y', 'scale', 'rotation', 'opacity'];
  const NEAR = 0.05; // seconds within which the playhead counts as being on a keyframe
  const hasKeys = (c) => !!(c.keys && c.keys.length);
  const keyAt = (c, local) => (c.keys || []).filter((k) => Math.abs(k.t - local) < NEAR).sort((a, b) => Math.abs(a.t - local) - Math.abs(b.t - local))[0] || null;

  /** Size, place, turn and opacity `local` seconds into the clip. */
  function pose(c, local) {
    const pick = (o) => Object.fromEntries(KEYED.map((k) => [k, o[k]]));
    if (!hasKeys(c)) return pick(c);
    const i = c.keys.findIndex((k) => k.t > local);
    if (i === 0) return pick(c.keys[0]);
    if (i < 0) return pick(c.keys[c.keys.length - 1]);
    const a = c.keys[i - 1], b = c.keys[i];
    let s = (local - a.t) / (b.t - a.t);
    if (c.keyMove !== 'steady') s = s * s * (3 - 2 * s);
    return Object.fromEntries(KEYED.map((k) => [k, a[k] + (b[k] - a[k]) * s]));
  }
  /** The clip as it looks at time `t` on the timeline. */
  const posed = (c, t) => (hasKeys(c) ? { ...c, ...pose(c, t - c.start) } : c);

  function addKey(c, local) {
    const at = keyAt(c, local);
    if (at) return at;
    const k = { t: local, ...pose(c, local) };
    c.keys.push(k);
    c.keys.sort((a, b) => a.t - b.t);
    return k;
  }
  /** Changes how the clip looks. With keyframes, that is the one at `local`, made if need be. */
  function setPose(c, local, changes) {
    Object.assign(hasKeys(c) ? addKey(c, local) : c, changes);
  }
  function removeKey(c, k) {
    const left = pose(c, k.t);
    c.keys = c.keys.filter((o) => o !== k);
    if (!c.keys.length) Object.assign(c, left); // stay as it looked
  }

  /** Turns a video clip into just its sound, or back. How it looked is kept for when the picture returns. */
  function setPicture(p, c, on) {
    const m = getMedia(p, c.mediaId);
    if (!m || m.kind !== 'video' || on === (c.kind === 'video')) return;
    c.kind = on ? 'video' : 'audio';
    if (on) for (const [k, v] of Object.entries(newClip('video'))) if (c[k] === undefined) c[k] = v;
    if (!on) c.dur = Math.max(MIN_DUR, Math.min(c.dur, (m.duration - c.in) / c.speed)); // there is no last frame to hold
  }

  /** The same, moving the clip to a track where it fits at the same time. */
  function showPicture(p, id, on) {
    const c = getClip(p, id), was = c.kind;
    setPicture(p, c, on);
    if (c.kind === was) return;
    const main = mainTrack(p);
    c.track = (on && isFree(p, main.id, c.start, c.dur, id) ? main : trackWithRoom(p, trackType(c.kind), c.start, c.dur)).id;
  }

  function split(p, id, t) {
    const c = getClip(p, id);
    if (!c || t < c.start + MIN_DUR || t > clipEnd(c) - MIN_DUR) return null;
    const right = JSON.parse(JSON.stringify(c));
    right.id = uid('c');
    if (right.trans) right.trans = null;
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
    // Gold that is still spreading carries on across the cut instead of starting again.
    for (const k of ['midas', 'aimidas']) if (right.fx && right.fx[k] !== undefined && !right.fxAt[k]) right.fxAt[k] = { from: 0, len: 1e6 };
    if (right.fxAt) for (const k of Object.keys(right.fxAt)) right.fxAt[k].from -= c.dur;
    for (const k of right.keys || []) k.t -= c.dur; // both halves keep them all, so the movement carries on across the cut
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
    if (c.fxAt) for (const k of Object.keys(c.fxAt)) c.fxAt[k].from -= t - c.start; // effects stay over the same footage
    for (const k of c.keys || []) k.t -= t - c.start;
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

  /** After a clip's end moves: later clips on the track follow, or are only pushed if they are in the way. */
  function settle(p, c, oldEnd, follow) {
    const later = p.clips.filter((o) => o.track === c.track && o.id !== c.id && o.start >= oldEnd - EPS);
    if (!later.length) return;
    const first = Math.min(...later.map((o) => o.start));
    const shift = follow ? clipEnd(c) - oldEnd : Math.max(0, clipEnd(c) - first);
    for (const o of later) o.start = Math.max(0, o.start + shift);
  }

  /** Moves a clip to `start` on its own track, taking every later clip with it.
   *  Dragged back past the middle of an earlier clip, it swaps in before it. */
  function moveWithLater(p, id, start) {
    const c = getClip(p, id);
    const others = onTrack(p, c.track).filter((o) => o !== c);
    const before = others.filter((o) => o.start < c.start), later = others.filter((o) => o.start >= c.start);
    const swap = before.findIndex((o) => start < o.start + o.dur / 2);
    if (swap >= 0) {
      const at = before[swap].start;
      for (const o of before.slice(swap)) o.start += c.dur;
      const end = clipEnd(before[before.length - 1]);
      const push = later.length ? Math.max(0, end - later[0].start) : 0;
      for (const o of later) o.start += push;
      c.start = at;
      return;
    }
    const floor = before.length ? clipEnd(before[before.length - 1]) : 0;
    const shift = Math.max(floor, start) - c.start;
    c.start += shift;
    for (const o of later) o.start += shift;
  }

  /** Drags a clip's right edge to `t`. A video can go past its footage: it holds the last frame. */
  const stretchEnd = (p, id, t, follow) => setLength(p, id, t - getClip(p, id).start, follow);

  /** Drags a clip's left edge to `t`. With no room on the left it still grows, and the rest moves along. */
  function stretchStart(p, id, t, follow) {
    const c = getClip(p, id);
    trimStart(p, id, t);
    let extra = c.start - t;
    if (!follow || extra < EPS) return;
    if (isTimed(c)) {
      extra = Math.min(extra, c.in / c.speed);
      c.in -= extra * c.speed;
    }
    if (extra < EPS) return;
    const oldEnd = clipEnd(c);
    c.dur += extra;
    for (const at of Object.values(c.fxAt || {})) at.from += extra;
    for (const k of c.keys || []) k.t += extra;
    settle(p, c, oldEnd, true);
  }

  /** Keeps the same footage and changes its length. Later clips on the track move to suit. */
  function setSpeed(p, id, speed, follow = true) {
    const c = getClip(p, id);
    const oldEnd = clipEnd(c);
    c.dur = Math.max(MIN_DUR, (c.dur * c.speed) / speed);
    for (const at of Object.values(c.fxAt || {})) {
      at.from *= c.speed / speed;
      at.len *= c.speed / speed;
    }
    for (const k of c.keys || []) k.t *= c.speed / speed;
    c.speed = speed;
    settle(p, c, oldEnd, follow);
  }

  /** Makes a clip longer or shorter and moves later clips to suit.
   *  A video asked to outlast its footage holds its last frame; sound can't. */
  function setLength(p, id, dur, follow = true) {
    const c = getClip(p, id);
    const oldEnd = clipEnd(c);
    if (c.kind === 'audio') dur = Math.min(dur, (getMedia(p, c.mediaId).duration - c.in) / c.speed);
    c.dur = Math.max(MIN_DUR, dur);
    settle(p, c, oldEnd, follow);
  }

  /** When an effect runs, as [from, to] in seconds from the clip's start. */
  function fxSpan(c, id) {
    const at = c.fxAt && c.fxAt[id];
    if (!at) return [0, c.dur];
    const from = Math.min(Math.max(0, at.from), Math.max(0, c.dur - MIN_DUR));
    return [from, Math.max(from + MIN_DUR, Math.min(c.dur, at.from + at.len))];
  }
  /** Sets when an effect runs. Covering everything goes back to "whole clip". */
  function setFxSpan(c, id, from, to) {
    from = Math.min(Math.max(0, from), Math.max(0, c.dur - MIN_DUR));
    to = Math.min(c.dur, Math.max(from + MIN_DUR, to));
    if (from < 0.02 && to > c.dur - 0.02) delete c.fxAt[id];
    else c.fxAt[id] = { from, len: to - from };
  }
  /** Is the effect showing `local` seconds into the clip? One that reaches the end carries on through a transition. */
  function fxOn(c, id, local) {
    if (!c.fxAt || !c.fxAt[id]) return true;
    const at = c.fxAt[id];
    if (at.from >= c.dur || at.from + at.len <= 0) return false; // trimmed away
    return local >= at.from - EPS && (local < at.from + at.len - EPS || at.from + at.len >= c.dur - 0.02);
  }

  const mainTrack = (p) => p.tracks.filter((t) => t.type === 'visual').pop();

  /** Fills in anything a project saved by an older version lacks. */
  function upgrade(p) {
    const fresh = newProject();
    for (const k of Object.keys(fresh)) if (p[k] === undefined) p[k] = fresh[k];
    p.clips = p.clips.map((c) => {
      const base = newClip(c.kind);
      return Object.assign(base, c, c.text && { text: { ...base.text, ...c.text } });
    });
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
    if (copy.trans) copy.trans = null;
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

  /* ---------- Switching to the beat ---------- */
  /** When the beats of a sound clip fall on the timeline. `media.beats` is in seconds into the file. */
  function beatTimes(p, c) {
    const m = c && c.mediaId && getMedia(p, c.mediaId);
    if (!m || !m.beats) return [];
    return m.beats.map((b) => c.start + (b - c.in) / c.speed).filter((t) => t >= c.start - EPS && t < clipEnd(c));
  }

  /** Makes the clips on the main track change on every `every`th beat of `music`, then ends the music with them. */
  function syncToBeats(p, music, every) {
    if (music.synced && Math.abs(music.dur - music.synced.to) < 0.01) music.dur = music.synced.from; // done before: use the whole song again
    const was = p.beforeBeats = p.beforeBeats || { clips: [], music: {} };
    for (const c of onTrack(p, mainTrack(p).id)) if (!was.clips.some((o) => o.id === c.id)) was.clips.push({ id: c.id, start: c.start, dur: c.dur, trans: c.trans && c.trans.dur });
    if (!was.music[music.id]) was.music[music.id] = { dur: music.dur, fadeOut: music.fadeOut };
    const times = beatTimes(p, music), grid = times.filter((_, i) => i % every === 0);
    const list = onTrack(p, mainTrack(p).id), gap = grid.length > 1 ? grid[1] - grid[0] : 1;
    let at = 0;
    list.forEach((c, i) => {
      // A transition into the next clip is kept short and starts early, so its middle is on the beat.
      const into = list[i + 1] && list[i + 1].trans;
      if (into) into.dur = Math.max(0.1, Math.min(0.4, gap * 0.5, was.clips.find((o) => o.id === list[i + 1].id).trans || into.dur));
      const early = into ? into.dur / 2 : 0;
      const room = early + (c.kind === 'video' ? (getMedia(p, c.mediaId).duration - c.in) / c.speed : Infinity);
      const next = grid.find((t) => t > at + 0.25);
      if (next !== undefined) {
        // Not enough footage to reach that beat: change on the last one it does reach.
        const reach = next - at <= room + 0.05 ? next : times.filter((t) => t > at + 0.25 && t - at <= room).pop();
        c.dur = Math.max(MIN_DUR, (reach === undefined ? room : reach - at) - early);
      } else if (c.dur > room) c.dur = room;
      c.start = at;
      at = clipEnd(c);
    });
    if (clipEnd(music) > at + 0.01 && at > music.start + 1) {
      music.synced = { from: music.dur, to: at - music.start };
      music.dur = music.synced.to;
      music.fadeOut = Math.max(music.fadeOut, Math.min(1, music.dur / 4));
    } else delete music.synced;
    Object.assign(was, { every, by: music.id, left: layout(p) });
  }
  const layout = (p) => onTrack(p, mainTrack(p).id).map((c) => c.id + c.start.toFixed(3) + c.dur.toFixed(3)).join();
  /** After a transition is added or removed, lines it up with the beat again. Leaves clips someone has moved since. */
  function resync(p) {
    const was = p.beforeBeats, music = was && getClip(p, was.by);
    if (music && was.left === layout(p)) syncToBeats(p, music, was.every);
  }

  const hasBeats = (p) => !!p.beforeBeats || p.clips.some((c) => c.kind === 'audio' && (c.synced || (getMedia(p, c.mediaId) || {}).beats));
  /** Takes beat sync off: lengths go back to what they were and the beat marks go. `photo` is the length for
   *  photos in a project synced before old lengths were kept. */
  function removeBeats(p, photo) {
    const was = p.beforeBeats, main = onTrack(p, mainTrack(p).id);
    for (const c of main) {
      const o = was && was.clips.find((k) => k.id === c.id);
      if (o) c.dur = o.dur;
      if (c.trans) c.trans.dur = (o && o.trans) || 0.8;
      else if (!was) c.dur = c.kind === 'video' ? (getMedia(p, c.mediaId).duration - c.in) / c.speed : c.kind === 'image' ? photo : c.dur;
    }
    // The same clips in the same order go back to their places. Otherwise they follow on from each other.
    const same = was && was.clips.length === main.length && was.clips.every((o, i) => o.id === main[i].id);
    let at = 0;
    main.forEach((c, i) => { c.start = same ? was.clips[i].start : at; at = clipEnd(c); });
    for (const c of p.clips) {
      if (c.kind !== 'audio') continue;
      const o = was && was.music[c.id];
      if (o) Object.assign(c, o);
      else if (c.synced) { c.dur = c.synced.from; c.fadeOut = 0; }
      delete c.synced;
    }
    for (const m of p.media) { delete m.beats; delete m.bpm; }
    p.beforeBeats = null;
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

  /* ---------- Transitions ---------- */
  const TOUCH = 0.05;
  const before = (p, c) => p.clips.find((o) => o.track === c.track && o !== c && Math.abs(clipEnd(o) - c.start) < TOUCH);
  const after = (p, c) => p.clips.find((o) => o.track === c.track && o !== c && Math.abs(o.start - clipEnd(c)) < TOUCH);
  /** The transition at the start of this clip, if it still touches the clip before it. */
  function transOf(p, c) {
    if (!c.trans) return null;
    const prev = before(p, c);
    return prev ? { prev, type: c.trans.type, dur: Math.min(c.trans.dur, c.dur, prev.dur) } : null;
  }
  /** How long a clip stays on screen after its end, while the next one takes over. */
  function tail(p, c) {
    const next = after(p, c);
    const tr = next && transOf(p, next);
    return tr ? tr.dur : 0;
  }
  /** Clips that touch the one before them: the places a transition can go. */
  const cuts = (p) => p.clips.filter((c) => c.kind !== 'audio' && !c.caption && before(p, c));

  /* ---------- Captions ---------- */
  const captions = (p) => p.clips.filter((c) => c.caption).sort((a, b) => a.start - b.start);
  function captionTrack(p) {
    let t = p.tracks.find((k) => k.captions);
    if (!t) {
      t = { id: uid('t'), type: 'visual', name: 'Captions', off: false, captions: true };
      p.tracks.unshift(t);
    }
    return t;
  }
  /** Replaces all captions with `list` of {start, end, text}, styled by `style(clip)`. */
  function setCaptions(p, list, style) {
    p.clips = p.clips.filter((c) => !c.caption);
    const track = captionTrack(p).id;
    list = list.filter((c) => c.text && c.end > c.start).sort((a, b) => a.start - b.start);
    list.forEach((it, i) => {
      const end = i + 1 < list.length ? Math.min(it.end, list[i + 1].start) : it.end;
      if (end - it.start < MIN_DUR) return;
      const c = newClip('text', { track, start: it.start, dur: end - it.start, caption: true });
      c.text.value = it.text;
      style(c);
      p.clips.push(c);
    });
  }
  /** Reads .srt and .vtt. */
  function parseSrt(s) {
    const time = (v) => v.trim().replace(',', '.').split(':').reduce((a, b) => a * 60 + parseFloat(b), 0);
    return s.replace(/\r/g, '').split(/\n\s*\n/).flatMap((block) => {
      const lines = block.trim().split('\n');
      const i = lines.findIndex((l) => l.includes('-->'));
      if (i < 0) return [];
      const [a, b] = lines[i].split('-->');
      return [{ start: time(a), end: time(b.trim().split(/\s/)[0]), text: lines.slice(i + 1).join('\n').replace(/<[^>]+>/g, '').trim() }];
    });
  }
  function toSrt(p) {
    const stamp = (t) => {
      const ms = Math.round(t * 1000), n = (v, l) => String(Math.floor(v)).padStart(l, '0');
      return `${n(ms / 3600000, 2)}:${n((ms / 60000) % 60, 2)}:${n((ms / 1000) % 60, 2)},${n(ms % 1000, 3)}`;
    };
    return captions(p).map((c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(clipEnd(c))}\n${c.text.value}\n`).join('\n');
  }
  /** Stretches of the timeline with sound in them, as [start, end]. */
  function speech(p, peaksOf, rate) {
    const timed = p.clips.filter((c) => isTimed(c) && c.volume > 0 && peaksOf(c.mediaId));
    const talk = timed.filter((c) => c.kind === 'video');
    const list = [];
    for (const c of (talk.length ? talk : timed).sort((a, b) => a.start - b.start)) {
      const peaks = peaksOf(c.mediaId);
      const from = Math.floor(c.in * rate), to = Math.min(peaks.length, Math.ceil((c.in + c.dur * c.speed) * rate));
      const part = Array.from(peaks.slice(from, to)).sort((a, b) => a - b);
      const loud = (part[Math.floor(part.length * 0.95)] || 0) * 0.18;
      if (loud < 0.002) continue;
      for (let i = from; i < to; i++) {
        if (peaks[i] < loud) continue;
        const a = c.start + (i / rate - c.in) / c.speed, b = a + 1 / rate / c.speed;
        const last = list[list.length - 1];
        if (last && a - last[1] < 0.35) last[1] = Math.max(last[1], b);
        else list.push([a, b]);
      }
    }
    return list.filter(([a, b]) => b - a > 0.12);
  }
  /** Cuts a script into short captions and spreads them over the spoken parts by length. */
  function fitScript(script, spans, maxChars) {
    const lines = [];
    for (const para of script.split(/\n+/)) {
      let line = '';
      for (const word of para.trim().split(/\s+/).filter(Boolean)) {
        if (line && (line + ' ' + word).length > maxChars) { lines.push(line); line = ''; }
        line = line ? line + ' ' + word : word;
        if (/[.!?]$/.test(word)) { lines.push(line); line = ''; }
      }
      if (line) lines.push(line);
    }
    const total = spans.reduce((s, [a, b]) => s + b - a, 0), chars = lines.reduce((s, l) => s + l.length + 3, 0);
    const at = (x, late) => { // seconds of speech -> time on the timeline
      for (const [a, b] of spans) {
        if (x < b - a || (late && x <= b - a + EPS)) return a + x;
        x -= b - a;
      }
      return spans[spans.length - 1][1];
    };
    let done = 0;
    return lines.map((text) => {
      const start = at((done / chars) * total, false);
      done += text.length + 3;
      return { start, end: at((done / chars) * total, true), text };
    });
  }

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
    current() { return JSON.parse(this.stack[this.i]); }
    undo() { return this.canUndo ? JSON.parse(this.stack[--this.i]) : null; }
    redo() { return this.canRedo ? JSON.parse(this.stack[++this.i]) : null; }
  }

  HC.model = {
    MIN_DUR, RATIOS, uid, newProject, newClip, size, trackType, isTimed, clipEnd, getClip, getMedia,
    duration, onTrack, isFree, nearestFree, addTrack, trackWithRoom, split, trimStart, trimEnd,
    setSpeed, setLength, setPicture, showPicture, hasKeys, keyAt, pose, posed, addKey, setPose, removeKey, beatTimes, syncToBeats, resync, hasBeats, removeBeats, moveWithLater, stretchStart, stretchEnd, fxSpan, setFxSpan, fxOn, mainTrack, upgrade, before, after, transOf, tail, cuts,
    captions, captionTrack, setCaptions, parseSrt, toSrt, speech, fitScript, remove, duplicate, snap, fades, gainAt, sourceTime, History,
  };
  if (typeof module !== 'undefined') module.exports = HC.model;
})(globalThis);
