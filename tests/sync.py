"""One person, two devices: projects saved to the cloud on one open on the other, against the stand-in for Supabase.

Run: python3 tests/sync.py [folder for screenshots]
"""
import functools, http.server, pathlib, subprocess, sys, tempfile, threading
from playwright.sync_api import sync_playwright
from fake_supabase import Fake, KEY

root = pathlib.Path(__file__).resolve().parent.parent
out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp())
out.mkdir(parents=True, exist_ok=True)
ff = lambda *a: subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *a], check=True)
ff("-f", "lavfi", "-i", "color=red:s=640x360:r=30:d=3", "-f", "lavfi", "-i", "sine=440:d=3", "-c:v", "libvpx-vp9", "-c:a", "libopus", str(out / "red.webm"))
ff("-f", "lavfi", "-i", "color=blue:s=640x360:d=1", "-frames:v", "1", str(out / "blue.png"))
# Bigger than one part, so it has to be cut up and joined again.
with open(out / "long.wav", "wb") as f:
    subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "sine=300:d=300:r=48000", "-ac", "2", "-f", "wav", "-"], check=True, stdout=f)
assert (out / "long.wav").stat().st_size > 45e6


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass


web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(root)))
threading.Thread(target=web.serve_forever, daemon=True).start()
site = f"http://localhost:{web.server_port}/index.html"
fake = Fake()
try:
    with sync_playwright() as pw:
        def device(size=(1280, 860), **kw):
            c = pw.chromium.launch_persistent_context(tempfile.mkdtemp(), channel="chrome", headless=True, viewport={"width": size[0], "height": size[1]}, service_workers="block", **kw)
            c.route("**/js/config.js", lambda r: r.fulfill(content_type="text/javascript", body=f"globalThis.HC=globalThis.HC||{{}};HC.config={{url:'{fake.url}',key:'{KEY}',clips:true,projects:true}};"))
            p = c.new_page()
            p.set_default_timeout(20000)
            p.errors = []
            p.on("pageerror", lambda e: p.errors.append(str(e)))
            p.goto(site)
            p.evaluate("HC.ready")
            return c, p

        def login(p):
            p.evaluate("HC.social.need(() => {})")
            p.click("#to-login")
            p.fill("#join-name", "ann_films")
            p.fill("#join-pass", "a good password")
            p.click("#join-go")
            p.wait_for_selector("#join-dialog", state="hidden")

        def home(p):
            p.click("#go-home")
            p.wait_for_selector("#home", state="visible")

        def opened(p, clips):
            p.wait_for_function("n => document.getElementById('home').hidden && HC.app.project.clips.length === n", arg=clips)

        state = lambda p, s: p.wait_for_function("s => [...document.querySelectorAll('.project-cloud')].some((b) => b.textContent === s)", arg=s)

        c1, one = device()
        one.click("[data-ratio='16:9']")
        one.set_input_files("#file", [str(out / n) for n in ("red.webm", "blue.png", "long.wav")])
        one.wait_for_function("document.querySelectorAll('.card').length === 3")
        for n in ("red.webm", "blue.png"): one.click(f"[aria-label='Add {n} to the timeline']")
        one.evaluate("HC.app.project.name = 'Beach day'; HC.app.commit()")
        # Not signed in: it asks to join, then carries on.
        one.click("#to-cloud")
        one.fill("#join-name", "ann_films")
        one.fill("#join-pass", "a good password")
        one.check("#join-age")
        one.click("#join-go")
        one.wait_for_selector("#join-done", state="visible")
        one.click("#join-done [data-close]")
        one.wait_for_selector("#cloud-go:not([disabled])", state="visible")
        assert "250 MB" in one.inner_text("#cloud-text")
        one.screenshot(path=out / "c1-ask.png")
        assert fake.sql("select count(*) from storage.objects")[0][0] == 0  # nothing leaves before saying yes
        one.click("#cloud-go")
        one.wait_for_function("document.getElementById('saved').textContent === 'Saved to the cloud'", timeout=60000)
        assert fake.sql("select count(*) from storage.objects where bucket_id = 'projects'")[0][0] == 4  # the long one in two parts
        home(one)
        state(one, "Saved to the cloud")
        one.screenshot(path=out / "c2-home.png", full_page=True)

        # The other device, a phone: it is there after logging in, and opens with everything.
        c2, two = device((390, 780), is_mobile=True, has_touch=True)
        assert two.locator(".project").count() == 0
        login(two)
        state(two, "In your cloud")
        two.screenshot(path=out / "c3-phone.png", full_page=True)
        two.click(".project-open")
        opened(two, 2)
        assert two.evaluate("[HC.app.project.name, HC.app.project.media.length, HC.media.store.size]") == ["Beach day", 3, 3]
        size = two.evaluate("[...HC.media.store.values()].map((s) => s.file.size).sort((a, b) => b - a)[0]")
        assert size == (out / "long.wav").stat().st_size, size
        # A change there saves itself, uploading no files again, and turns up here.
        two.evaluate("HC.app.project.name = 'Beach day 2'; HC.app.project.clips.pop(); HC.app.commit()")
        two.wait_for_function("document.getElementById('saved').textContent === 'Saved to the cloud'")
        assert fake.sql("select count(*) from storage.objects where bucket_id = 'projects'")[0][0] == 4
        assert fake.sql("select name, version from public.projects") == [("Beach day 2", 2)]
        home(two)
        one.reload(); one.evaluate("HC.ready")
        state(one, "Newer version in the cloud")
        one.click(".project-open")
        opened(one, 1)
        assert one.evaluate("HC.app.project.name") == "Beach day 2"

        # Changed on both at once: nothing is lost, there are two projects.
        c2.set_offline(True)
        two.click(".project-open")
        opened(two, 1)
        two.evaluate("HC.app.project.name = 'From the phone'; HC.app.commit()")
        two.wait_for_timeout(700)
        home(two)
        state(two, "Waiting to save to the cloud")
        one.evaluate("HC.app.project.name = 'From the computer'; HC.app.commit()")
        one.wait_for_function("document.getElementById('saved').textContent === 'Saved to the cloud'")
        home(one)
        c2.set_offline(False)
        two.reload(); two.evaluate("HC.ready")
        state(two, "Newer version in the cloud")
        two.click(".project-open")
        opened(two, 1)
        assert two.evaluate("HC.app.project.name") == "From the computer"
        home(two)
        two.wait_for_function("document.querySelectorAll('.project').length === 2")
        names = two.locator(".project-open strong").all_inner_texts()
        assert sorted(names) == ["From the computer", "From the phone (from this device)"], names

        # Somebody else on this device doesn't see them. Taking one out frees the space and leaves it here.
        c3, other = device()
        other.evaluate("HC.cloud.join('bob', 'another password')")
        other.reload(); other.evaluate("HC.ready")
        other.wait_for_function("HC.social.me")
        other.wait_for_timeout(500)
        assert other.locator(".project").count() == 0
        path = fake.sql("select name from storage.objects where bucket_id = 'projects' limit 1")[0][0]
        assert "cut off" in other.evaluate("p => HC.cloud.get(p).then(() => 'read it', (e) => e.message)", path)
        one.reload(); one.evaluate("HC.ready")
        state(one, "Saved to the cloud")
        one.click(".project-cloud")
        one.wait_for_selector("#cloud-go", state="visible")
        one.click("#cloud-go")
        state(one, "Save to cloud")
        assert fake.sql("select count(*) from storage.objects where bucket_id = 'projects'")[0][0] == 0
        one.click(".project-open")
        opened(one, 1)
        home(one)

        # Too big for the space left says so and uploads nothing.
        fake.sql("create or replace function private.cloud_limit(u uuid) returns bigint language sql stable as 'select 1000::bigint'")
        one.click(".project-cloud")
        one.wait_for_selector("#cloud-go", state="visible")
        one.click("#cloud-go")
        one.wait_for_function("document.getElementById('cloud-error').textContent.includes('enough space')")
        assert fake.sql("select count(*) from storage.objects where bucket_id = 'projects'")[0][0] == 0
        for p in (one, two, other): assert not p.errors, p.errors
        assert two.evaluate("document.documentElement.scrollWidth") <= 390
        for c in (c1, c2, c3): c.close()
    print("all good")
finally:
    fake.close()
