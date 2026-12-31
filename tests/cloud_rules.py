"""Checks cloud/setup.sql on a real PostgreSQL: what works, and what people must not be able to do."""
import psycopg2
from fake_supabase import Fake, ROOT

f = Fake()
try:
    def join(name, code="recovery-code-that-is-long"):
        i = str(f.sql("insert into auth.users (email, encrypted_password) values (%s, extensions.crypt('password1', extensions.gen_salt('bf', 4))) returning id", name + "@x.supabase.co")[0][0])
        f.as_user(i, "select public.start_profile(%s)", code)
        return i

    def call(who, q, *a):
        return f.as_user(who, "select public." + q, *a)[0][0]

    def refused(who, q, *a, text=None):
        try: f.as_user(who, q, *a)
        except psycopg2.Error as e:
            assert text is None or text in str(e), e
            return
        raise AssertionError("allowed: " + q)

    def post(who, n, caption="hi"):
        for x in ("mp4", "jpg"): f.as_user(who, "insert into storage.objects (bucket_id, name) values ('clips', %s)", f"{who}/{n}.{x}")
        return call(who, "post_clip(%s, %s, %s, 1920, 1080, 5)", caption, f"{who}/{n}.mp4", f"{who}/{n}.jpg")["id"]

    ann, bob, cat, dan, eve = (join(n) for n in ("ann", "bob", "cat", "dan", "eve"))

    # Nobody reaches the tables directly, signed in or not.
    for who in (None, ann):
        for t in ("profiles", "clips", "follows", "blocks", "reports", "projects"):
            refused(who, f"select * from public.{t}")
        refused(who, "select * from private.recovery")
        refused(who, "select * from auth.users")
        refused(who, "select private.me()")
    refused(ann, "update public.profiles set staff = true")
    refused(None, "select public.me()")
    refused(None, "select public.set_follow('bob', true)")

    # Names
    assert call(None, "name_free('zed')") and not call(None, "name_free('ANN')") and not call(None, "name_free('admin')") and not call(None, "name_free('a b')")
    taken = str(f.sql("insert into auth.users (email) values ('support@x') returning id")[0][0])
    refused(taken, "select public.start_profile('recovery-code-that-is-long')", text="taken")
    refused(taken, "select public.set_follow('ann', true)", text="log in")  # no profile yet

    # Followers
    assert call(ann, "set_follow('bob', true)")["followers"] == 1
    assert call(ann, "set_follow('bob', true)")["followers"] == 1  # twice changes nothing
    call(cat, "set_follow('bob', true)")
    p = call(None, "profile('bob')")
    assert (p["followers"], p["following"], p["followed"]) == (2, 0, False)
    assert [x["username"] for x in call(None, "people('bob', 'followers')")] == ["cat", "ann"]
    assert [x["username"] for x in call(None, "people('ann', 'following')")] == ["bob"]
    refused(ann, "select public.set_follow('ann', true)", text="yourself")
    assert call(cat, "set_follow('bob', false)")["followers"] == 1

    # Clips
    refused(ann, "insert into storage.objects (bucket_id, name) values ('clips', %s)", bob + "/x.mp4")
    refused(None, "insert into storage.objects (bucket_id, name) values ('clips', 'x.mp4')")
    refused(ann, "select public.post_clip('', %s, %s, 100, 100, 1)", ann + "/no.mp4", ann + "/no.jpg", text="uploading")
    b1 = post(bob, "1", "Bob's first")
    refused(ann, "select public.post_clip('', %s, %s, 100, 100, 1)", bob + "/1.mp4", bob + "/1.jpg", text="not yours")
    c1 = post(cat, "1")
    assert [x["username"] for x in call(None, "feed('new')")] == ["cat", "bob"]
    assert [x["username"] for x in call(ann, "feed('following')")] == ["bob"]
    assert call(ann, "feed('by', 'bob')")[0]["following"] is True
    assert call(None, "feed('new', null, %s)", call(None, "clip(%s)", c1)["created"])[0]["id"] == b1
    refused(ann, "select public.delete_clip(%s)", b1, text="not found")
    assert f.as_user(ann, "delete from storage.objects") == 0
    call(bob, "delete_clip(%s)", b1)
    assert call(None, "clip(%s)", b1) is None

    # Blocking hides both from each other and undoes follows
    b2 = post(bob, "2")
    call(bob, "set_block('ann', true)")
    assert call(ann, "profile('bob')") is None and call(ann, "clip(%s)", b2) is None and call(bob, "profile('ann')")["blocked"]
    refused(ann, "select public.set_follow('bob', true)")
    assert call(None, "profile('bob')")["followers"] == 0
    call(bob, "set_block('ann', false)")

    # Three people reporting hides a clip; staff can put it back, and it stays back
    call(ann, "report(%s, null, 'spam')", b2)
    call(ann, "report(%s, null, 'spam again')", b2)
    call(cat, "report(%s, null, 'bad')", b2)
    assert call(None, "clip(%s)", b2)
    call(dan, "report(%s, null, 'bad')", b2)
    assert call(None, "clip(%s)", b2) is None and call(bob, "clip(%s)", b2)["hidden"]
    refused(ann, "select public.reports_open()", text="Staff")
    refused(ann, "select public.judge(%s, null, true)", b2, text="Staff")
    f.sql("update public.profiles set staff = true where username = 'dan'")
    assert call(dan, "reports_open()")[0]["count"] == 3
    call(dan, "judge(%s, null, true)", b2)
    call(eve, "report(%s, null, 'bad')", b2)
    assert call(None, "clip(%s)", b2) and len(call(dan, "reports_open()")) == 1

    # Projects: private to their owner, never overwritten by an older copy, and within the space allowed
    def put(who, name, size=1000):
        f.as_user(who, "insert into storage.objects (bucket_id, name) values ('projects', %s)", name)
        f.sql("update storage.objects set metadata = jsonb_build_object('size', %s) where name = %s", size, name)
    def save(who, id, version, files='[]', name="Trip"):
        return call(who, "cloud_save(%s, %s, '{}', '', %s, 3, %s)", id, name, files, version)
    one = lambda i, parts=1: '[{"id": "%s", "parts": %d}]' % (i, parts)
    refused(None, "select public.cloud_projects()")
    refused(ann, "insert into storage.objects (bucket_id, name) values ('projects', %s)", bob + "/m1/0")
    refused(ann, "select public.cloud_save('ptrip1', 'Trip', '{}', '', %s, 3, 0)", one("m1"), text="uploading")
    put(ann, ann + "/m1/0"); put(ann, ann + "/m1/1"); put(ann, ann + "/m2/0")
    assert save(ann, "ptrip1", 0, one("m1", 2)) == 1 and save(ann, "ptrip1", 1, one("m1", 2)) == 2
    refused(ann, "select public.cloud_save('ptrip1', 'Trip', '{}', '', '[]', 3, 1)", text="another device")
    refused(ann, "select public.cloud_save('pgone1', 'Trip', '{}', '', '[]', 3, 4)", text="taken out")
    refused(ann, "select public.cloud_save('../x', 'Trip', '{}', '', '[]', 3, 0)")
    assert [x["version"] for x in call(ann, "cloud_projects()")] == [2] and call(bob, "cloud_projects()") == [] and call(bob, "cloud_project('ptrip1')") is None
    assert f.as_user(bob, "select * from storage.objects where bucket_id = 'projects'") == [] and f.as_user(bob, "delete from storage.objects where bucket_id = 'projects'") == 0
    assert save(bob, "ptrip1", 0) == 1 and call(ann, "cloud_project('ptrip1')")["version"] == 2  # the same id is a different project
    save(ann, "ptrip2", 0, one("m1", 2))
    assert call(ann, "cloud_remove('ptrip1')") == []  # the other project still uses its file
    assert sorted(call(ann, "cloud_remove('ptrip2')")) == [ann + "/m1/0", ann + "/m1/1"]
    assert call(ann, "cloud_spare(0)") == []  # too new: it may still be uploading
    f.sql("update storage.objects set created_at = now() - interval '2 days'")
    assert len(call(ann, "cloud_spare()")) == 3
    assert call(ann, "cloud_space()") == {"used": 3000, "limit": 250 * 1048576}
    put(ann, ann + "/m3/0", 250 * 1048576)
    refused(ann, "insert into storage.objects (bucket_id, name) values ('projects', %s)", ann + "/m4/0")
    put(bob, bob + "/m4/0")  # one person's full cloud doesn't stop another

    # Forgotten password
    assert call(None, "recover('ann', 'wrong-code-wrong-code-wrong', 'newpassword')") is False
    refused(None, "select public.recover('ann', 'recovery-code-that-is-long', 'short')", text="8 characters")
    assert call(None, "recover('Ann', 'recovery-code-that-is-long', 'newpassword')") is True
    assert f.sql("select encrypted_password = extensions.crypt('newpassword', encrypted_password) from auth.users where id = %s", ann)[0][0]

    # Profiles, and leaving
    assert call(ann, "save_profile('Ann B', 'I make films', '')")["name"] == "Ann B"
    refused(ann, "select public.save_profile('Ann', '', %s)", bob + "/face.jpg", text="not yours")
    refused(ann, "select public.save_profile(%s, '', '')", "x" * 41)
    call(cat, "delete_account()")
    assert call(None, "profile('cat')") is None and call(None, "clip(%s)", c1) is None
    # It must refuse to run over somebody else's app
    f.sql("create table public.other_app (id int)")
    try: f.db.cursor().execute((ROOT / 'cloud/setup.sql').read_text())
    except psycopg2.Error as e: assert 'another app' in str(e), e
    else: raise AssertionError('ran over another app')
    print("all good")
finally:
    f.close()
