-- Online checklist: tables, access rules, schedule and photo storage.
-- Paste into Supabase > SQL Editor and run. Safe to run again after changes.

-- ---------- tables ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  name text,
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);
create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  tz text not null default 'Asia/Taipei'
    check (tz in ('Asia/Taipei', 'Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura')),
  created_at timestamptz not null default now()
);
create table if not exists public.group_members (
  group_id uuid references public.groups(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete cascade,
  primary key (group_id, user_id)
);
create table if not exists public.templates (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  title text not null,
  items jsonb not null,
  freq text not null check (freq in ('once', 'daily', 'weekly', 'interval', 'monthly')),
  weekdays int[] not null default '{}',           -- 0 = Sunday
  every_n int not null default 1 check (every_n between 1 and 365),
  month_day int not null default 1 check (month_day between 1 and 31),
  start_date date not null,
  end_date date,
  photo_days int not null default 7 check (photo_days in (3, 7, 14, 30)),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
-- Each checklist keeps its own copy of the items, so later edits never alter old records.
create table if not exists public.checklists (
  id uuid primary key default gen_random_uuid(),
  template_id uuid references public.templates(id) on delete set null,
  group_id uuid not null references public.groups(id) on delete cascade,
  title text not null,
  due_date date not null,
  items jsonb not null,
  photo_days int not null,
  created_at timestamptz not null default now(),
  unique (template_id, due_date)
);
create table if not exists public.entries (
  checklist_id uuid references public.checklists(id) on delete cascade,
  item_id text,
  value text,
  note text,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (checklist_id, item_id)
);
create table if not exists public.photos (
  id uuid primary key default gen_random_uuid(),
  checklist_id uuid not null references public.checklists(id) on delete cascade,
  item_id text not null,
  path text not null unique,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now(),
  purged boolean not null default false
);
create index if not exists checklists_due on public.checklists (due_date);
create index if not exists photos_checklist on public.photos (checklist_id);
create index if not exists members_user on public.group_members (user_id);

-- ---------- signed-in list ----------
create or replace function public.on_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, name)
  values (new.id, coalesce(new.email, ''), coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'))
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_new_user on auth.users;
create trigger on_new_user after insert on auth.users for each row execute function public.on_new_user();
insert into public.profiles (id, email, name)
select id, coalesce(email, ''), coalesce(raw_user_meta_data ->> 'full_name', raw_user_meta_data ->> 'name')
from auth.users on conflict (id) do nothing;

-- ---------- helpers for the access rules ----------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = (select auth.uid()) and is_admin)
$$;
create or replace function public.can_see_group(gid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin() or exists (
    select 1 from public.group_members where group_id = gid and user_id = (select auth.uid()))
$$;
create or replace function public.can_see_checklist(cid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.checklists c where c.id = cid and public.can_see_group(c.group_id))
$$;
create or replace function public.shares_group(uid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.group_members a join public.group_members b using (group_id)
    where a.user_id = (select auth.uid()) and b.user_id = uid)
$$;

-- ---------- server-side stamps (the browser cannot fake these) ----------
create or replace function public.stamp_entry() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is not null then new.updated_by := auth.uid(); new.updated_at := now(); end if;
  return new;
end $$;
drop trigger if exists stamp_entry on public.entries;
create trigger stamp_entry before insert or update on public.entries
  for each row execute function public.stamp_entry();

create or replace function public.stamp_photo() returns trigger
language plpgsql security definer set search_path = '' as $$
declare keep int;
begin
  if new.path not like new.checklist_id::text || '/%' then raise exception 'bad photo path'; end if;
  select photo_days into keep from public.checklists where id = new.checklist_id;
  new.created_by := auth.uid();
  new.created_at := now();
  new.expires_at := now() + make_interval(days => keep);
  new.purged := false;
  return new;
end $$;
drop trigger if exists stamp_photo on public.photos;
create trigger stamp_photo before insert on public.photos
  for each row execute function public.stamp_photo();

-- ---------- recurring checklists ----------
-- Keep in step with Util.isDue() in js/util.js.
create or replace function public.is_due(t public.templates, d date) returns boolean
language sql stable set search_path = '' as $$
  select t.active and d >= t.start_date and (t.end_date is null or d <= t.end_date) and case t.freq
    when 'daily' then true
    when 'weekly' then extract(dow from d)::int = any (t.weekdays)
    when 'interval' then (d - t.start_date) % t.every_n = 0
    when 'monthly' then extract(day from d)::int = least(t.month_day,
      extract(day from date_trunc('month', d::timestamp) + interval '1 month - 1 day')::int)
    else false end
$$;
create or replace function public.generate_checklists() returns void
language sql security definer set search_path = '' as $$
  insert into public.checklists (template_id, group_id, title, due_date, items, photo_days)
  select t.id, t.group_id, t.title, case when t.freq = 'once' then t.start_date else x.today end, t.items, t.photo_days
  from public.templates t
  join public.groups g on g.id = t.group_id
  cross join lateral (select (now() at time zone g.tz)::date as today) x
  where (t.freq = 'once' and t.active and t.start_date <= x.today) or public.is_due(t, x.today)
  on conflict (template_id, due_date) do nothing
$$;

-- Marks photos as expired once their file is really gone.
create or replace function public.mark_purged(ids uuid[]) returns void
language sql security definer set search_path = '' as $$
  update public.photos p set purged = true
  where p.id = any (ids) and p.expires_at <= now() and public.can_see_checklist(p.checklist_id)
    and not exists (select 1 from storage.objects o where o.bucket_id = 'photos' and o.name = p.path)
$$;

-- ---------- permissions ----------
revoke all on public.profiles, public.groups, public.group_members, public.templates,
  public.checklists, public.entries, public.photos from anon;
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.profiles, public.groups, public.group_members, public.templates,
  public.checklists, public.entries, public.photos to authenticated;
revoke execute on function public.generate_checklists(), public.mark_purged(uuid[]), public.is_admin(),
  public.can_see_group(uuid), public.can_see_checklist(uuid), public.shares_group(uuid) from public, anon;
grant execute on function public.generate_checklists(), public.mark_purged(uuid[]), public.is_admin(),
  public.can_see_group(uuid), public.can_see_checklist(uuid), public.shares_group(uuid) to authenticated;

do $$
declare r record; tb text;
begin
  foreach tb in array array['profiles', 'groups', 'group_members', 'templates', 'checklists', 'entries', 'photos'] loop
    execute format('alter table public.%I enable row level security', tb);
    for r in select policyname from pg_policies where schemaname = 'public' and tablename = tb loop
      execute format('drop policy %I on public.%I', r.policyname, tb);
    end loop;
    begin
      execute format('alter publication supabase_realtime add table public.%I', tb); -- live updates
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- People: admins see everyone; others see themselves and their group mates.
create policy "see people" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or public.is_admin() or public.shares_group(id));
-- Admins can change others but not themselves, so there is always one admin left.
create policy "admin edits people" on public.profiles for update to authenticated
  using (public.is_admin() and id <> (select auth.uid())) with check (public.is_admin());

create policy "see groups" on public.groups for select to authenticated using (public.can_see_group(id));
create policy "admin groups" on public.groups for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "see members" on public.group_members for select to authenticated using (public.can_see_group(group_id));
create policy "admin members" on public.group_members for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "see templates" on public.templates for select to authenticated using (public.can_see_group(group_id));
create policy "admin templates" on public.templates for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "see checklists" on public.checklists for select to authenticated using (public.can_see_group(group_id));
create policy "admin checklists" on public.checklists for update to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "see entries" on public.entries for select to authenticated using (public.can_see_checklist(checklist_id));
create policy "add entries" on public.entries for insert to authenticated with check (public.can_see_checklist(checklist_id));
create policy "edit entries" on public.entries for update to authenticated
  using (public.can_see_checklist(checklist_id)) with check (public.can_see_checklist(checklist_id));

create policy "see photos" on public.photos for select to authenticated using (public.can_see_checklist(checklist_id));
create policy "add photos" on public.photos for insert to authenticated with check (public.can_see_checklist(checklist_id));
create policy "delete photos" on public.photos for delete to authenticated
  using (public.can_see_checklist(checklist_id) and (created_by = (select auth.uid()) or public.is_admin()));

-- ---------- photo files (private bucket, JPEG only, 1 MB each) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 1048576, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 1048576, allowed_mime_types = array['image/jpeg'];

drop policy if exists "checklist photos read" on storage.objects;
drop policy if exists "checklist photos add" on storage.objects;
drop policy if exists "checklist photos remove" on storage.objects;
create policy "checklist photos read" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and public.can_see_checklist(((storage.foldername(name))[1])::uuid));
create policy "checklist photos add" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and public.can_see_checklist(((storage.foldername(name))[1])::uuid));
-- Files can go if they are yours, you are an admin, or their keep time is over.
create policy "checklist photos remove" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and public.can_see_checklist(((storage.foldername(name))[1])::uuid) and (
    owner_id = (select auth.uid())::text or public.is_admin()
    or exists (select 1 from public.photos p where p.path = objects.name and p.expires_at <= now())));

-- ---------- schedule: create due checklists every hour ----------
create extension if not exists pg_cron;
select cron.schedule('generate-checklists', '1 * * * *', 'select public.generate_checklists()');
select public.generate_checklists();
