# HorizonCut

Open source, local-first video editor for beginners. Always spell it HorizonCut.

## Principles
- Editing happens entirely on the user's computer. No telemetry or watermarks. The only things ever uploaded are a clip or profile someone chooses to post, and projects they choose to save to the cloud.
- Accounts are optional, and off unless `js/config.js` is filled in. With it empty the site must be a complete editor with no dead buttons (`data-cloud` marks what to hide). The values in it are HorizonCut's live project (London), so tests must swap `config.js` before joining or posting.
- Simple first: common controls visible, the rest folded away. Plain words, no editing jargon.
- `index.html` must keep working when opened straight from a folder. So: classic scripts, no build step, no `fetch` of local files.

## Layout
Scripts attach to the global `HC` and load in the order listed in `index.html`.
- `js/model.js`: project data and timeline maths. No DOM, tested in Node.
- `js/render.js`: `draw(ctx, project, time, source, maskOf)` draws one frame. Preview and export share it.
- `js/fx.js`: effects as pure functions of (picture, amount, time). Randomness must come from `rnd(n)`, never `Math.random`. `touch: true` marks one that spreads from `clip.fxPoint[id]` (Midas touch).
- `js/motion.js`: animations, whole-clip moves and transitions, as pure functions returning a "mod". Add one with `A(...)`, `L(...)` or `T(...)`; `tests/library.py` checks that each starts and ends cleanly. A transition may also return an array of mods for one clip (to cut it in pieces), `fx: [[id, amount]]` in a mod, `over: [colour, alpha]`, and `paint(ctx, W, H)`. Keep flashes to one a second or fewer.
- `js/music.js`: tunes and sounds, synthesised. Never add recordings without a clear licence.
- `js/beats.js`: finds beats (`HC.beats.find`), kept as `media.beats` and `media.bpm`; `syncToBeats` in `model.js` moves the cuts. It is signal maths, not a trained model, so don't call it AI.
- `js/panels.js`: the sidebar panels. `Controls` in `inspector.js` holds the shared sliders and menus.
- `js/ai.js`: person mask (MediaPipe, bundled in `vendor/person` as base64).
- `js/player.js` preview, `js/export.js` MP4 export, `js/media.js` import and IndexedDB.
- `js/home.js`, `timeline.js`, `inspector.js`, `crop.js`, `app.js`: interface.

## Preview rule
The picture must never go blank while editing: `player.js` falls back to the last good frame, then a thumbnail, and holds the final frame at the end. Photos are capped at 2560px on import because browsers can fail to draw huge pictures with filters.

Speed: while something moves (`player.moving`), `player.timed` measures each picture and, if slow, draws about 30 a second and then smaller. `player.full` is the full size, used whenever nothing moves. `media.analyse` reads each video once, in turn, only while `media.busy()` is false, and keeps the result in the `horizoncut-extras` database; `await store.get(id).heard` for a waveform. Never copy video frames while playing, and don't set the canvas size anywhere but `player.draw`.

While paused, the selected clip is drawn without its in and out animations or transition (`settled` in `render.draw`), so new text or a photo with a fade in can be seen and edited at its first frame.

## Accounts, clips and followers
- Posted clips and cloud projects are switched off on the live site (`clips` and `projects` in `js/config.js`), because its free storage is small: projects are kept in the browser. Mark what each needs with `data-clips` or `data-projects`. Tests switch both on.
- Supabase, reached with plain `fetch` in `js/cloud.js`. `js/social.js` is the interface; pages are `#/clips`, `#/@name`, `#/clip/<id>`.
- No email, ever: username and password, plus a recovery code shown once.
- Tables are locked. Every read and write is a function in `cloud/setup.sql` that checks `auth.uid()`. A new one needs a `grant execute` line and a test in `tests/cloud_rules.py`.
- Projects in the cloud: `js/sync.js`. Off until someone presses Save to cloud on that project, then changes follow by themselves. The browser's copy is always the working one. A project has the same id on every device, media files never change and are uploaded once in 40 MB parts to the private `projects` bucket, and `cloud_save` refuses a save that isn't based on the newest version: then both versions are kept.
- A database change needs `cloud/setup.sql` and the same change made on the live project.
- Text from people goes in with `textContent`, never `innerHTML`. Never invent users, counts or reviews.

