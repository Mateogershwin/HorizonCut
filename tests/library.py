"""Checks every animation and transition, the sidebar, and that pictures never vanish while edited.

Run: python3 tests/library.py [folder for screenshots]
"""
import pathlib, subprocess, sys, tempfile
from playwright.sync_api import sync_playwright

root = pathlib.Path(__file__).resolve().parent.parent
out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp())
out.mkdir(parents=True, exist_ok=True)
ff = lambda *a: subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *a], check=True)
ff("-f", "lavfi", "-i", "color=red:s=640x360:r=30:d=3", "-f", "lavfi", "-i", "sine=300:d=3", "-c:v", "libvpx-vp9", "-c:a", "libopus", str(out / "red.webm"))
ff("-f", "lavfi", "-i", "color=lime:s=640x360:r=30:d=3", "-c:v", "libvpx-vp9", str(out / "green.webm"))
ff("-f", "lavfi", "-i", "color=0x3060ff:s=7000x5000:d=1", "-frames:v", "1", str(out / "huge.png"))

ff("-f", "lavfi", "-i", "sine=500:d=40", str(out / "my song.mp3"))

with sync_playwright() as pw:
    ctx = pw.chromium.launch_persistent_context(tempfile.mkdtemp(), channel="chrome", headless=True,
        viewport={"width": 1440, "height": 860}, accept_downloads=True, args=["--autoplay-policy=no-user-gesture-required"])
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.goto((root / "index.html").as_uri())
    page.evaluate("HC.ready")
    page.click("[data-ratio='16:9']")
    page.set_input_files("#file", [str(out / n) for n in ("red.webm", "green.webm", "huge.png")])
    page.wait_for_function("document.querySelectorAll('.card').length === 3")
    for n in ("red.webm", "green.webm", "huge.png"):
        page.click(f"[aria-label='Add {n} to the timeline']")
    page.wait_for_timeout(1200)

    page.evaluate("""() => { window.px = (x = 640, y = 360) => [...document.getElementById('canvas').getContext('2d').getImageData(x, y, 1, 1).data].slice(0, 3);
      window.lit = () => { const [r, g, b] = px(); return r + g + b > 60; }; }""")
    lit = lambda: page.evaluate("lit()")

    # --- pictures must not vanish ---
    page.evaluate("HC.app.select(null); HC.app.player.seek(HC.model.duration(HC.app.project))")
    page.wait_for_timeout(400)
    assert lit(), "blank at the end of the project"
    page.click("[data-tab=adjust]")
    for clip in range(3):
        page.evaluate("HC.app.player.seek(0)")
        page.evaluate(f"HC.app.select(HC.app.project.clips[{clip}].id)")
        n = page.locator("#panel-adjust input[type=range]").count()
        assert n == 6, n
        for i in range(n):
            s = page.locator("#panel-adjust input[type=range]").nth(i)
            for v in (0.3, 0.5, 0.7):
                s.evaluate("(e, v) => { e.value = +e.min + (e.max - e.min) * v; e.oninput(); }", v)
                page.wait_for_timeout(40)
                assert lit(), ("vanished while dragging", clip, i, v)
            s.evaluate("e => e.onchange()")
            page.wait_for_timeout(40)
            assert lit(), ("vanished after a change", clip, i)
        page.click("#panel-adjust >> text=Reset")
    # Scrubbing quickly back and forth never shows an empty frame either.
    dark = page.evaluate("""async () => { let bad = 0; HC.app.select(null);
      for (let i = 0; i < 60; i++) { HC.app.player.seek((i * 1.37) % 5.9); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); if (!lit()) bad++; }
      return bad; }""")
    assert dark == 0, dark

    # --- every transition starts as the old clip and ends as the new one ---
    bad = page.evaluate("""async () => {
      const app = HC.app, p = app.project, pl = app.player, [a, b] = HC.model.onTrack(p, 'v1');
      b.trans = { type: 'dissolve', dur: 1 }; pl.seek(b.start + 0.4); await new Promise(r => setTimeout(r, 700));
      const cv = document.createElement('canvas'); cv.width = 320; cv.height = 180;
      const g = cv.getContext('2d', { willReadFrequently: true });
      const src = (c) => pl.els.get(c.id).el;
      const share = (t, ch) => { HC.render.draw(g, p, t, src); const d = g.getImageData(0, 0, 320, 180).data; let n = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i + ch] > 150 && d[i + 1 - ch] < 100) n++; return n / (320 * 180); };
      const bad = [];
      for (const x of HC.motion.TRANS) {
        b.trans = { type: x.id, dur: 1 };
        const s = share(b.start + 0.0005, 0), e = share(b.start + 0.9995, 1), m = [0.3, 0.5, 0.7].map(k => share(b.start + k, 1));
        if (s < 0.97 || e < 0.97 || (m[2] === 1 && m[0] === 1)) bad.push([x.id, s, e, ...m]);
      }
      b.trans = null;
      // Animations: gone or different at the start, exactly in place at the end.
      const c = b, still = () => { HC.render.draw(g, p, c.start + 1.5, src); return share(c.start + 1.5, 1); };
      if (still() < 0.99) bad.push('still');
      for (const x of HC.motion.ANIMS) {
        c.animDur = 1; c.animIn = x.id; c.animOut = 'none';
        const s = share(c.start + 0.12, 1), e = share(c.start + 0.9995, 1);
        c.animIn = 'none'; c.animOut = x.id;
        const o = share(HC.model.clipEnd(c) - 0.12, 1);
        if (e < 0.97 || (s > 0.999 && !/shake|zoom|flicker|fade|blur|jump/.test(x.id)) || Math.abs(o - s) > 0.02) bad.push([x.id, s, e, o]);
      }
      c.animOut = 'none';
      for (const x of HC.motion.LOOPS.filter(x => x.cat === 'Then stop')) {
        const m = HC.motion.full(x.f(2.5, 1, 0.5));
        if (m.dx || m.dy || m.rot || m.sx !== 1 || m.sy !== 1) bad.push(['does not stop', x.id]);
      }
      for (const x of HC.motion.LOOPS) { c.animLoop = x.id; for (const t of [0, 0.7, 1.9]) if (!(share(c.start + t, 1) >= 0)) bad.push(x.id); }
      c.animLoop = 'none';
      return bad; }""")
    counts = page.evaluate("[HC.motion.ANIMS.length, HC.motion.LOOPS.length, HC.motion.TRANS.length]")
    print("in/out animations, whole-clip moves, transitions:", counts)
    assert counts[0] >= 100 and counts[2] >= 100
    assert not bad, bad

    # --- an effect can cover part of a clip, set by dragging its bar ---
    page.evaluate("(() => { const c = HC.app.project.clips[2]; c.fx = { cinema: 1 }; HC.app.select(c.id); HC.app.commit(); HC.app.timeline.fit(); })()")
    bar = page.locator(".fx-bar").first
    b = bar.bounding_box()
    page.mouse.move(b["x"] + b["width"] - 3, b["y"] + 6)
    page.mouse.down()
    page.mouse.move(b["x"] + b["width"] / 2, b["y"] + 6, steps=5)
    page.mouse.up()
    at = page.evaluate("HC.app.project.clips[2].fxAt.cinema")
    assert at["from"] < 0.05 and 1.7 < at["len"] < 2.3, at
    page.evaluate("HC.app.player.seek(HC.app.project.clips[2].start + 1)")
    page.wait_for_timeout(200)
    assert sum(page.evaluate("px(640, 40)")) < 30  # black bar
    page.screenshot(path=out / "t9-effect-length.png")
    page.evaluate("HC.app.player.seek(HC.app.project.clips[2].start + 3)")
    page.wait_for_timeout(200)
    assert sum(page.evaluate("px(640, 40)")) > 200  # effect over
    lasts = page.locator(".fx-when input").nth(1)
    lasts.evaluate("e => { e.value = e.max; e.oninput(); e.onchange(); }")
    assert page.evaluate("HC.app.project.clips[2].fxAt.cinema === undefined")
    page.evaluate("(() => { const c = HC.app.project.clips[2]; c.fx = {}; HC.app.commit(); })()")

    # --- the Midas touch spreads from where you click ---
    page.evaluate("HC.app.select(HC.app.project.clips[2].id)")
    page.click("[data-tab=effects]")
    page.click("#fx-groups .fx-tile[data-fx=midas]")
    page.wait_for_timeout(300)
    page.click("text=Choose where the touch starts")
    v = page.locator("#view").bounding_box()
    page.mouse.click(v["x"] + v["width"] * 0.3, v["y"] + v["height"] * 0.5)
    page.wait_for_timeout(200)
    page.evaluate("HC.app.player.pause()")
    at = page.evaluate("HC.app.project.clips[2].fxPoint.midas")
    assert 0.1 < at["x"] < 0.3 and abs(at["y"] - 0.5) < 0.02, at
    gold = lambda x: (lambda c: c[0] > c[2] + 40)(page.evaluate(f"px({x}, 360)"))
    seen = []
    for t in (0.0, 0.8, 3.0):
        page.evaluate(f"HC.app.player.seek(HC.app.project.clips[2].start + {t})")
        page.wait_for_timeout(250)
        seen.append((gold(400), gold(1000)))
    assert seen == [(False, False), (True, False), (True, True)], seen
    page.click("#fx-groups .fx-tile[data-fx=midas]")
    page.click("[data-tab=adjust]")

    # --- new text can be seen straight away, whatever animation it starts with ---
    page.click("[data-tab=text]")
    page.evaluate("HC.app.select(null); HC.app.player.seek(0)")
    page.wait_for_timeout(200)
    white = lambda: page.evaluate("""() => { HC.app.player.easy(); HC.app.player.draw(); const c = document.getElementById('canvas');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] > 180 && d[i + 1] > 180 && d[i + 2] > 180) n++; return n; }""")
    assert white() == 0
    for i in range(page.locator("#presets button").count()):
        page.locator("#presets button").nth(i).click()
        page.keyboard.type("Hello")
        page.wait_for_timeout(120)
        assert white() > 300, ("text not visible", i, white())
        if i == 0:
            page.screenshot(path=out / "t12-text.png")
        page.evaluate("document.activeElement.blur()")
        page.keyboard.press("Delete")
        page.wait_for_timeout(80)
        assert white() == 0, i
    # Trying an animation shows it from its very start, then goes back to the chosen frame.
    page.click("[data-tab=animation]")
    page.evaluate("HC.app.select(HC.app.project.clips[0].id); HC.app.player.seek(1.7)")
    page.wait_for_timeout(500)
    page.evaluate("""() => { window.seen = []; const pl = HC.app.player, d = pl.draw; pl.draw = function () { if (this.playing) seen.push(this.t); return d.call(this); }; window.undraw = () => { pl.draw = d; }; }""")
    page.click("#panel-animation [data-item=fade]")
    page.wait_for_function("HC.app.player.playing")
    page.wait_for_function("!HC.app.player.playing && !HC.app.player.cue")
    page.wait_for_timeout(200)
    seen = page.evaluate("undraw(), seen")
    assert seen[0] < 0.06 and abs(page.evaluate("HC.app.player.t") - 1.7) < 0.001, (seen[:3], page.evaluate("HC.app.player.t"))
    page.evaluate("HC.app.project.clips[0].animIn = 'none'; HC.app.commit()")
    # A photo with a fade in stays visible while it is selected, and still fades when it plays.
    page.evaluate("(() => { const c = HC.app.project.clips[0]; c.animIn = 'fade'; HC.app.select(c.id); HC.app.commit(); HC.app.player.seek(0); })()")
    page.wait_for_timeout(200)
    assert lit()
    page.evaluate("HC.app.select(null); HC.app.player.draw()")
    assert not lit()
    page.evaluate("HC.app.project.clips[0].animIn = 'none'; HC.app.commit()")
    page.click("[data-tab=adjust]")

    # --- Escape lets go of the picture, and cancels a drag that is under way ---
    page.evaluate("(() => { const c = HC.app.project.clips[2]; HC.app.select(c.id); HC.app.player.seek(c.start + 1); })()")
    page.wait_for_timeout(200)
    v = page.locator("#view").bounding_box()
    where = lambda: page.evaluate("(() => { const c = HC.app.project.clips[2]; return [c.x, c.y, c.scale, c.start]; })()")
    before = where()
    for x, y in ((v["x"] + v["width"] / 2, v["y"] + v["height"] / 2),):  # the picture
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + 90, y + 50, steps=4)
        assert where() != before
        page.keyboard.press("Escape")
        page.mouse.move(x + 150, y + 90, steps=3)
        assert where() == before, where()
        page.mouse.up()
        assert where() == before and page.evaluate("HC.app.selected") is None
        assert page.locator("#frame").is_hidden()
    clip = page.locator(".clip.image").bounding_box()  # and a clip on the timeline
    page.mouse.move(clip["x"] + 80, clip["y"] + 24)
    page.mouse.down()
    page.mouse.move(clip["x"] + 300, clip["y"] + 24, steps=4)
    page.keyboard.press("Escape")
    page.mouse.up()
    assert where() == before
    page.evaluate("HC.app.select(HC.app.project.clips[2].id)")
    page.locator("#panel-adjust input[type=range]").first.focus()
    page.keyboard.press("Escape")
    assert page.evaluate("HC.app.selected") is None

    # --- clips are made longer and shorter by their own edges, and later ones move along ---
    state = lambda: page.evaluate("HC.model.onTrack(HC.app.project, 'v1').map(c => [c.start, c.dur])")
    page.evaluate("HC.app.timeline.setZoom(70); HC.app.timeline.dom.scroll.scrollLeft = 0")
    was = state()
    def drag(sel, side, dx, dy=30):
        r = page.locator(sel).bounding_box()
        x = {"right": r["x"] + r["width"] - 6, "left": r["x"] + 6, "middle": r["x"] + r["width"] / 2}[side]
        page.mouse.move(x, r["y"] + dy)
        page.mouse.down()
        page.mouse.move(x + dx, r["y"] + dy, steps=6)
        if side == "right":
            page.screenshot(path=out / "t11-edges.png")
        page.mouse.up()
        page.wait_for_timeout(100)
    second = "[data-clip='%s']" % page.evaluate("HC.app.project.clips[1].id")
    page.evaluate("HC.app.project.clips[1].fx = { blur: 0.1 }; HC.app.commit()")
    for dy in (24, 42):  # also where the effect bar is
        drag(second, "right", 140, dy)
        now = state()
        assert abs(now[1][1] - was[1][1] - 2) < 0.15 and abs(now[2][0] - was[2][0] - 2) < 0.15, (was, now)
        page.keyboard.press("Control+z")
    drag(second, "right", -70)
    now = state()
    assert abs(now[1][1] - was[1][1] + 1) < 0.15 and abs(now[2][0] - was[2][0] + 1) < 0.15, now
    page.keyboard.press("Control+z")
    drag(second, "left", 70)
    now = state()
    assert abs(now[1][0] - was[1][0]) < 0.01 and abs(now[1][1] - was[1][1] + 1) < 0.15 and abs(now[2][0] - was[2][0] + 1) < 0.15, now
    page.keyboard.press("Control+z")
    drag(second, "middle", 105, 24)
    now = state()
    assert abs(now[1][0] - was[1][0] - 1.5) < 0.15 and abs(now[2][0] - was[2][0] - 1.5) < 0.15, now
    drag(second, "middle", -130, 24)  # and back again
    now = state()
    assert abs(now[1][0] - was[1][0]) < 0.01 and abs(now[2][0] - was[2][0]) < 0.01, now
    page.click("#follow")
    drag(second, "right", -70)
    assert abs(state()[2][0] - was[2][0]) < 0.01
    page.keyboard.press("Control+z")
    page.click("#follow")
    page.evaluate("HC.app.project.clips[1].fx = {}; HC.app.commit(); HC.app.timeline.fit()")
    assert state() == was, (state(), was)

    # --- the sidebar, by hand ---
    page.click(".cut >> nth=0")
    page.fill("#panel-transitions .search", "shake")
    page.wait_for_timeout(300)
    page.click("#panel-transitions [data-item=shake-and-zoom]")
    page.wait_for_timeout(300)
    assert page.evaluate("HC.app.project.clips.some(c => c.trans && c.trans.type === 'shake-and-zoom')")
    page.fill("#panel-transitions .search", "")
    page.wait_for_timeout(1600)
    page.screenshot(path=out / "t1-transitions.png")
    page.evaluate("HC.app.select(HC.app.project.clips[1].id)")
    page.click("[data-tab=animation]")
    page.fill("#panel-animation .search >> nth=0", "zoom")
    page.click("#panel-animation [data-item=pop], #panel-animation [data-item=crash-zoom] >> nth=0")
    page.click("[data-mode=animOut]")
    page.locator("#panel-animation [data-item=full-spin-left]:visible").click()
    page.click("[data-mode=animLoop]")
    page.locator("#panel-animation [data-item=shake]:visible").click()
    page.wait_for_timeout(500)
    page.screenshot(path=out / "t2-animation.png")
    c = page.evaluate("HC.app.project.clips[1]")
    assert c["animOut"] == "full-spin-left" and c["animLoop"] == "shake" and c["animIn"] != "none", c
    # Clicking a chosen one again turns it off.
    tile = page.locator("#panel-animation [data-item=earthquake]:visible")
    for want in ("earthquake", "none"):
        tile.click()
        page.wait_for_timeout(150)
        assert page.evaluate("HC.app.project.clips[1].animLoop") == want
        assert tile.get_attribute("aria-pressed") == str(want != "none").lower()
    page.click("[data-mode=animIn]")
    tile = page.locator("#panel-animation [data-item=hard-shake]:visible")
    page.fill("#panel-animation .search >> nth=0", "hard shake")
    for want in ("hard-shake", "none"):
        tile.click()
        page.wait_for_timeout(150)
        assert page.evaluate("HC.app.project.clips[1].animIn") == want
    page.evaluate("HC.app.player.pause(); HC.app.select(null); HC.app.player.seek(2.9)")
    page.click("[data-tab=transitions]")
    tile = page.locator("#panel-transitions [data-item=hard-shake]")
    for want in ("hard-shake", None):
        tile.click()
        page.wait_for_timeout(1900)
        assert page.evaluate("(HC.app.project.clips[1].trans || {}).type || null") == want
    page.evaluate("HC.app.project.clips[1].trans = { type: 'shake-and-zoom', dur: 0.8 }; HC.app.commit()")
    page.evaluate("HC.app.player.pause(); HC.app.select(null); HC.app.player.seek(6.5)")
    page.click("[data-tab=stickers]")
    page.click("[aria-label='Add sticker: Star']")
    page.wait_for_timeout(1300)
    page.evaluate("HC.app.player.seek(7.2)")
    page.click("[aria-label^='Add sticker: fire']")
    page.wait_for_timeout(1300)
    page.screenshot(path=out / "t3-stickers.png")

    page.click("[data-tab=music]")
    # Your own songs: shown in this tab, playable, and laid under the whole video.
    page.set_input_files("#music-file", str(out / "my song.mp3"))
    page.wait_for_selector("[aria-label='Add my song']")
    page.click("[aria-label='Listen to my song']")
    page.wait_for_function("[...document.querySelectorAll('.listen')].some(b => b.textContent === '■')")
    page.screenshot(path=out / "t10-music.png")
    page.click("[aria-label='Add my song']")
    song = page.evaluate("HC.app.project.clips.find(c => c.kind === 'audio')")
    end = page.evaluate("HC.model.duration({ clips: HC.app.project.clips.filter(c => c.kind !== 'audio') })")
    assert song["start"] == 0 and abs(song["dur"] - end) < 0.01 and song["fadeOut"] == 2, (song, end)
    page.keyboard.press("Control+z")
    page.click("#panel-music [aria-label='Remove my song.mp3']")
    assert page.locator("[aria-label='Add my song']").count() == 0
    page.click("[aria-label='Listen to Good News']")
    page.wait_for_function("[...document.querySelectorAll('.listen')].some(b => b.textContent === '■')", timeout=60000)
    page.click("[aria-label='Add Good News']")
    page.wait_for_function("HC.app.project.clips.some(c => c.kind === 'audio')", timeout=60000)
    page.wait_for_timeout(700)
    page.screenshot(path=out / "t4-music.png")
    levels = page.evaluate("""async () => { const r = [];
      for (const t of HC.music.TUNES) { const f = await HC.music.tune(t, 12); const b = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await f.arrayBuffer());
        const d = b.getChannelData(0); let s = 0, m = 0; for (const v of d) { s += v * v; m = Math.max(m, Math.abs(v)); } r.push([t.name, Math.sqrt(s / d.length), m]); }
      for (const n of HC.music.SOUNDS) { const f = await HC.music.sound(n); const b = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await f.arrayBuffer());
        r.push([n, 1, Math.max(...b.getChannelData(0))]); }
      return r; }""")
    print([(n, round(a, 3), round(b, 2)) for n, a, b in levels])
    assert all(rms > 0.03 and 0.05 < peak < 1.02 for _, rms, peak in levels), levels

    # A video used for only its sound: by the switch, by dragging it to an audio track and back, and from the Music tab.
    page.evaluate("HC.app.player.pause(); HC.app.select(HC.app.project.clips[0].id); HC.app.player.seek(0.5)")
    vid = page.evaluate("HC.app.project.clips[0].id")
    now = lambda: page.evaluate("id => { const c = HC.app.project.clips.find(c => c.id === id); return [c.kind, HC.app.project.tracks.find(t => t.id === c.track).type]; }", vid)
    page.click("text=Sound only")
    assert now() == ["audio", "audio"], now()
    page.wait_for_timeout(500)
    assert page.evaluate("id => HC.app.player.els.get(id).el.localName", vid) == "audio"
    assert not lit()
    page.screenshot(path=out / "t13-sound-only.png")
    page.click("text=Picture and sound")
    assert now() == ["video", "visual"], now()
    page.wait_for_timeout(600)
    assert lit()
    clip = page.locator(f"[data-clip='{vid}']").bounding_box()
    page.evaluate("document.querySelector('#tracks .row.audio').scrollIntoView({ block: 'nearest' })")
    clip = page.locator(f"[data-clip='{vid}']").bounding_box()
    row = page.locator("#tracks .row.audio").last.bounding_box()
    page.mouse.move(clip["x"] + 30, clip["y"] + 20)
    page.mouse.down()
    page.mouse.move(clip["x"] + 34, row["y"] + row["height"] / 2, steps=6)
    assert now() == ["audio", "audio"], now()
    page.mouse.move(clip["x"] + 30, clip["y"] + 20, steps=6)
    assert now() == ["video", "visual"], now()
    page.mouse.move(clip["x"] + 34, row["y"] + row["height"] / 2, steps=6)
    page.mouse.up()
    assert now() == ["audio", "audio"], now()
    page.keyboard.press("Control+z")
    assert now() == ["video", "visual"], now()
    page.click("[data-tab=music]")
    n = page.evaluate("HC.app.project.clips.length")
    page.locator("#panel-music .tune", has_text="sound from a video").first.locator(".plus").click()
    page.wait_for_function("n => HC.app.project.clips.length === n + 1 && HC.app.project.clips[n].kind === 'audio'", arg=n)
    page.keyboard.press("Control+z")

    page.click("[data-tab=captions]")
    page.fill("#panel-captions textarea", "Hello and welcome. Today we are making a video with HorizonCut. It is easy!")
    page.click("text=Make captions")
    page.wait_for_function("HC.model.captions(HC.app.project).length > 0")
    page.click("#panel-captions >> text=Box words")
    n = page.evaluate("HC.model.captions(HC.app.project).length")
    assert n >= 3, n
    page.evaluate("HC.app.select(null); HC.app.player.seek(1.2)")
    page.wait_for_timeout(400)
    page.screenshot(path=out / "t5-captions.png")
    # Background: bigger means the video gets smaller; pictures, zoom and blur work.
    page.click("[data-tab=background]")
    page.evaluate("HC.app.player.seek(0.5)")
    page.click("[aria-label='Ocean background']")
    wide = lambda: page.evaluate("HC.render.box(HC.app.project, HC.app.project.clips[0]).w")
    sizes = []
    for name in ("None", "Small", "Medium", "Large"):
        page.click(f"#panel-background >> text='{name}'")
        page.wait_for_timeout(80)
        sizes.append(wide())
    assert sizes[0] == 1920 and sizes == sorted(sizes, reverse=True) and sizes[3] < 1200, sizes
    s = page.locator("#panel-background input[type=range]").first
    s.evaluate("e => { e.value = 0.4; e.oninput(); e.onchange(); }")
    assert wide() < 500, wide()
    page.set_input_files("#bg-file", str(out / "huge.png"))
    page.wait_for_function("HC.app.project.background.startsWith('m:')")
    page.wait_for_timeout(300)
    r, g, b = page.evaluate("px(20, 20)")
    assert b > 200 and r < 100, (r, g, b)
    page.screenshot(path=out / "t7-background.png")
    page.click("[aria-label='Blurred video background']")
    page.wait_for_timeout(300)
    r, g, b = page.evaluate("px(20, 20)")
    assert r > 120 and g < 60, (r, g, b)
    page.click("[aria-label='Ocean background']")
    page.click("#panel-background >> text='Medium'")
    page.wait_for_timeout(200)
    page.screenshot(path=out / "t8-background.png")
    page.click("[data-tab=settings]")
    page.select_option("#panel-settings select", "custom")
    page.fill("[aria-label=Width]", "1500")
    page.fill("[aria-label=Height]", "500")
    page.keyboard.press("Tab")
    assert page.evaluate("HC.model.size(HC.app.project)") == [3240, 1080]
    page.click("text=Show where app buttons")
    page.select_option("#panel-settings select", "9:16")
    page.wait_for_timeout(300)
    page.screenshot(path=out / "t6-settings.png")
    page.select_option("#panel-settings select", "16:9")

    page.click("#export")
    page.select_option("#ex-size", "480")
    with page.expect_download(timeout=240000) as d:
        page.click("#ex-start")
    d.value.save_as(out / "library.mp4")
    assert not errors, errors
    ctx.close()
print("all good")
