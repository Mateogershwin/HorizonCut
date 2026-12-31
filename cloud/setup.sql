-- HorizonCut: accounts, profiles, clips and followers, for Supabase.
-- Run once in the SQL editor of a new project. Safe to run again after an update.
--
-- Nobody can read or write the tables directly: everything goes through the functions below, which
-- check who is asking. People sign up with a username and password. No email address is ever asked for.
-- Behind the scenes Supabase wants something email-shaped, so the app makes "<username>@<this project>".

-- Use a project of its own. This locks every table and function in "public", which would break another app sharing it.
do $$ begin
  if exists (select 1 from pg_tables where schemaname = 'public' and tablename not in ('profiles', 'clips', 'follows', 'blocks', 'reports'))
    or (to_regclass('public.profiles') is not null and to_regclass('private.recovery') is null) then
    raise exception 'This project already has another app in it. Make a new, empty Supabase project for HorizonCut.';
  end if;
end $$;

create extension if not exists pgcrypto with schema extensions;
create schema if not exists private; -- not reachable from the app

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_]{3,20}$'),
  name text not null check (char_length(name) between 1 and 40),
  bio text not null default '' check (char_length(bio) <= 200),
  avatar text not null default '',
  staff boolean not null default false, -- may look at reports and take clips down
  created_at timestamptz not null default now()
);
create table if not exists public.clips (
  id uuid primary key default gen_random_uuid(),
  author uuid not null references public.profiles (id) on delete cascade,
  caption text not null default '' check (char_length(caption) <= 200),
  video text not null unique,
  thumb text not null,
  w int not null check (w between 16 and 8000),
  h int not null check (h between 16 and 8000),
  seconds real not null check (seconds > 0 and seconds <= 3600),
  hidden boolean not null default false,
  cleared boolean not null default false, -- staff looked at the reports and kept it
  created_at timestamptz not null default now()
);
create index if not exists clips_new on public.clips (created_at desc);
create index if not exists clips_by on public.clips (author, created_at desc);
create table if not exists public.follows (
  follower uuid not null references public.profiles (id) on delete cascade,
  followed uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower, followed),
  check (follower <> followed)
);
create index if not exists follows_of on public.follows (followed);
create table if not exists public.blocks (
  blocker uuid not null references public.profiles (id) on delete cascade,
  blocked uuid not null references public.profiles (id) on delete cascade,
  primary key (blocker, blocked)
);
create table if not exists public.reports (
  id bigint generated always as identity primary key,
  reporter uuid not null references public.profiles (id) on delete cascade,
  clip uuid references public.clips (id) on delete cascade,
  profile uuid references public.profiles (id) on delete cascade,
  reason text not null check (char_length(reason) between 1 and 500),
  done boolean not null default false,
  created_at timestamptz not null default now(),
  check ((clip is null) <> (profile is null)),
  unique (reporter, clip),
  unique (reporter, profile)
);
create table if not exists private.recovery (
  id uuid primary key references auth.users (id) on delete cascade,
  code text not null
);

-- Locked: row level security on, and no policy that lets anyone in.
alter table public.profiles enable row level security;
alter table public.clips enable row level security;
alter table public.follows enable row level security;
alter table public.blocks enable row level security;
alter table public.reports enable row level security;

/* ---------- Helpers, not callable from the app ---------- */
create or replace function private.me() returns uuid language plpgsql stable security definer set search_path = '' as $$
declare u uuid := auth.uid();
begin
  if u is null or not exists (select 1 from public.profiles where id = u) then
    raise exception 'Please log in first.' using errcode = 'P0001';
  end if;
  return u;
end $$;

create or replace function private.apart(a uuid, b uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.blocks where (blocker = a and blocked = b) or (blocker = b and blocked = a));
$$;

create or replace function private.clip_json(c public.clips) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'caption', c.caption, 'video', c.video, 'thumb', c.thumb, 'w', c.w, 'h', c.h,
    'seconds', c.seconds, 'created', c.created_at, 'hidden', c.hidden, 'mine', c.author = auth.uid(),
    'username', p.username, 'name', p.name, 'avatar', p.avatar,
    'following', exists (select 1 from public.follows f where f.follower = auth.uid() and f.followed = c.author))
  from public.profiles p where p.id = c.author;
$$;

/* ---------- Accounts ---------- */
create or replace function public.name_free(p_username text) returns boolean language sql stable security definer set search_path = '' as $$
  select lower(p_username) ~ '^[a-z0-9_]{3,20}$'
    and lower(p_username) not in ('admin', 'administrator', 'horizoncut', 'support', 'staff', 'moderator', 'help', 'official')
    and not exists (select 1 from public.profiles where username = lower(p_username));
$$;

