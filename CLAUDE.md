# HorizonCut

Open source, local-first video editor for beginners. Always spell it HorizonCut.

## Principles
- Everything runs on the user's computer. No uploads, telemetry, accounts or watermarks.
- Simple first: common controls visible, the rest folded away. Plain words, no editing jargon.
- `index.html` must keep working when opened straight from a folder. So: classic scripts, no build step, no `fetch` of local files.

## Layout
Scripts attach to the global `HC` and load in the order listed in `index.html`.
- `js/model.js`: project data and timeline maths. No DOM, tested in Node.
- `js/render.js`: `draw(ctx, project, time, source, maskOf)` draws one frame. Preview and export share it.
- `js/fx.js`: effects as pure functions of (picture, amount, time). Randomness must come from `rnd(n)`, never `Math.random`.
- `js/ai.js`: person mask (MediaPipe, bundled in `vendor/person` as base64).
- `js/player.js` preview, `js/export.js` MP4 export, `js/media.js` import and IndexedDB.
- `js/home.js`, `timeline.js`, `inspector.js`, `crop.js`, `app.js`: interface.

## Project format
JSON: `media[]`, `tracks[]` (first is in front; the last visual track is Main), `clips[]`.
Times are seconds. Position is a share of the frame, from its centre. Crop is a share cut from each side.
New fields need a default in `newProject` or `newClip`; `upgrade()` then fills them in for old projects.
Call `app.live()` while a control is dragged and `app.commit()` once when it is finished (that is one undo step).
The database name `horizon-cut` stays as it is, or saved projects are lost.

## Tests
- `npm test`: timeline logic
- `python3 tests/e2e.py [folder]`: drives Chrome, exports, and checks the frames and sound with ffmpeg

## Roadmap (not built)
1. Transitions between clips, keyframes, project files (`project.json` with relative paths)
2. Auto captions with a local Whisper model, word-by-word caption styles
3. Green screen, masks, blend modes, `.cube` colour files
4. Quieter music under speech, loudness levelling, silence removal
5. Command line render of a `project.json`, templates, proxies for 4K
