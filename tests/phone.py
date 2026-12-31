"""Uses the app the way a phone does: small screen, taps, no canvas filters (as in Safari), installed and offline.

Run: python3 tests/phone.py [folder for screenshots]
"""
import functools, http.server, pathlib, subprocess, sys, tempfile, threading
from playwright.sync_api import sync_playwright

root = pathlib.Path(__file__).resolve().parent.parent
out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp())
out.mkdir(parents=True, exist_ok=True)
ff = lambda *a: subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *a], check=True)
ff("-f", "lavfi", "-i", "testsrc2=s=360x640:r=30:d=4", "-f", "lavfi", "-i", "sine=440:d=4", "-c:v", "libvpx-vp9", "-c:a", "libopus", str(out / "clip.webm"))
ff("-f", "lavfi", "-i", "gradients=s=900x600:d=1:c0=red:c1=blue", "-frames:v", "1", str(out / "pic.png"))


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass

    def handle(self):
        try:
            super().handle()
        except ConnectionResetError:  # the browser closed first
            pass


server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f"http://localhost:{server.server_port}/index.html"

# The home-made filters must match the browser's own.
COMPARE = """() => { const s = document.createElement('canvas'); s.width = 300; s.height = 200; const g = s.getContext('2d');
  const l = g.createLinearGradient(0, 0, 300, 200); ['#e33', '#fd6', '#2a7', '#23c'].forEach((c, i) => l.addColorStop(i / 3, c)); g.fillStyle = l; g.fillRect(0, 0, 300, 200);
  g.fillStyle = '#fff'; g.fillRect(90, 50, 60, 70); g.fillStyle = '#111'; g.fillRect(180, 90, 50, 60);
  return ['brightness(.6)', 'brightness(1.4) contrast(1.3)', 'grayscale(1)', 'sepia(.7)', 'saturate(1.8)', 'hue-rotate(120deg)', 'invert(1)', 'blur(3px)', 'blur(14px)', 'sepia(.4) blur(6px)', 'sepia(.4) blur(1px)', 'blur(6px) brightness(.8)', 'blur(1px) invert(1)'].map((f) => {
    const c = document.createElement('canvas'); c.width = 300; c.height = 200; const x = c.getContext('2d'); x.filter = f; x.drawImage(s, 0, 0); x.filter = 'none';
    const d = x.getImageData(0, 0, 300, 200).data, r = []; for (let y = 40; y < 160; y += 12) for (let i = 40; i < 260; i += 12) r.push(...d.slice((y * 300 + i) * 4, (y * 300 + i) * 4 + 3)); return [f, r]; }); }"""

