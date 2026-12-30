"""Drives the real app from a file:// address and checks the exported video.

Needs: pip install playwright, Chrome, and ffmpeg/ffprobe on the PATH.
Run:   python3 tests/e2e.py [folder for screenshots]
"""
import json, pathlib, subprocess, sys, tempfile
from playwright.sync_api import sync_playwright

root = pathlib.Path(__file__).resolve().parent.parent
out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp())
out.mkdir(parents=True, exist_ok=True)


def sh(*a):
    return subprocess.run(a, check=True, capture_output=True).stdout


def ff(*a):
    sh("ffmpeg", "-y", "-loglevel", "error", *a)


# Red for 2s, then blue for 2s, with a tone; a silent green clip; music; a photo.
ff("-f", "lavfi", "-i", "color=red:s=640x360:r=30:d=2", "-f", "lavfi", "-i", "color=blue:s=640x360:r=30:d=2",
   "-f", "lavfi", "-i", "sine=440:d=4", "-filter_complex", "[0][1]concat=n=2[v]", "-map", "[v]", "-map", "2:a",
   "-c:v", "libvpx-vp9", "-c:a", "libopus", str(out / "a.webm"))
ff("-f", "lavfi", "-i", "color=lime:s=360x640:r=30:d=3", "-c:v", "libvpx-vp9", str(out / "tall.webm"))
ff("-f", "lavfi", "-i", "sine=880:d=3", str(out / "music.wav"))
ff("-f", "lavfi", "-i", "testsrc2=s=800x600:d=1", "-frames:v", "1", str(out / "photo.png"))


def pixel(video, t, x, y):
    raw = sh("ffmpeg", "-loglevel", "error", "-ss", str(t), "-i", str(video), "-frames:v", "1",
             "-vf", f"crop=2:2:{x}:{y}", "-f", "rawvideo", "-pix_fmt", "rgb24", "-")
    return tuple(raw[:3])


def near(a, b, tol=45):
    assert all(abs(i - j) <= tol for i, j in zip(a, b)), (a, b)


def loudness(video, start, dur):
    raw = sh("ffmpeg", "-loglevel", "error", "-ss", str(start), "-t", str(dur), "-i", str(video), "-ac", "1", "-f", "s16le", "-")
    v = memoryview(raw).cast("h")
    return (sum(i * i for i in v) / max(1, len(v))) ** 0.5


