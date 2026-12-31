"""A stand-in for Supabase, for tests: the real cloud/setup.sql on a real PostgreSQL, with small copies of the
sign-in, function-call and file-storage web addresses. Not for real use.

Needs PostgreSQL, psycopg2 and PyJWT.
"""
import glob, http.server, json, os, pathlib, re, shutil, subprocess, tempfile, threading, time, urllib.parse, uuid
import jwt, psycopg2, psycopg2.extras

ROOT = pathlib.Path(__file__).resolve().parent.parent
SECRET = "test-secret-test-secret-test-secret-1234"
KEY = "sb_publishable_test"
STUB = """
create role anon nologin; create role authenticated nologin;
create schema auth; create schema storage; create schema extensions;
create table auth.users (id uuid primary key default gen_random_uuid(), email text unique, encrypted_password text);
create table auth.sessions (id uuid primary key, user_id uuid references auth.users (id) on delete cascade);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub' $$;
""".replace("select nullif", "select (nullif").replace("->> 'sub' $$", "->> 'sub')::uuid $$") + """
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, created_at timestamptz default now(), metadata jsonb, unique (bucket_id, name));
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
grant usage on schema auth, storage, public, extensions to anon, authenticated;
grant all on storage.objects to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
"""


class Fake:
    def __init__(self):
        self.open = True  # False is Supabase with "Confirm email" left on
        self.dir = tempfile.mkdtemp()
        os.chmod(self.dir, 0o777)
        self.bin = sorted(glob.glob("/usr/lib/postgresql/*/bin"))[-1]
        pg = lambda *a: subprocess.run(["su", "postgres", "-c", " ".join(a)], check=True, capture_output=True)
        self.pg = pg
        pg(f"{self.bin}/initdb", "-D", f"{self.dir}/db", "-A", "trust")
        pg(f"{self.bin}/pg_ctl", "-D", f"{self.dir}/db", "-w", "-l", f"{self.dir}/log", "-o", f"'-k {self.dir} -c listen_addresses='", "start")
        self.db = psycopg2.connect(host=self.dir, user="postgres", dbname="postgres")
        self.db.autocommit = True
        self.lock = threading.Lock()
        self.files = {}
        self.refresh = {}
        with self.db.cursor() as c:
            c.execute(STUB)
            for _ in range(2):  # running it twice must be harmless
                c.execute((ROOT / "cloud/setup.sql").read_text())
        fake = self

        class H(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            def log_message(self, *a): pass
            def do_OPTIONS(self): self.reply(200, b"")
            def do_GET(self): fake.handle(self, "GET")
            def do_POST(self): fake.handle(self, "POST")
            def do_DELETE(self): fake.handle(self, "DELETE")
            def reply(self, code, body, kind="application/json", extra=()):
                if not isinstance(body, bytes): body = json.dumps(body, default=str).encode()
                self.send_response(code)
                for k, v in [("Content-Type", kind), ("Content-Length", str(len(body))), ("Access-Control-Allow-Origin", "*"),
                             ("Access-Control-Allow-Headers", "*, authorization, apikey, content-type"), ("Access-Control-Allow-Methods", "*"), *extra]:
                    self.send_header(k, v)
                self.end_headers()
                try: self.wfile.write(body)
                except (BrokenPipeError, ConnectionResetError): pass

        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f"http://localhost:{self.server.server_port}"

    def close(self):
        self.server.shutdown()
        self.db.close()
        self.pg(f"{self.bin}/pg_ctl", "-D", f"{self.dir}/db", "-m", "immediate", "stop")
        shutil.rmtree(self.dir, ignore_errors=True)

    def sql(self, q, *a):
        with self.lock, self.db.cursor() as c:
            c.execute(q, a)
            return c.fetchall() if c.description else None

    def as_user(self, uid, q, *a):
        """Runs one statement with exactly the rights that person has."""
        with self.lock, self.db.cursor() as c:
            c.execute("begin")
            try:
                c.execute("select set_config('request.jwt.claims', %s, true)", [json.dumps({"sub": uid}) if uid else ""])
                c.execute("set local role " + ("authenticated" if uid else "anon"))
                c.execute(q, a)
                r = c.fetchall() if c.description else c.rowcount
                c.execute("commit")
                return r
            except Exception:
                c.execute("rollback")
                raise

    def session(self, uid):
        r = uuid.uuid4().hex
        self.refresh[r] = uid
        return {"access_token": jwt.encode({"sub": uid, "exp": time.time() + 3600}, SECRET), "refresh_token": r, "expires_in": 3600, "user": {"id": uid}}

    def handle(self, h, method):
        body = h.rfile.read(int(h.headers.get("Content-Length") or 0))
        u = urllib.parse.urlparse(h.path)
        q = dict(urllib.parse.parse_qsl(u.query))
        path = urllib.parse.unquote(u.path)
        uid = None
        m = re.match(r"Bearer (.+)", h.headers.get("Authorization") or "")
        if m:
            try: uid = jwt.decode(m.group(1), SECRET, algorithms=["HS256"])["sub"]
            except jwt.PyJWTError: return h.reply(401, {"message": "JWT expired"})
        if path.startswith("/storage/v1/object/public/"):
            f = self.files.get(path[len("/storage/v1/object/public/"):])
            if not f: return h.reply(404, {"message": "not found"})
            r = re.match(r"bytes=(\d+)-(\d*)", h.headers.get("Range") or "")
            if r:
                a, b = int(r.group(1)), int(r.group(2) or len(f[0]) - 1)
                return h.reply(206, f[0][a:b + 1], f[1], [("Content-Range", f"bytes {a}-{b}/{len(f[0])}"), ("Accept-Ranges", "bytes")])
            return h.reply(200, f[0], f[1], [("Accept-Ranges", "bytes")])
        if h.headers.get("apikey") != KEY: return h.reply(401, {"message": "No API key found in request"})
        if path == "/auth/v1/settings": return h.reply(200, {"mailer_autoconfirm": self.open, "disable_signup": False})
        if path == "/auth/v1/signup":
            d = json.loads(body)
            if len(d["password"]) < 6: return h.reply(422, {"msg": "Password should be at least 6 characters", "error_code": "weak_password"})
            if self.sql("select 1 from auth.users where email = %s", d["email"].lower()):
                return h.reply(422, {"msg": "User already registered", "error_code": "user_already_exists"})
            i = self.sql("insert into auth.users (email, encrypted_password) values (%s, extensions.crypt(%s, extensions.gen_salt('bf', 4))) returning id", d["email"].lower(), d["password"])[0][0]
            return h.reply(200, self.session(str(i)))
        if path == "/auth/v1/token":
            d = json.loads(body)
            if q["grant_type"] == "refresh_token":
                i = self.refresh.pop(d["refresh_token"], None)
                return h.reply(200, self.session(i)) if i else h.reply(400, {"msg": "Invalid Refresh Token", "error_code": "refresh_token_not_found"})
            r = self.sql("select id from auth.users where email = %s and encrypted_password = extensions.crypt(%s, encrypted_password)", d["email"].lower(), d["password"])
            return h.reply(200, self.session(str(r[0][0]))) if r else h.reply(400, {"msg": "Invalid login credentials", "error_code": "invalid_credentials"})
        if path == "/auth/v1/logout": return h.reply(204, b"")
        if path.startswith("/rest/v1/rpc/"):
            fn = path.rsplit("/", 1)[1]
            args = json.loads(body or b"{}")
            assert re.fullmatch(r"[a-z_]+", fn) and all(re.fullmatch(r"[a-z_]+", k) for k in args)
            try:
                r = self.as_user(uid, f"select public.{fn}({', '.join(f'{k} => %s' for k in args)})", *(json.dumps(v) if isinstance(v, (dict, list)) else v for v in args.values()))
                v = r[0][0] if r else None
                return h.reply(204, b"") if v == "" else h.reply(200, v if v is not None else None)
            except psycopg2.Error as e:
                if (e.pgcode or '').startswith('PT'): return h.reply(int(e.pgcode[2:]), {"code": e.pgcode, "message": e.diag.message_primary})
                code = 401 if e.pgcode == "42501" else 400
                return h.reply(code, {"code": e.pgcode, "message": e.diag.message_primary})
        if path.startswith("/storage/v1/object/"):
            bucket, name = path[len("/storage/v1/object/"):].split("/", 1)
            try:
                if method == "POST":
                    lim, kinds = self.sql("select file_size_limit, allowed_mime_types from storage.buckets where id = %s", bucket)[0]
                    if len(body) > lim: return h.reply(413, {"message": "The object exceeded the maximum allowed size"})
                    if h.headers["Content-Type"] not in kinds: return h.reply(415, {"message": "mime type not supported"})
                    self.as_user(uid, "insert into storage.objects (bucket_id, name) values (%s, %s)", bucket, name)
                    self.sql("update storage.objects set metadata = jsonb_build_object('size', %s) where bucket_id = %s and name = %s", len(body), bucket, name)
                    self.files[f"{bucket}/{name}"] = (body, h.headers["Content-Type"])
                    return h.reply(200, {"Key": name})
                if method == "GET":  # a private file, for its owner
                    bucket, name = name.split("/", 1)
                    if not self.as_user(uid, "select 1 from storage.objects where bucket_id = %s and name = %s", bucket, name): return h.reply(400, {"message": "Object not found"})
                    return h.reply(200, *self.files[f"{bucket}/{name}"])
                if self.as_user(uid, "delete from storage.objects where bucket_id = %s and name = %s", bucket, name): self.files.pop(f"{bucket}/{name}", None)
                return h.reply(200, {})
            except psycopg2.Error as e:
                return h.reply(403, {"message": e.diag.message_primary})
        h.reply(404, {"message": "?"})