with sync_playwright() as pw:
    def phone(**kw):
        c = pw.chromium.launch_persistent_context(tempfile.mkdtemp(), channel="chrome", headless=True, viewport={"width": 390, "height": 780},
            device_scale_factor=2, is_mobile=True, has_touch=True, accept_downloads=True, args=["--autoplay-policy=user-gesture-required"], **kw)
        p = c.new_page()
        p.errors = []
        p.on("pageerror", lambda e: p.errors.append(str(e)))
        p.on("console", lambda m: p.errors.append(m.text) if m.type == "error" and "gl_context" not in m.text else None)
        return c, p

    c, p = phone()
    p.goto(url)
    native = p.evaluate(COMPARE)
    c.close()

    c, p = phone()
    p.add_init_script("delete CanvasRenderingContext2D.prototype.filter")
    # Chrome only offers this when the app can really be installed. Held back here, to see the written steps too.
    p.add_init_script("addEventListener('beforeinstallprompt', (e) => { window.offered = true; e.preventDefault(); e.stopImmediatePropagation(); })")
    p.goto(url)
    p.evaluate("HC.ready")
    assert p.evaluate("HC.madeFilters") is True
    for (f, a), (_, b) in zip(native, p.evaluate(COMPARE)):
        off = sum(abs(x - y) for x, y in zip(a, b)) / len(a)
        assert off < 5, (f, off)
    p.wait_for_timeout(400)
    p.screenshot(path=out / "p1-home.png")
    assert p.locator("#install").is_visible()
    p.wait_for_function("window.offered", timeout=15000)
    p.tap("#install")
    assert p.locator("#install-dialog").is_visible()
    p.tap("#install-dialog [data-close]")

    p.tap("[data-ratio='9:16']")
    p.wait_for_timeout(300)
    p.screenshot(path=out / "p2-empty.png")
    # The animation list is there before any clip is.
    p.tap("[data-tab=animation]")
    p.wait_for_timeout(300)
    assert p.locator("#panel-animation .fx-tile:visible").count() > 100
    p.locator("#panel-animation [data-item=pop]").first.tap()
    assert "Add a clip first" in p.inner_text("#toasts")
    p.tap("#sheet-done")

    p.tap("[data-tab=media]")
    p.set_input_files("#file", [str(out / "clip.webm"), str(out / "pic.png")])
    p.wait_for_function("document.querySelectorAll('.card').length === 2")
    p.tap("[aria-label='Add clip.webm to the timeline']")
    assert p.locator("#library").is_hidden()  # out of the way once it has done its job
    p.tap("[data-tab=media]")
    p.tap("[aria-label='Add pic.png to the timeline']")
    p.wait_for_timeout(900)
    assert p.evaluate("document.documentElement.scrollWidth <= 390 && document.documentElement.scrollHeight <= 781")
    for sel in ("#export", "#play", "#edit-clip", "#split", "[data-tab=media]"):
        b = p.locator(sel).bounding_box()
        assert b["x"] >= 0 and b["x"] + b["width"] <= 391 and b["y"] + b["height"] <= 781, (sel, b)

    # A tap chooses a clip and goes there; a swipe over the clips scrolls instead of moving them.
    ids = p.evaluate("HC.model.onTrack(HC.app.project, 'v1').map(c => c.id)")
    p.evaluate("HC.app.timeline.setZoom(50); HC.app.select(null); HC.app.player.seek(0)")
    b = p.locator(f"[data-clip={ids[0]}]").bounding_box()
    p.touchscreen.tap(b["x"] + 60, b["y"] + 25)
    assert p.evaluate("HC.app.selected") == ids[0] and p.evaluate("HC.app.player.t") > 0.1
    p.evaluate("HC.app.select(null)")
    cdp = c.new_cdp_session(p)
    y = b["y"] + 25
    def swipe(x0, x1):
        cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x0, "y": y}]})
        for i in range(1, 9):
            cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x0 + (x1 - x0) * i / 8, "y": y}]})
            p.wait_for_timeout(16)
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        p.wait_for_timeout(250)
    p.evaluate("HC.app.timeline.setZoom(90); HC.app.timeline.dom.scroll.scrollLeft = 0")
    swipe(330, 130)
    assert p.evaluate("HC.app.timeline.dom.scroll.scrollLeft") > 80
    assert p.evaluate("HC.app.project.clips.map(c => c.start)")[0] == 0
    p.evaluate("HC.app.timeline.dom.scroll.scrollLeft = 0")
    # Once chosen, its end can be dragged.
    p.evaluate(f"HC.app.timeline.setZoom(50); HC.app.timeline.dom.scroll.scrollLeft = 0; HC.app.select('{ids[0]}')")
    b = p.locator(f"[data-clip={ids[0]}]").bounding_box()
    swipe(b["x"] + b["width"] - 8, b["x"] + b["width"] - 58)
    d = p.evaluate("HC.app.project.clips[0].dur")
    assert 2.7 < d < 3.3, d

    # Adjust works without the browser's filters.
    p.evaluate("""() => { window.mean = () => { HC.app.player.draw(); const c = document.getElementById('canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      const m = [0, 0, 0]; let colour = 0; for (let i = 0; i < d.length; i += 40) { for (const k of [0, 1, 2]) m[k] += d[i + k]; colour += Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]); }
      return { light: (m[0] + m[1] + m[2]) / (d.length / 40) / 3, colour: colour / (d.length / 40) }; }; HC.app.player.seek(1); }""")
    p.wait_for_timeout(500)
    a = p.evaluate("mean()")
    p.tap("[data-tab=adjust]")
    p.tap("#panel-adjust >> text=Mono")
    p.wait_for_timeout(300)
    m = p.evaluate("mean()")
    assert a["colour"] > 40 and m["colour"] < 4, (a, m)
    p.screenshot(path=out / "p3-adjust.png")
    p.tap("#panel-adjust >> text=Mono")

    # Animations and transitions play.
    p.tap("[data-tab=animation]")
    p.locator("#panel-animation [data-mode=animLoop]").tap()
    p.locator("#panel-animation [data-item=earthquake]:visible").first.tap()
    p.wait_for_timeout(300)
    seen = set()
    for _ in range(6):
        seen.add(p.evaluate("document.getElementById('canvas').toDataURL().length"))
        p.wait_for_timeout(90)
    assert p.evaluate("HC.app.project.clips[0].animLoop") == "earthquake" and len(seen) >= 3, seen
    p.screenshot(path=out / "p4-animation.png")
    p.wait_for_timeout(400)
    p.evaluate("HC.app.player.pause()")
    p.tap("#sheet-done")

    p.tap("[data-tab=text]")
    p.tap("#presets >> text=Title")
    p.wait_for_timeout(200)
    assert p.locator("#text-value").is_visible()
    p.fill("#text-value", "On my phone")
    p.wait_for_timeout(200)
    p.screenshot(path=out / "p5-text.png")
    p.tap("#sheet-done")

    # Playing: both clips run, with sound allowed after the one tap.
    p.evaluate("HC.app.select(null); HC.app.player.seek(0)")
    p.tap("#play")
    p.wait_for_timeout(1300)
    e = p.evaluate("[...HC.app.player.els.values()].map(e => [e.el.paused, e.el.muted, e.el.currentTime])")
    assert e and e[0][0] is False and e[0][1] is False and e[0][2] > 0.7, e
    p.tap("#play")
    p.wait_for_timeout(200)
    p.screenshot(path=out / "p6-edit.png")

    p.tap("#export")
    p.select_option("#ex-size", "480")
    p.tap("#ex-start")
    p.wait_for_selector("#ex-done", state="visible", timeout=180000)
    print(p.inner_text("#ex-ready"), "|", p.inner_text("#ex-info"))
    p.screenshot(path=out / "p7-export.png")
    p.tap("#ex-done [data-close]")

    # Offline, the installed app still opens with its projects.
    p.wait_for_function("navigator.serviceWorker.controller !== null", timeout=20000)
    p.wait_for_function("caches.open('horizoncut').then(c => c.match('vendor/person/files.js')).then(Boolean)", timeout=60000)
    p.wait_for_timeout(600)
    c.set_offline(True)
    server.shutdown()
    server.server_close()
    p.reload()
    p.evaluate("HC.ready")
    p.wait_for_timeout(300)
    assert p.locator(".project").count() == 1
    p.tap(".project-open")
    p.wait_for_timeout(500)
    assert p.evaluate("HC.app.project.clips.length") == 3
    assert not [e for e in p.errors if "ERR_" not in e], p.errors
    c.close()
print("all good")
