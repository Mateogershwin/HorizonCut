"""Keyframes with real clicks and drags, then checked in an exported video.

Run: python3 tests/keys.py [folder for screenshots]
"""
import pathlib, subprocess, sys, tempfile
from playwright.sync_api import sync_playwright

root = pathlib.Path(__file__).resolve().parent.parent
out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp())
out.mkdir(parents=True, exist_ok=True)
subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=red:s=360x360:d=1", "-frames:v", "1", str(out / "red.png")], check=True)

with sync_playwright() as pw:
    c = pw.chromium.launch_persistent_context(tempfile.mkdtemp(), channel="chrome", headless=True, viewport={"width": 1440, "height": 860}, accept_downloads=True)
    c.route("**/js/config.js", lambda r: r.fulfill(content_type="text/javascript", body="globalThis.HC=globalThis.HC||{};HC.config={url:'',key:''};"))
    p = c.new_page()
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.goto((root / "index.html").as_uri())
    p.evaluate("HC.ready")
    p.click("[data-ratio='16:9']")
    p.set_input_files("#file", str(out / "red.png"))
    p.click("[aria-label='Add red.png to the timeline']")
    p.evaluate("(() => { const a = HC.app, k = a.project.clips[0]; k.scale = .4; k.x = -.3; a.commit(); a.player.seek(0.5); })()")
    keys = lambda: p.evaluate("HC.app.project.clips[0].keys.map((k) => [+k.t.toFixed(2), +k.x.toFixed(2), +k.scale.toFixed(2)])")
    p.click("text=Add keyframe")
    assert keys() == [[0.5, -0.3, 0.4]], keys()
    # Somewhere else on the timeline, drag the picture itself: the second keyframe makes itself.
    p.evaluate("HC.app.player.seek(2.5)")
    p.wait_for_timeout(200)
    v = p.locator("#view").bounding_box()
    y = v["y"] + v["height"] / 2
    p.mouse.move(v["x"] + v["width"] * 0.2, y)
    p.mouse.down()
    p.mouse.move(v["x"] + v["width"] * 0.8, y, steps=8)
    p.mouse.up()
    assert [k[0] for k in keys()] == [0.5, 2.5] and abs(keys()[1][1] - 0.3) < 0.02, keys()
    assert p.locator(".clip .key").count() == 2
    p.evaluate("HC.app.player.seek(1.5)")
    p.wait_for_timeout(200)
    f = p.locator("#frame").bounding_box()  # the selection box follows the movement
    assert abs(f["x"] + f["width"] / 2 - v["x"] - v["width"] / 2) < 6, (f, v)
    assert p.locator(".key-add").inner_text() == "Add keyframe"
    p.screenshot(path=out / "k1-keyframes.png")
    # The arrows go from one to the next, and the sliders show and change the one you're on.
    p.click("[aria-label='Go to the next keyframe']")
    assert abs(p.evaluate("HC.app.player.t") - 2.5) < 0.01 and p.locator(".key-add").inner_text() == "Remove this keyframe"
    s = p.locator(".field", has_text="Opacity").locator("input").first
    s.evaluate("(i) => { i.value = 0.5; i.dispatchEvent(new Event('input')); i.dispatchEvent(new Event('change')); }")
    assert p.evaluate("HC.app.project.clips[0].keys.map((k) => k.opacity)") == [1, 0.5]
    p.keyboard.press("Control+z")
    # Drag a diamond to change when.
    d = p.locator(".clip .key").nth(1).bounding_box()
    zoom = p.evaluate("HC.app.timeline.zoom")
    p.mouse.move(d["x"] + d["width"] / 2, d["y"] + d["height"] / 2)
    p.mouse.down()
    p.mouse.move(d["x"] + d["width"] / 2 + zoom, d["y"] + d["height"] / 2, steps=6)
    p.mouse.up()
    assert abs(keys()[1][0] - 3.5) < 0.03, keys()
    p.keyboard.press("Control+z")
    assert keys()[1][0] == 2.5, keys()
    p.evaluate("(() => { const k = HC.app.project.clips[0]; k.keyMove = 'steady'; HC.app.commit(); })()")
    p.click("#export")
    p.select_option("#ex-size", "480")
    with p.expect_download(timeout=120000) as got: p.click("#ex-start")
    got.value.save_as(out / "keys.mp4")
    p.keyboard.press("Escape")
    # Full screen: only the video and its controls, then back to where things were.
    sel = p.evaluate("HC.app.select(HC.app.project.clips[0].id); HC.app.player.seek(0); HC.app.selected")
    small = p.locator("#view").bounding_box()
    p.click("#watch")
    p.wait_for_function("document.fullscreenElement && HC.app.player.playing")
    p.wait_for_timeout(400)
    big = p.locator("#view").bounding_box()
    size = p.evaluate("[innerWidth, innerHeight]")
    assert big["width"] > small["width"] * 1.3 and (abs(big["width"] - size[0]) < 2 or abs(big["height"] - size[1]) < 2), (big, size)
    p.screenshot(path=out / "k2-full-screen.png")
    p.wait_for_function("document.getElementById('stage').classList.contains('still')", timeout=6000)
    p.mouse.move(600, 300); p.mouse.move(640, 320)
    assert not p.evaluate("document.getElementById('stage').classList.contains('still')")
    p.evaluate("HC.app.player.pause()")
    p.mouse.click(640, 320)  # the picture plays and pauses, and moves nothing
    p.wait_for_function("HC.app.player.playing")
    p.keyboard.press("Delete"); p.keyboard.press("s")
    assert p.evaluate("HC.app.project.clips.length") == 1
    p.evaluate("HC.app.player.pause()")
    p.locator("#watch-at").evaluate("(i) => { i.value = 1; i.dispatchEvent(new Event('input')); i.dispatchEvent(new Event('change')); }")
    assert abs(p.evaluate("HC.app.player.t") - 1) < 0.02
    p.click("#watch-close")
    p.wait_for_function("!document.fullscreenElement && !document.body.classList.contains('watching')")
    p.wait_for_timeout(300)
    assert abs(p.locator("#view").bounding_box()["width"] - small["width"]) < 2 and p.evaluate("HC.app.selected") == sel
    # Where a page can't go full screen, as on iPhones, it fills the window instead.
    p.evaluate("Element.prototype.requestFullscreen = Element.prototype.webkitRequestFullscreen = undefined")
    p.keyboard.press("f")
    p.wait_for_timeout(300)
    at = p.locator("#stage").bounding_box()
    assert [at["x"], at["y"], at["width"], at["height"]] == [0, 0, 1440, 860], at
    assert p.evaluate("[[5, 5], [700, 850], [1400, 20], [20, 700]].every(([x, y]) => document.elementFromPoint(x, y).closest('#stage'))")
    p.set_viewport_size({"width": 390, "height": 780})
    p.wait_for_timeout(300)
    p.screenshot(path=out / "k3-full-screen-phone.png")
    p.keyboard.press("Escape")
    p.wait_for_timeout(200)
    assert not p.evaluate("document.body.classList.contains('watching')")
    p.screenshot(path=out / "k4-phone.png")
    p.set_viewport_size({"width": 1440, "height": 860})

    # K removes the one at the playhead, and the button removes them all.
    p.evaluate("HC.app.select(HC.app.project.clips[0].id); HC.app.player.seek(0.5)")
    p.keyboard.press("k")
    assert len(keys()) == 1, keys()
    p.click("text=Remove all keyframes")
    assert keys() == [] and abs(p.evaluate("HC.app.project.clips[0].x") - 0.3) < 0.02
    assert not errors, errors
    c.close()


def middle(t):
    """How far across the red square is, from 0 to 1."""
    raw = subprocess.run(["ffmpeg", "-loglevel", "error", "-ss", str(t), "-i", str(out / "keys.mp4"), "-frames:v", "1", "-vf", "crop=iw:2:0:ih/2,scale=200:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], check=True, capture_output=True).stdout
    red = [i for i in range(200) if raw[i * 3] > 120]
    return sum(red) / len(red) / 200


at = [round(middle(t), 2) for t in (0.2, 1, 1.5, 2, 3)]
print("across", at)
assert all(abs(a - b) < 0.03 for a, b in zip(at, (0.2, 0.35, 0.5, 0.65, 0.8))), at
print("all good")
