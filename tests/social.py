"""Two people use profiles, clips and followers for real, against a stand-in for Supabase running the real cloud/setup.sql.

Run: python3 tests/social.py [folder for screenshots]
"""
import functools, http.server, pathlib, subprocess, sys, tempfile, threading
from playwright.sync_api import sync_playwright
from fake_supabase import Fake, KEY

root = pathlib.Path(__file__).resolve().parent.parent
out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp())
out.mkdir(parents=True, exist_ok=True)
subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=2", "-frames:v", "1", str(out / "pic2.png")], check=True)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def handle(self):
        try: super().handle()
        except ConnectionResetError: pass


web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(root)))
threading.Thread(target=web.serve_forever, daemon=True).start()
site = f"http://localhost:{web.server_port}/index.html"
fake = Fake()

try:
    with sync_playwright() as pw:
        def person(size=(1280, 860), cloud=True, extras='true', **kw):
            c = pw.chromium.launch_persistent_context(tempfile.mkdtemp(), channel="chrome", headless=True, viewport={"width": size[0], "height": size[1]},
                service_workers="block", accept_downloads=True, args=["--autoplay-policy=no-user-gesture-required"], **kw)
            url, k = (fake.url, KEY) if cloud else ("", "")
            c.route("**/js/config.js", lambda r: r.fulfill(content_type="text/javascript", body=f"globalThis.HC=globalThis.HC||{{}};HC.config={{url:'{url}',key:'{k}',clips:{extras},projects:{extras}}};"))
            p = c.new_page()
            p.errors = []
            p.on("pageerror", lambda e: p.errors.append(str(e)))
            p.goto(site)
            p.evaluate("HC.ready")
            return c, p

        # Not switched on: just the editor and the picture to play with, and no way to reach what isn't there.
        c, p = person(cloud=False)
        for sel in ("#home-nav", "#join", "#claim"): assert p.locator(sel).is_hidden(), sel
        assert p.locator("#try").is_visible() and p.locator(".github").is_visible()
        p.wait_for_timeout(400)
        p.screenshot(path=out / "s0-off.png")
        assert not p.errors, p.errors
        c.close()

        # Accounts without clips or cloud projects, as on the live site: no trace of either.
        c, p = person(extras='false')
        p.evaluate("HC.cloud.join('zoe_films', 'long enough')")
        for where in ("#/", "#/clips", "#/@zoe_films"):
            p.goto("about:blank"); p.goto(site + where); p.evaluate("HC.ready")
            p.wait_for_function("HC.social.me")
            p.wait_for_timeout(400)
            words = p.inner_text("body").lower()
            for w in ("post a clip", "clips", "your first clip", "save to cloud"): assert w not in words, (where, w)
        assert p.locator("#profile-head >> text=Edit profile").is_visible()
        p.click("#nav-create")
        p.set_input_files("#quick-file", str(out / "pic2.png"))
        p.wait_for_function("document.getElementById('saved').textContent === 'Saved in this browser'")
        assert p.locator("#to-cloud").is_hidden()
        p.screenshot(path=out / "s00-no-clips.png")
        assert not p.errors, p.errors
        fake.sql("delete from auth.users")
        c.close()

        c, ann = person()
        # Until sign up is open, trying to join makes no account, so the username is not lost.
        fake.open = False
        said = ann.evaluate("HC.cloud.join('ann_films', 'long enough').then(() => '', (e) => e.message)")
        assert "open yet" in said, said
        assert fake.sql("select count(*) from auth.users")[0][0] == 0
        fake.open = True

        # Projects open and start from any page: the address keeps a "#/..." after visiting Clips or a profile.
        c2, p = person()
        p.set_input_files("#quick-file", str(out / "pic2.png"))
        p.wait_for_function("HC.app.project.clips.length === 1")
        p.wait_for_function("document.getElementById('saved').textContent.startsWith('Saved')")
        p.reload(); p.evaluate("HC.ready")
        p.click("#home-nav >> text=Clips")
        p.click("#home-nav >> text=Create")
        assert p.evaluate("location.hash") == "#/"
        p.click(".project-open")
        p.wait_for_function("document.getElementById('home').hidden && HC.app.project.clips.length === 1")
        # One file the browser can't read doesn't stop the project opening, and the original is left alone.
        p.reload(); p.evaluate("HC.ready")
        p.evaluate("""() => { const get = IDBObjectStore.prototype.get;
          IDBObjectStore.prototype.get = function (k) { if (this.name === 'files') throw new DOMException('Failed to read large value', 'DataError'); return get.call(this, k); }; }""")
        p.click(".project-open")
        p.wait_for_function("document.getElementById('home').hidden")
        assert "original project is unchanged" in p.inner_text("#toasts")
        p.reload(); p.evaluate("HC.ready")
        p.click(".project-open")
        p.wait_for_function("document.getElementById('home').hidden && HC.app.project.clips.length === 1")
        p.goto("about:blank"); p.goto(site + "#/clips"); p.evaluate("HC.ready")
        p.click("text=Start a video")
        p.wait_for_function("location.hash === '#/' && !document.getElementById('home').hidden || document.getElementById('home').hidden")
        p.set_input_files("#quick-file", str(out / "pic2.png"))
        p.wait_for_function("document.getElementById('home').hidden && HC.app.project.clips.length === 1")
        assert not p.errors, p.errors
        c2.close()

        # Touching the picture turns it gold there.
        ann.wait_for_timeout(300)
        gold = "(x => { const c = document.getElementById('demo'), d = c.getContext('2d').getImageData(c.width * x, c.height * .8, 1, 1).data; return d[0] > d[2] + 60; })"
        assert not ann.evaluate(gold + "(.62)")
        b = ann.locator("#demo").bounding_box()
        ann.mouse.click(b["x"] + b["width"] * 0.62, b["y"] + b["height"] * 0.8)
        ann.wait_for_timeout(1300)
        assert ann.evaluate(gold + "(.62)")
        ann.fill("#claim-name", "ann_films")
        ann.wait_for_function("document.getElementById('claim-say').textContent.includes('is free')")
        ann.screenshot(path=out / "s1-home.png", full_page=True)
        ann.click("#demo-chips >> text=Comic")
        ann.mouse.move(b["x"] + b["width"] * 0.5, b["y"] + 60)
        ann.wait_for_timeout(300)
        ann.screenshot(path=out / "s2-compare.png")

        # Joining: no email anywhere, and a recovery code.
        ann.click("#claim-go")
        assert "email" not in ann.inner_text("#join-form").lower().replace("don't ask for your email", "")
        assert ann.input_value("#join-name") == "ann_films"
        ann.fill("#join-pass", "short")
        ann.click("#join-go")
        assert "8 characters" in ann.inner_text("#join-error")
        ann.fill("#join-pass", "correct horse")
        ann.click("#join-go")
        assert "13 or over" in ann.inner_text("#join-error")
        ann.check("#join-age")
        ann.screenshot(path=out / "s3-join.png")
        ann.click("#join-go")
        ann.wait_for_selector("#join-done", state="visible")
        code = ann.inner_text("#code")
        assert len(code) == 29
        ann.click("#join-done [data-close]")
        assert ann.locator("#try").is_hidden() and ann.locator("#my-page").is_visible()

        # Make a video, export it, post it.
        ann.click("[data-ratio='16:9']")
        ann.set_input_files("#file", str(out / "pic2.png"))
        ann.wait_for_selector(".card")
        ann.click(".card .add")
        ann.evaluate("HC.app.project.clips[0].dur = 2; HC.app.commit()")
        ann.click("#export")
        ann.select_option("#ex-size", "480")
        ann.click("#ex-start")
        ann.wait_for_selector("#ex-post", state="visible", timeout=90000)
        ann.click("#ex-post")
        ann.wait_for_selector("#post-pic canvas")
        ann.fill("#post-caption", "My first <b>edit</b>")
        ann.screenshot(path=out / "s4-post.png")
        ann.click("#post-go")
        ann.wait_for_selector("#post-dialog", state="hidden", timeout=30000)
        ann.click("#go-home")
        ann.click("#my-page")
        ann.wait_for_selector("#profile-grid .clip-card")
        assert "My first <b>edit</b>" in ann.inner_text("#profile-grid")  # shown as typed, never run

        # Someone else, on a phone, with a clip link.
        ann.click("#profile-grid .clip-card")
        ann.wait_for_selector("#clip-words .caption")
        address = ann.evaluate("location.hash")
        c2, bob = person((390, 780), is_mobile=True, has_touch=True)
        bob.goto(site + address)
        bob.reload()
        bob.wait_for_selector("#clip-words .caption")
        bob.wait_for_function("document.getElementById('clip-video').currentTime > 0.2")
        bob.screenshot(path=out / "s5-clip-phone.png")
        bob.click("#clip-words >> text=Follow")  # asks to join, then follows
        bob.fill("#join-name", "Bob")
        bob.fill("#join-pass", "another password")
        bob.check("#join-age")
        bob.click("#join-go")
        bob.wait_for_selector("#join-done", state="visible")
        bob.click("#join-done [data-close]")
        bob.wait_for_function("[...document.querySelectorAll('#clip-words button')].some(b => b.textContent === 'Following')")
        bob.click("#clip-words .person")
        bob.wait_for_selector("#profile-head >> text=1 follower")
        bob.wait_for_selector("#profile-grid .clip-card")
        bob.screenshot(path=out / "s6-profile-phone.png")
        bob.click("text=1 follower")
        bob.wait_for_selector("#people-list >> text=@bob")
        bob.click("#people-dialog [data-close]")
        bob.click("#nav-clips")
        bob.click("#feed-following")
        bob.wait_for_selector("#clips-grid .clip-card")
        assert bob.evaluate("document.documentElement.scrollWidth") <= 390
        bob.screenshot(path=out / "s7-clips-phone.png")
        bob.goto(site + "#/@ann_films")
        bob.wait_for_selector("#profile-head .acts")
        bob.click("#profile-head >> text=Report")
        bob.click("#report-go")
        bob.wait_for_selector("text=We'll take a look")
        assert not bob.errors, bob.errors

        # Ann edits her profile, forgets her password, gets back in with the code, then leaves.
        ann.click("#clip-dialog .shut")
        ann.wait_for_selector("#profile-head >> text=Edit profile")
        ann.click("#profile-head >> text=Edit profile")
        ann.fill("#me-name", "Ann")
        ann.fill("#me-bio", "Short films about boats.")
        ann.set_input_files("#me-file", str(out / "pic2.png"))
        ann.wait_for_selector("#me-face canvas")
        ann.click("#me-save")
        ann.wait_for_selector("#profile-head >> text=Short films about boats.")
        ann.wait_for_timeout(500)
        ann.screenshot(path=out / "s8-profile.png")
        ann.click("text=Log out")
        ann.wait_for_selector("#join", state="visible")
        ann.click("#join")
        ann.click("#to-login")
        ann.fill("#join-name", "ann_films")
        ann.fill("#join-pass", "wrong password")
        ann.click("#join-go")
        ann.wait_for_function("document.getElementById('join-error').textContent.includes('match')")
        ann.click("#to-recover")
        ann.fill("#join-code", code.lower().replace("-", " "))
        ann.fill("#join-pass", "a brand new one")
        ann.click("#join-go")
        ann.wait_for_selector("#join-dialog", state="hidden")
        ann.reload()  # still signed in
        ann.evaluate("HC.socialReady")
        ann.evaluate("HC.ready")
        ann.click("#my-page")
        ann.click("#profile-head >> text=Edit profile")
        ann.click("#me-delete")
        ann.click("#me-delete")
        ann.wait_for_selector("text=Your account is gone", timeout=15000)
        assert not [k for k in fake.files if k.endswith(".mp4") or k.endswith(".jpg")], list(fake.files)
        assert fake.sql("select count(*) from public.profiles")[0][0] == 1
        assert not ann.errors, ann.errors
    print("all good")
finally:
    fake.close()
