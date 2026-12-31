"""Photos and a song: beat sync has to switch the picture on the drum hits, in the exported video too.

Run: python3 tests/beat.py [folder for screenshots]
"""
import pathlib, subprocess, sys, tempfile
from playwright.sync_api import sync_playwright

root = pathlib.Path(__file__).resolve().parent.parent
out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp())
out.mkdir(parents=True, exist_ok=True)
ff = lambda *a: subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *a], check=True)
COLOURS = ["red", "lime", "blue", "white", "black"]
for n in COLOURS: ff("-f", "lavfi", "-i", f"color={n}:s=640x360:d=1", "-frames:v", "1", str(out / f"{n}.png"))
# A drum every 0.5s from 0.2s in, over quiet noise.
ff("-f", "lavfi", "-i", "aevalsrc='0.8*sin(2*PI*60*mod(t+0.3,0.5))*exp(-18*mod(t+0.3,0.5))+0.01*(random(0)-0.5)':d=24:s=44100", "-c:a", "libmp3lame", str(out / "drums.mp3"))
ff("-f", "lavfi", "-i", "anoisesrc=d=12:a=0.2", "-c:a", "libmp3lame", str(out / "wind.mp3"))

with sync_playwright() as pw:
    c = pw.chromium.launch_persistent_context(tempfile.mkdtemp(), channel="chrome", headless=True, viewport={"width": 1440, "height": 860}, accept_downloads=True)
    c.route("**/js/config.js", lambda r: r.fulfill(content_type="text/javascript", body="globalThis.HC=globalThis.HC||{};HC.config={url:'',key:''};"))
    p = c.new_page()
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.goto((root / "index.html").as_uri())
    p.evaluate("HC.ready")
    p.click("[data-ratio='16:9']")
    p.click("[data-tab=music]")
    says = lambda s: p.wait_for_function("s => document.getElementById('toasts').textContent.includes(s)", arg=s)
    p.click(".beat .primary")
    says("Add some music first")
    p.set_input_files("#music-file", str(out / "drums.mp3"))
    p.wait_for_selector("[aria-label='Add drums']")
    p.click(".beat .primary")
    says("at least two photos")
    p.click("[data-tab=media]")
    p.set_input_files("#file", [str(out / f"{n}.png") for n in COLOURS])
    p.wait_for_function("document.querySelectorAll('.card').length === 6")
    p.click("[data-tab=music]")
    p.click(".beat .primary")  # nothing on the timeline yet: it lays out the photos and the song itself
    p.wait_for_function("HC.app.player.playing", timeout=20000)
    cuts = lambda: p.evaluate("HC.model.onTrack(HC.app.project, 'v1').map((c) => c.start)")
    on_beat = lambda t: abs((t - 0.2) / 0.5 - round((t - 0.2) / 0.5)) * 0.5
    medium = cuts()
    assert len(medium) == 5 and all(on_beat(t) < 0.035 for t in medium[1:]) and abs(medium[3] - medium[2] - 1) < 0.05, medium
    p.wait_for_timeout(600)
    p.evaluate("HC.app.player.pause()")
    p.screenshot(path=out / "b1-synced.png")
    p.click(".beat [data-every='1']")
    p.wait_for_function("HC.app.player.playing")
    fast = cuts()
    assert abs(fast[3] - fast[2] - 0.5) < 0.05, fast
    p.click(".beat [data-every='4']")
    p.wait_for_timeout(400)
    slow = cuts()
    assert abs(slow[3] - slow[2] - 2) < 0.05, slow
    p.evaluate("HC.app.player.pause()")
    song = p.evaluate("(() => { const c = HC.app.project.clips.find((c) => c.kind === 'audio'); return [c.start + c.dur, HC.model.duration(HC.app.project)]; })()")
    assert abs(song[0] - song[1]) < 0.02 and abs(song[1] - slow[4] - 2) < 0.05, (song, slow)

    p.click(".beat [data-every='2']")
    p.wait_for_timeout(400)
    p.click("#export")
    with p.expect_download(timeout=120000) as d: p.click("#ex-start")
    d.value.save_as(out / "beat.mp4")
    p.keyboard.press("Escape")

    # With a transition on every join, the picture is half changed on the beat.
    p.click("[data-tab=transitions]")
    p.click("#panel-transitions [data-item=dissolve]")
    p.click("text=Use on every join")
    p.wait_for_timeout(300)
    joins = p.evaluate("HC.model.cuts(HC.app.project).map((c) => [c.start + c.trans.dur / 2, c.trans.dur])")
    assert len(joins) == 4 and all(on_beat(t) < 0.035 and d <= 0.4 for t, d in joins), joins
    p.evaluate("HC.app.player.pause()")
    p.wait_for_timeout(700)

    # Taking it off, even after closing the project, gives the photos their old lengths and the whole song.
    p.click("#go-home")
    p.wait_for_selector(".project-open")
    p.click(".project-open")
    p.wait_for_function("HC.app.project.clips.length === 6")
    p.click("[data-tab=music]")
    p.click("text=Remove beat sync")
    assert cuts() == [0, 4, 8, 12, 16], cuts()
    assert p.evaluate("HC.app.project.clips.find((c) => c.kind === 'audio').dur") > 23.9 and p.locator("text=Remove beat sync").is_hidden()

    # Something with no beat says so, and changes nothing.
    before = cuts()
    p.set_input_files("#music-file", str(out / "wind.mp3"))
    p.wait_for_selector("[aria-label='Add wind']")
    p.evaluate("HC.app.project.clips = HC.app.project.clips.filter((c) => c.kind !== 'audio'); HC.app.commit()")
    p.click("[aria-label='Add wind']")
    p.click(".beat .primary")
    says("isn't a steady beat")
    assert cuts() == before
    assert not errors, errors
    c.close()

raw = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", str(out / "beat.mp4"), "-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], check=True, capture_output=True).stdout
px = [tuple(raw[i:i + 3]) for i in range(0, len(raw), 3)]
seen = [i / 30 for i in range(1, len(px)) if sum(abs(a - b) for a, b in zip(px[i], px[i - 1])) > 120]
print("switches at", [round(t, 2) for t in seen])
assert len(seen) == 4 and all(on_beat(t) < 0.05 for t in seen), seen
print("all good")
