# HorizonCut

A free, open source video editor that runs in your browser. No account, no watermark, no uploads: your files stay on your computer.

**Early beta (0.2).** The basics work, but expect rough edges, and keep your original files.

## Try it

1. On GitHub, choose **Code > Download ZIP** and unzip it.
2. Open `index.html` in Chrome or Edge.

There is nothing to install or build. To put it online, turn on GitHub Pages for the `main` branch (Settings > Pages).

## What it does

- Home screen with your projects, sizes for YouTube, X, TikTok and Instagram, and one-click effects
- Import video, music and photos by button or drag and drop
- Timeline with as many video and audio tracks as you like, thumbnails and waveforms
- Move, trim, split, duplicate and delete, with snapping, undo and redo
- Text with six starting styles, plus outline, box and shadow
- Drag and resize clips directly on the picture
- Crop, with ready-made shapes
- Longer or shorter clips with − and +; a video can hold its last frame
- 19 effects: soft, zoom, speed, spin and edge blur, glitch, old film, shake and more
- AI effects for people: blur or remove the background, colour pop, spotlight, neon outline. They run on your computer, with no account and no upload
- Colour, gradient or blurred backgrounds, with a rounded frame round your video
- Speed from 0.25x to 4x, volume, and sound fades
- In and out animations, colour looks, brightness, contrast, warmth and blur
- 16:9, 9:16, 1:1 and 4:5 projects
- MP4 export at 480p, 720p or 1080p, and 24, 30 or 60 fps
- Saves your project in the browser as you work

## Known limits

- Projects are stored in one browser. Use one tab. Clearing browser data deletes them.
- The AI effects look for people, not pets or objects, and take longer to export.
- Changing speed also changes the pitch of the sound.
- Export mixes all sound in memory, so very long projects (an hour or more) may fail.
- Your browser has to be able to play a file to import it. Some HEVC and MKV files won't open.
- Safari and Firefox are untested. Chrome on Linux may export Opus sound, which some players can't open.
- Not there yet: making pictures or video from a written prompt, transitions between clips, auto captions, keyframes, green screen, project files.

## For developers

Plain JavaScript with no build step.

| File | Job |
| --- | --- |
| `js/model.js` | Project data and timeline maths, no DOM |
| `js/media.js` | Importing, thumbnails, waveforms, saving |
| `js/render.js` | Draws one frame, for both preview and export |
| `js/fx.js` | Effects, one entry each |
| `js/ai.js` | Finds the person in a frame |
| `js/player.js` | Preview playback |
| `js/export.js` | MP4 export with WebCodecs |
| `js/home.js`, `js/timeline.js`, `js/inspector.js`, `js/crop.js`, `js/app.js` | Interface |

```
npm test                 # timeline logic
python3 tests/e2e.py     # drives Chrome and checks an exported video (needs playwright and ffmpeg)
PERSON=me.jpg python3 tests/e2e.py   # also runs the AI effects on a photo
```

## Licence

MIT. Includes [mp4-muxer](https://github.com/Vanilagy/mp4-muxer) by Vanilagy, also MIT, and Google's [MediaPipe Selfie Segmentation](https://www.npmjs.com/package/@mediapipe/selfie_segmentation), Apache 2.0. HorizonCut is not connected to CapCut or ByteDance.