-- Called straight after signing up. The username comes from the account itself, so it can't be faked.
create or replace function public.start_profile(p_recovery text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid(); n text;
begin
  if u is null then raise exception 'Please log in first.'; end if;
  if not exists (select 1 from public.profiles where id = u) then
    select lower(split_part(email, '@', 1)) into n from auth.users where id = u;
    if not public.name_free(n) then raise exception 'That username is taken.'; end if;
    if char_length(p_recovery) < 20 then raise exception 'The recovery code is too short.'; end if;
    insert into public.profiles (id, username, name) values (u, n, n);
    insert into private.recovery (id, code) values (u, extensions.crypt(p_recovery, extensions.gen_salt('bf')))
      on conflict (id) do update set code = excluded.code;
  end if;
  return public.me();
end $$;

create or replace function public.me() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('username', username, 'name', name, 'bio', bio, 'avatar', avatar, 'staff', staff, 'id', id)
  from public.profiles where id = auth.uid();
$$;

create or replace function public.save_profile(p_name text, p_bio text, p_avatar text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := private.me();
begin
  if p_avatar <> '' and p_avatar not like u::text || '/%' then raise exception 'That picture is not yours.'; end if;
  update public.profiles set name = trim(p_name), bio = trim(p_bio), avatar = p_avatar where id = u;
  return public.me();
end $$;

-- A forgotten password, reset with the code shown at sign up. The code changes nothing else and is long enough not to be guessed.
create or replace function public.recover(p_username text, p_recovery text, p_password text) returns boolean language plpgsql security definer set search_path = '' as $$
declare u uuid;
begin
  if char_length(p_password) < 8 then raise exception 'Use at least 8 characters for the password.'; end if;
  select p.id into u from public.profiles p join private.recovery r on r.id = p.id
    where p.username = lower(p_username) and r.code = extensions.crypt(p_recovery, r.code);
  if u is null then perform pg_sleep(0.5); return false; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')) where id = u;
  delete from auth.sessions where user_id = u; -- log out everywhere else
  return true;
end $$;

create or replace function public.delete_account() returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Please log in first.'; end if;
  delete from auth.users where id = auth.uid();
end $$;

/* ---------- Profiles and followers ---------- */
create or replace function public.profile(p_username text) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('username', p.username, 'name', p.name, 'bio', p.bio, 'avatar', p.avatar, 'mine', p.id = auth.uid(),
    'followers', (select count(*) from public.follows where followed = p.id),
    'following', (select count(*) from public.follows where follower = p.id),
    'clips', (select count(*) from public.clips where author = p.id and not hidden),
    'followed', exists (select 1 from public.follows where follower = auth.uid() and followed = p.id),
    'blocked', exists (select 1 from public.blocks where blocker = auth.uid() and blocked = p.id))
  from public.profiles p
  where p.username = lower(p_username)
    and not exists (select 1 from public.blocks where blocker = p.id and blocked = auth.uid());
$$;

create or replace function public.set_follow(p_username text, p_on boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := private.me(); o uuid;
begin
  select id into o from public.profiles where username = lower(p_username);
  if o is null then raise exception 'That person was not found.'; end if;
  if o = u then raise exception 'You can''t follow yourself.'; end if;
  if p_on then
    if private.apart(u, o) then raise exception 'You can''t follow this person.'; end if;
    if (select count(*) from public.follows where follower = u and created_at > now() - interval '1 day') >= 300 then
      raise exception 'That''s a lot of follows for one day. Try again tomorrow.';
    end if;
    insert into public.follows (follower, followed) values (u, o) on conflict do nothing;
  else
    delete from public.follows where follower = u and followed = o;
  end if;
  return public.profile(p_username);
end $$;

create or replace function public.people(p_username text, p_kind text) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x.j order by x.at desc), '[]') from (
    select jsonb_build_object('username', q.username, 'name', q.name, 'avatar', q.avatar) j, f.created_at at
    from public.profiles p
    join public.follows f on (case when p_kind = 'followers' then f.followed else f.follower end) = p.id
    join public.profiles q on q.id = (case when p_kind = 'followers' then f.follower else f.followed end)
    where p.username = lower(p_username)
    order by f.created_at desc limit 200
  ) x;
$$;

create or replace function public.set_block(p_username text, p_on boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := private.me(); o uuid;
begin
  select id into o from public.profiles where username = lower(p_username);
  if o is null or o = u then raise exception 'That person was not found.'; end if;
  if p_on then
    insert into public.blocks values (u, o) on conflict do nothing;
    delete from public.follows where (follower = u and followed = o) or (follower = o and followed = u);
  else
    delete from public.blocks where blocker = u and blocked = o;
  end if;
  return public.profile(p_username);
end $$;

/* ---------- Clips ---------- */
create or replace function public.post_clip(p_caption text, p_video text, p_thumb text, p_w int, p_h int, p_seconds real) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := private.me(); c public.clips;
begin
  if p_video not like u::text || '/%' or p_thumb not like u::text || '/%' then raise exception 'That video is not yours.'; end if;
  if (select count(*) from storage.objects where bucket_id = 'clips' and name in (p_video, p_thumb)) < 2 then
    raise exception 'The video did not finish uploading.';
  end if;
  if (select count(*) from public.clips where author = u and created_at > now() - interval '1 day') >= 20 then
    raise exception 'You can post 20 clips a day. Try again tomorrow.';
  end if;
  insert into public.clips (author, caption, video, thumb, w, h, seconds)
    values (u, trim(p_caption), p_video, p_thumb, p_w, p_h, p_seconds) returning * into c;
  return private.clip_json(c);
end $$;

-- p_kind: 'new' for everyone, 'following' for people you follow, 'by' for one person.
create or replace function public.feed(p_kind text, p_username text default null, p_before timestamptz default null) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(private.clip_json(c) order by c.created_at desc), '[]') from (
    select c.* from public.clips c join public.profiles p on p.id = c.author
    where (not c.hidden or c.author = auth.uid())
      and (p_before is null or c.created_at < p_before)
      and not private.apart(auth.uid(), c.author)
      and case p_kind
        when 'by' then p.username = lower(p_username)
        when 'following' then exists (select 1 from public.follows f where f.follower = auth.uid() and f.followed = c.author)
        else not c.hidden end
    order by c.created_at desc limit 24
  ) c;
$$;

create or replace function public.clip(p_id uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select private.clip_json(c) from public.clips c
  where c.id = p_id and (not c.hidden or c.author = auth.uid()) and not private.apart(auth.uid(), c.author);
$$;

create or replace function public.delete_clip(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.clips where id = p_id and author = private.me();
  if not found then raise exception 'That clip was not found.'; end if;
end $$;

/* ---------- Keeping it safe ---------- */
-- Three different people reporting a clip hides it until staff have looked.
create or replace function public.report(p_clip uuid, p_username text, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := private.me(); o uuid;
begin
  if p_clip is null then select id into o from public.profiles where username = lower(p_username); end if;
  if p_clip is null and o is null then raise exception 'That was not found.'; end if;
  insert into public.reports (reporter, clip, profile, reason) values (u, p_clip, o, trim(p_reason)) on conflict do nothing;
  if p_clip is not null and (select count(*) from public.reports where clip = p_clip and not done) >= 3 then
    update public.clips set hidden = true where id = p_clip and not cleared;
  end if;
end $$;

create or replace function public.reports_open() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and staff) then raise exception 'Staff only.'; end if;
  return (select coalesce(jsonb_agg(x.j), '[]') from (
    select jsonb_build_object('clip', (select private.clip_json(c) from public.clips c where c.id = r.clip),
      'username', (select username from public.profiles where id = r.profile), 'reasons', jsonb_agg(r.reason), 'count', count(*)) j
    from public.reports r where not r.done group by r.clip, r.profile order by count(*) desc, min(r.created_at) limit 100) x);
end $$;

create or replace function public.judge(p_clip uuid, p_username text, p_keep boolean) returns void language plpgsql security definer set search_path = '' as $$
declare o uuid;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and staff) then raise exception 'Staff only.'; end if;
  if p_clip is not null then
    update public.clips set hidden = not p_keep, cleared = p_keep where id = p_clip;
    update public.reports set done = true where clip = p_clip;
  else
    select id into o from public.profiles where username = lower(p_username);
    update public.reports set done = true where profile = o;
    if not p_keep then delete from auth.users where id = o; end if; -- closes the account
  end if;
end $$;

/* ---------- Who may call what ---------- */
revoke all on schema private from public, anon, authenticated;
revoke all on all tables in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function public.name_free(text), public.profile(text), public.people(text, text), public.clip(uuid),
  public.feed(text, text, timestamptz), public.recover(text, text, text) to anon, authenticated;
grant execute on function public.start_profile(text), public.me(), public.save_profile(text, text, text), public.delete_account(),
  public.set_follow(text, boolean), public.set_block(text, boolean), public.post_clip(text, text, text, int, int, real),
  public.delete_clip(uuid), public.report(uuid, text, text), public.reports_open(), public.judge(uuid, text, boolean) to authenticated;

/* ---------- Video files ---------- */
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('clips', 'clips', true, 52428800, array['video/mp4', 'image/jpeg'])
  on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "clips: add your own" on storage.objects;
drop policy if exists "clips: see your own" on storage.objects;
drop policy if exists "clips: remove your own" on storage.objects;
create policy "clips: add your own" on storage.objects for insert to authenticated
  with check (bucket_id = 'clips' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "clips: see your own" on storage.objects for select to authenticated
  using (bucket_id = 'clips' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "clips: remove your own" on storage.objects for delete to authenticated
  using (bucket_id = 'clips' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- To see reports, make yourself staff (use your own username):
--   update public.profiles set staff = true where username = 'yourname';