## Look
Sky above, sea below: panels and preview are the sky, the timeline is the sea across the full width, and `#play` is the sun on the line between them. `<html data-theme>` is `day` or `night`; `.timeline` overrides the colour tokens and stays dark in both. Use the tokens at the top of `css/style.css`, never fixed colours. Gabarito for titles, Figtree for everything else, both in `fonts/`.

## Phones
- Safari has no canvas `filter`, so `js/filter.js` adds one. It must load first. `HC.madeFilters` is true where it is in use.
- iPhones only play media elements a tap has touched: `player.js` reuses elements and unlocks spares on the first play. Use `playsInline`, and wait for `loadedmetadata` then seek, never `loadeddata`.
- Under 760px wide, panels are sheets: `app.sheet('tools' | 'clip' | null)` sets `body[data-sheet]`.
- Touch: a tap selects, a swipe scrolls, and only the selected clip can be dragged.
- A new script or stylesheet must be added to `SHELL` in `sw.js`, or it won't work offline.

## Project format
JSON: `media[]`, `tracks[]` (first is in front; the last visual track is Main), `clips[]`.
Times are seconds. Position is a share of the frame, from its centre. Crop is a share cut from each side.
New fields need a default in `newProject` or `newClip`; `upgrade()` then fills them in for old projects.
`clip.fxAt[id] = {from, len}` limits an effect to part of a clip; go through `fxSpan`, `setFxSpan` and `fxOn` in `model.js`.
`x`, `y`, `scale`, `rotation` and `opacity` can have keyframes (`clip.keys`, times from the clip's start). Read them with `pose` or `posed` and change them with `setPose`, never straight from the clip. Keyframes outside the clip after a cut or trim are kept, so the movement stays the same.
A clip's `kind` can differ from its media's: an `audio` clip of a `video` file is that video's sound only. Switch with `showPicture` or `setPicture`.
Dragging on the timeline goes through `moveWithLater`, `stretchStart` and `stretchEnd`; `prefs.follow` ("Move together") decides whether later clips on the track come along. Captions always move alone.
Call `app.live()` while a control is dragged and `app.commit()` once when it is finished (that is one undo step).
Project files (`.horizoncut`) are written by `packProject` and read by `unpackProject` in `media.js`, which gives everything new ids.
Projects belong to one web address: the site is published at more than one, so people move them with these files.
The database name `horizon-cut` stays as it is, or saved projects are lost.

## Tests
- `npm test`: timeline logic
- `python3 tests/social.py [folder]` and `tests/cloud_rules.py`: accounts, on a real PostgreSQL
- `python3 tests/sync.py [folder]`: one person's projects on two devices
- `python3 tests/phone.py [folder]`: phone layout, taps, home-made filters against the real ones, installing, offline
- `python3 tests/library.py [folder]`: every animation and transition, the sidebar, music, captions
- `python3 tests/beat.py [folder]`: beat sync, checked in an exported video
- `python3 tests/keys.py [folder]`: keyframes, checked in an exported video
- `python3 tests/move.py [folder]`: moving a project between web addresses with a file
- `python3 tests/e2e.py [folder]`: drives Chrome, exports, and checks the frames and sound with ffmpeg

## Roadmap (not built)
1. Keyframes for effects, colour and volume
2. Auto captions with a local speech model (its files must be hosted somewhere the app can load them from)
3. Green screen, masks, blend modes, `.cube` colour files
4. Quieter music under speech, loudness levelling, silence removal
5. Command line render of a `project.json`, templates, proxies for 4K