with sync_playwright() as pw:
    ctx = pw.chromium.launch_persistent_context(
        tempfile.mkdtemp(), channel="chrome", headless=True, viewport={"width": 1440, "height": 860},
        accept_downloads=True, args=["--autoplay-policy=no-user-gesture-required"])
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.goto((root / "index.html").as_uri())
    page.evaluate("HC.ready")
    page.screenshot(path=out / "1-empty.png")

    page.set_input_files("#file", [str(out / n) for n in ("a.webm", "tall.webm", "music.wav", "photo.png")])
    page.wait_for_function("document.querySelectorAll('.card').length === 4")
    P = lambda js: page.evaluate("(() => { const p = HC.app.project; const c = p.clips; return " + js + " })()")

    page.click("[aria-label='Add a.webm to the timeline']")
    page.click("[aria-label='Add tall.webm to the timeline']")
    page.click("[aria-label='Add photo.png to the timeline']")
    page.click("[aria-label='Add music.wav to the timeline']")
    assert P("c.map(k => +k.start.toFixed(1))") == [0, 4, 7, 0], P("c")
    page.wait_for_timeout(800)

    # Cut 0-1s off the front: split at 1s, delete the left part and close the gap.
    page.click("#tracks", position={"x": 5, "y": 200}, force=True)
    page.evaluate("HC.app.select(null); HC.app.player.seek(1)")
    page.keyboard.press("s")
    assert P("c.length") == 5
    page.evaluate("HC.app.select(HC.app.project.clips[0].id)")
    page.keyboard.press("Shift+Delete")
    starts = P("c.filter(k => k.track === 'v1').map(k => k.start).sort()")
    assert len(starts) == 3 and all(abs(a - b) < 0.05 for a, b in zip(starts, [0, 3, 6])), starts
    page.keyboard.press("Control+z")
    assert P("c.length") == 5
    page.keyboard.press("Control+y")
    assert P("c.length") == 4

    # Trim the photo with the mouse, then drag it to the overlay track.
    photo = P("c.find(k => k.kind === 'image').id")
    page.click("#fit")
    b = page.locator(f"[data-clip={photo}]").bounding_box()
    page.mouse.move(b["x"] + b["width"] - 3, b["y"] + 24)
    page.mouse.down()
    page.mouse.move(b["x"] + b["width"] / 2, b["y"] + 24, steps=5)
    page.mouse.up()
    dur = P(f"c.find(k => k.id === '{photo}').dur")
    assert 1.7 < dur < 2.3, dur
    b = page.locator(f"[data-clip={photo}]").bounding_box()
    page.mouse.move(b["x"] + 30, b["y"] + 24)
    page.mouse.down()
    page.mouse.move(b["x"] + 32, b["y"] - 30, steps=5)
    page.mouse.up()
    assert P(f"c.find(k => k.id === '{photo}').track") == "v2"
    page.keyboard.press("Control+z")
    assert P(f"c.find(k => k.id === '{photo}').track") == "v1"

    # Title over the first clip, moved up on the picture itself.
    page.evaluate("HC.app.player.seek(0.2)")
    page.click("text=Text >> nth=0")
    page.click(".preset >> text=Name tag")
    page.keyboard.type("Horizon")
    assert P("c.find(k => k.kind === 'text').text.value") == "Horizon"
    v = page.locator("#frame").bounding_box()
    page.mouse.move(v["x"] + v["width"] / 2, v["y"] + v["height"] / 2)
    page.mouse.down()
    page.mouse.move(v["x"] + v["width"] / 2 + 20, v["y"] - 60, steps=5)
    page.mouse.up()
    assert P("c.find(k => k.kind === 'text').y") < 0.3
    page.evaluate("HC.app.player.seek(1.2)")
    page.wait_for_timeout(600)
    page.screenshot(path=out / "2-editing.png")

    # Playback moves and both media elements stay in step with the clock.
    page.evaluate("HC.app.select(null); HC.app.player.seek(0)")
    page.click("#play")
    page.wait_for_timeout(1600)
    s = page.evaluate("""(() => { const pl = HC.app.player; return [pl.t, ...[...pl.els].map(([id, e]) => {
      const c = HC.model.getClip(HC.app.project, id); return e.el.paused ? 0 : e.el.currentTime - HC.model.sourceTime(c, pl.t) })] })()""")
    print("playing at %.2fs, drift %s" % (s[0], [round(x, 3) for x in s[1:]]))
    assert s[0] > 1 and all(abs(x) < 0.25 for x in s[1:]), s
    page.click("#play")

    # Second clip: half speed would be 6s; use 1.5x -> 2s. Music fades out.
    page.evaluate("""(() => { const p = HC.app.project; const M = HC.model;
      M.setSpeed(p, p.clips.find(k => k.kind === 'video' && M.getMedia(p, k.mediaId).name === 'tall.webm').id, 1.5);
      p.clips.find(k => k.kind === 'audio').fadeOut = 1; HC.app.commit(); })()""")
    total = P("HC.model.duration(p)")

    page.click("#export")
    page.select_option("#ex-size", "720")
    page.screenshot(path=out / "3-export.png")
    with page.expect_download(timeout=180000) as d:
        page.click("#ex-start")
    mp4 = out / "result.mp4"
    d.value.save_as(mp4)
    print(page.inner_text("#ex-info"))
    page.click("#ex-done [data-close]")

    # Work survives a reload.
    page.wait_for_timeout(700)
    n = P("c.length")
    page.reload()
    page.evaluate("HC.ready")
    assert P("c.length") == n
    page.wait_for_timeout(800)
    page.set_viewport_size({"width": 390, "height": 800})
    page.wait_for_timeout(300)
    page.screenshot(path=out / "4-phone.png", full_page=True)
    assert page.evaluate("document.documentElement.scrollWidth") <= 390
    assert not errors, errors
    ctx.close()

info = json.loads(sh("ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(mp4)))
vs = next(s for s in info["streams"] if s["codec_type"] == "video")
au = next(s for s in info["streams"] if s["codec_type"] == "audio")
print(vs["codec_name"], vs["width"], vs["height"], vs["avg_frame_rate"], au["codec_name"], info["format"]["duration"], "expected", total)
assert (vs["width"], vs["height"]) == (1280, 720)
assert abs(float(info["format"]["duration"]) - total) < 0.1
near(pixel(mp4, 0.5, 640, 100), (254, 0, 0))   # red: source 1.5s
near(pixel(mp4, 0.93, 640, 100), (254, 0, 0))  # last red frames
near(pixel(mp4, 1.07, 640, 100), (0, 0, 254))  # blue from exactly 1s
near(pixel(mp4, 3.5, 640, 360), (0, 255, 0))   # tall green clip, centred
near(pixel(mp4, 3.5, 40, 360), (0, 0, 0))      # with bars at the sides
assert loudness(mp4, 0.5, 1) > 1000
assert loudness(mp4, 4, 0.8) < 50              # nothing audible under the photo
print("all good")
