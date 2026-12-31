"""Saves a project to a file at one web address and opens it at another, where the first one's projects can't be seen.

Run: python3 tests/move.py [folder for screenshots]
"""
import functools, http.server, pathlib, subprocess, sys, tempfile, threading
from playwright.sync_api import sync_playwright

root = pathlib.Path(__file__).resolve().parent.parent
out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp())
out.mkdir(parents=True, exist_ok=True)
ff = lambda *a: subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *a], check=True)
ff("-f", "lavfi", "-i", "color=red:s=640x360:r=30:d=3", "-f", "lavfi", "-i", "sine=440:d=3", "-c:v", "libvpx-vp9", "-c:a", "libopus", str(out / "red.webm"))
ff("-f", "lavfi", "-i", "testsrc2=s=640x360:d=1", "-frames:v", "1", str(out / "pic.png"))


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass


web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(root)))
threading.Thread(target=web.serve_forever, daemon=True).start()

with sync_playwright() as pw:
    c = pw.chromium.launch_persistent_context(tempfile.mkdtemp(), channel="chrome", headless=True, viewport={"width": 1280, "height": 860},
        service_workers="block", accept_downloads=True)
    c.route("**/js/config.js", lambda r: r.fulfill(content_type="text/javascript", body="globalThis.HC=globalThis.HC||{};HC.config={url:'',key:''};"))
    p = c.new_page()
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))

    def visit(host):
        p.goto(f"http://{host}:{web.server_port}/index.html")
        p.evaluate("HC.ready")

    visit("localhost")
    p.click("[data-ratio='9:16']")
    p.set_input_files("#file", [str(out / "red.webm"), str(out / "pic.png")])
    p.wait_for_function("document.querySelectorAll('.card').length === 2")
    p.click("[aria-label='Add red.webm to the timeline']")
    p.evaluate("""() => { const a = HC.app, p = a.project; p.name = 'Beach day'; p.clips[0].fx.vignette = .5;
      p.background = 'm:' + p.media.find((m) => m.kind === 'image').id; a.commit(); }""")
    p.wait_for_timeout(1200)
    p.click("#go-home")
    p.wait_for_selector(".project")
    with p.expect_download() as d:
        p.click(".project-save")
    assert d.value.suggested_filename == "Beach day.horizoncut", d.value.suggested_filename
    saved = out / "Beach day.horizoncut"
    d.value.save_as(saved)

    visit("127.0.0.1")
    assert p.locator(".project").count() == 0 and p.locator("#projects-none").is_visible()
    p.screenshot(path=out / "m1-empty.png", full_page=True)
    p.set_input_files("#project-file", str(saved))
    p.wait_for_selector(".project")
    assert "Beach day" in p.inner_text(".project") and p.locator("#projects-none").is_hidden()
    p.set_input_files("#project-file", str(saved))  # twice gives two, and neither replaces the other
    p.wait_for_function("document.querySelectorAll('.project').length === 2")
    p.screenshot(path=out / "m2-moved.png", full_page=True)
    p.reload()
    p.evaluate("HC.ready")
    p.locator(".project-open").first.click()
    p.wait_for_function("document.getElementById('home').hidden")
    got = p.evaluate("""() => { const p = HC.app.project; return [p.name, p.ratio, p.media.length, p.clips.length, p.clips[0].fx.vignette,
      p.media.some((m) => 'm:' + m.id === p.background), HC.media.store.size]; }""")
    assert got == ["Beach day", "9:16", 2, 1, 0.5, True, 2], got
    p.evaluate("HC.app.player.seek(1)")
    p.wait_for_timeout(900)
    px = p.evaluate("(() => { const c = HC.app.player.canvas; return [...c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data]; })()")
    assert px[0] > 180 and px[1] < 60, px

    # Opening a project again doesn't read its videos through again: their pictures and waveforms were kept.
    p.wait_for_function("[...HC.media.store.values()].filter((s) => s.heard).every((s) => s.done)")
    p.reload()
    p.evaluate("HC.ready")
    p.evaluate("(() => { window.reads = 0; const d = BaseAudioContext.prototype.decodeAudioData; BaseAudioContext.prototype.decodeAudioData = function (...a) { reads++; return d.apply(this, a); }; })()")
    p.locator(".project-open").first.click()
    p.wait_for_function("[...HC.media.store.values()].some((s) => s.done && s.thumbs.length === 3 && s.peaks.length > 100)", timeout=5000)
    assert p.evaluate("reads") == 0

    # Files that aren't right say so, and add nothing.
    p.click("#go-home")
    p.wait_for_function("document.querySelectorAll('.project').length === 2")
    (out / "cut.horizoncut").write_bytes(saved.read_bytes()[:-500])
    for name, says in (("cut.horizoncut", "isn't complete"), ("pic.png", "isn't a HorizonCut project file")):
        p.set_input_files("#project-file", str(out / name))
        p.wait_for_function("s => document.getElementById('toasts').textContent.includes(s)", arg=says)
    assert p.locator(".project").count() == 2
    p.set_viewport_size({"width": 390, "height": 780})
    p.screenshot(path=out / "m3-phone.png", full_page=True)
    assert not errors, errors
    c.close()
print("all good")
