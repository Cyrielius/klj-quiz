-- KLJ Quiz Host — complete setup / migration for an existing project.
-- Run once in Supabase SQL Editor. Uses anonymous Supabase Auth plus a shared quiz session code.
-- A session code is a bearer secret: everyone who has it can edit that quiz.

create extension if not exists pgcrypto;

create table if not exists public.quiz_events (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null default 'KLJ Quiz',
  quiz_date date,
  expected_teams integer not null default 20 check (expected_teams > 0),
  status text not null default 'setup' check (status in ('setup','live','finished')),
  current_round_id uuid,
  presenter_code text,
  current_asset_id uuid,
  attendance_confirmed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Safe additions when this script is run against the older email-login schema.
alter table public.quiz_events add column if not exists presenter_code text;
alter table public.quiz_events add column if not exists current_asset_id uuid;
alter table public.quiz_events add column if not exists attendance_confirmed boolean not null default false;

-- The organiser code is stored separately so the beamer role can never read it.
create table if not exists public.quiz_event_secrets (
  event_id uuid primary key references public.quiz_events(id) on delete cascade,
  session_code text not null unique,
  created_at timestamptz not null default now()
);

-- Migration bridge for installations where session_code used to live on quiz_events.
-- It is copied to the private table and the old public column is then removed.
alter table public.quiz_events add column if not exists session_code text;
update public.quiz_events e
set session_code = s.session_code
from public.quiz_event_secrets s
where s.event_id = e.id;
update public.quiz_events
set session_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))
where session_code is null or btrim(session_code) = '';
insert into public.quiz_event_secrets(event_id, session_code)
select id, session_code from public.quiz_events
where session_code is not null and btrim(session_code) <> ''
on conflict (event_id) do update set session_code = excluded.session_code;
drop index if exists public.quiz_events_session_code_uq;
alter table public.quiz_events drop column if exists session_code;
alter table public.quiz_event_secrets enable row level security;
revoke all on table public.quiz_event_secrets from public, anon, authenticated;

create table if not exists public.quiz_teams (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.quiz_events(id) on delete cascade,
  name text not null,
  contact_name text not null default '',
  team_number integer not null default 1,
  is_present boolean not null default false,
  created_at timestamptz not null default now(),
  unique(event_id, name)
);
alter table public.quiz_teams add column if not exists is_present boolean not null default false;

create table if not exists public.quiz_rounds (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.quiz_events(id) on delete cascade,
  name text not null,
  description text not null default '',
  max_points numeric(8,2) not null default 10 check (max_points >= 0),
  round_order integer not null default 1,
  created_at timestamptz not null default now(),
  unique(event_id, round_order)
);

create table if not exists public.quiz_scores (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.quiz_events(id) on delete cascade,
  team_id uuid not null references public.quiz_teams(id) on delete cascade,
  round_id uuid not null references public.quiz_rounds(id) on delete cascade,
  points numeric(8,2) not null default 0 check (points >= 0),
  notes text not null default '',
  updated_at timestamptz not null default now(),
  unique(team_id, round_id)
);

create table if not exists public.quiz_assets (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.quiz_events(id) on delete cascade,
  round_id uuid references public.quiz_rounds(id) on delete set null,
  original_name text not null,
  storage_path text not null,
  mime_type text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.quiz_event_members (
  event_id uuid not null references public.quiz_events(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'collaborator',
  joined_at timestamptz not null default now(),
  primary key (event_id, user_id)
);

-- Beamer code remains on the readable event row; the host code stays in quiz_event_secrets.
update public.quiz_events
set presenter_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10))
where presenter_code is null or btrim(presenter_code) = '';
alter table public.quiz_events alter column presenter_code set not null;
create unique index if not exists quiz_events_presenter_code_uq on public.quiz_events(presenter_code);

-- Existing two-role installations get the presenter role without losing event memberships.
alter table public.quiz_event_members drop constraint if exists quiz_event_members_role_check;
alter table public.quiz_event_members add constraint quiz_event_members_role_check check (role in ('owner','collaborator','presenter'));
create index if not exists quiz_teams_event_idx on public.quiz_teams(event_id);
create index if not exists quiz_rounds_event_idx on public.quiz_rounds(event_id, round_order);
create index if not exists quiz_scores_event_idx on public.quiz_scores(event_id);
create index if not exists quiz_assets_event_idx on public.quiz_assets(event_id);
create index if not exists quiz_event_members_user_idx on public.quiz_event_members(user_id);

insert into public.quiz_event_members(event_id, user_id, role)
select e.id, e.created_by, 'owner'
from public.quiz_events e
where e.created_by is not null
on conflict (event_id, user_id) do nothing;

-- Membership checks run as the function owner so RLS policies don't recurse on the member table.
create or replace function public.has_quiz_access(target_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.quiz_event_members m
    where m.event_id = target_event_id and m.user_id = auth.uid()
      and m.role in ('owner','collaborator')
  );
$$;

create or replace function public.has_quiz_view_access(target_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.quiz_event_members m
    where m.event_id = target_event_id and m.user_id = auth.uid()
      and m.role in ('owner','collaborator','presenter')
  );
$$;

create or replace function public.is_quiz_owner(target_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.quiz_event_members m
    where m.event_id = target_event_id and m.user_id = auth.uid() and m.role = 'owner'
  );
$$;

revoke all on function public.has_quiz_access(uuid) from public, anon;
revoke all on function public.has_quiz_view_access(uuid) from public, anon;
revoke all on function public.is_quiz_owner(uuid) from public, anon;
grant execute on function public.has_quiz_access(uuid) to authenticated;
grant execute on function public.has_quiz_view_access(uuid) to authenticated;
grant execute on function public.is_quiz_owner(uuid) to authenticated;

-- Create event + owner membership + the default round list in one transaction.
create or replace function public.create_quiz_event(
  p_name text,
  p_quiz_date date,
  p_expected_teams integer,
  p_session_code text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_event_id uuid;
  clean_code text := upper(btrim(p_session_code));
begin
  if auth.uid() is null then raise exception 'Een anonieme sessie ontbreekt. Herlaad de website.'; end if;
  if clean_code !~ '^[A-Z0-9]{8,12}$' then raise exception 'Ongeldige sessiecode.'; end if;
  if coalesce(p_expected_teams, 0) < 1 or p_expected_teams > 500 then raise exception 'Het aantal teams moet tussen 1 en 500 liggen.'; end if;

  insert into public.quiz_events(created_by, name, quiz_date, expected_teams, status, presenter_code, attendance_confirmed)
  values (auth.uid(), coalesce(nullif(btrim(p_name), ''), 'KLJ Quiz'), p_quiz_date, p_expected_teams, 'setup', upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)), false)
  returning id into new_event_id;

  insert into public.quiz_event_secrets(event_id, session_code)
  values (new_event_id, clean_code);

  insert into public.quiz_event_members(event_id, user_id, role)
  values (new_event_id, auth.uid(), 'owner')
  on conflict (event_id, user_id) do nothing;

  -- Start with an empty round list: the organiser builds it from the actual quiz deck.

  return new_event_id;
end;
$$;

-- Join by code. The code grants access only to this event, not to other events in the database.
create or replace function public.join_quiz_by_code(p_session_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_event_id uuid;
  clean_code text := upper(regexp_replace(coalesce(p_session_code, ''), '\s+', '', 'g'));
begin
  if auth.uid() is null then raise exception 'Een anonieme sessie ontbreekt. Herlaad de website.'; end if;
  if clean_code !~ '^[A-Z0-9]{8,12}$' then raise exception 'Vul een geldige sessiecode van 8 tot 12 tekens in.'; end if;

  select s.event_id into target_event_id
  from public.quiz_event_secrets s
  where upper(s.session_code) = clean_code
  limit 1;

  if target_event_id is null then raise exception 'Geen quiz gevonden met deze sessiecode.'; end if;

  insert into public.quiz_event_members(event_id, user_id, role)
  values (target_event_id, auth.uid(), 'collaborator')
  on conflict (event_id, user_id) do nothing;

  return target_event_id;
end;
$$;

-- Only an existing organiser/collaborator can retrieve the organiser code.
create or replace function public.get_quiz_session_code(p_event_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result_code text;
begin
  if auth.uid() is null or not public.has_quiz_access(p_event_id) then
    raise exception 'Alleen een organisator kan de sessiecode ophalen.';
  end if;
  select s.session_code into result_code
  from public.quiz_event_secrets s
  where s.event_id = p_event_id;
  if result_code is null then raise exception 'Geen sessiecode gevonden voor deze quiz.'; end if;
  return result_code;
end;
$$;

-- Read-only beamer code: joins the event with role presenter and never grants host control.
create or replace function public.join_quiz_presentation_by_code(p_presenter_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_event_id uuid;
  clean_code text := upper(regexp_replace(coalesce(p_presenter_code, ''), '\s+', '', 'g'));
begin
  if auth.uid() is null then raise exception 'Een anonieme sessie ontbreekt. Herlaad de presentatiewebsite.'; end if;
  if clean_code !~ '^[A-Z0-9]{8,12}$' then raise exception 'Vul een geldige beamer-code in.'; end if;

  select e.id into target_event_id
  from public.quiz_events e
  where upper(e.presenter_code) = clean_code
  limit 1;

  if target_event_id is null then raise exception 'Geen presentatie gevonden met deze code.'; end if;

  insert into public.quiz_event_members(event_id, user_id, role)
  values (target_event_id, auth.uid(), 'presenter')
  on conflict (event_id, user_id) do nothing;

  return target_event_id;
end;
$$;

revoke all on function public.create_quiz_event(text, date, integer, text) from public, anon;
revoke all on function public.join_quiz_by_code(text) from public, anon;
revoke all on function public.get_quiz_session_code(uuid) from public, anon;
revoke all on function public.join_quiz_presentation_by_code(text) from public, anon;
grant execute on function public.create_quiz_event(text, date, integer, text) to authenticated;
grant execute on function public.join_quiz_by_code(text) to authenticated;
grant execute on function public.get_quiz_session_code(uuid) to authenticated;
grant execute on function public.join_quiz_presentation_by_code(text) to authenticated;

-- Row Level Security: a session code only gives access to its own quiz.
alter table public.quiz_events enable row level security;
alter table public.quiz_teams enable row level security;
alter table public.quiz_rounds enable row level security;
alter table public.quiz_scores enable row level security;
alter table public.quiz_assets enable row level security;
alter table public.quiz_event_members enable row level security;

-- Remove old owner-only policies and previous versions of the session policies.
drop policy if exists "quiz_events_owner_all" on public.quiz_events;
drop policy if exists "quiz_events_member_select" on public.quiz_events;
drop policy if exists "quiz_events_member_update" on public.quiz_events;
drop policy if exists "quiz_events_owner_delete" on public.quiz_events;
drop policy if exists "quiz_teams_owner_all" on public.quiz_teams;
drop policy if exists "quiz_teams_member_all" on public.quiz_teams;
drop policy if exists "quiz_rounds_owner_all" on public.quiz_rounds;
drop policy if exists "quiz_rounds_member_all" on public.quiz_rounds;
drop policy if exists "quiz_scores_owner_all" on public.quiz_scores;
drop policy if exists "quiz_scores_member_all" on public.quiz_scores;
drop policy if exists "quiz_assets_owner_all" on public.quiz_assets;
drop policy if exists "quiz_assets_member_all" on public.quiz_assets;
drop policy if exists "quiz_event_members_select" on public.quiz_event_members;

create policy "quiz_events_member_select" on public.quiz_events
  for select to authenticated using (public.has_quiz_view_access(id));
create policy "quiz_events_member_update" on public.quiz_events
  for update to authenticated using (public.has_quiz_access(id)) with check (public.has_quiz_access(id));
create policy "quiz_events_owner_delete" on public.quiz_events
  for delete to authenticated using (public.is_quiz_owner(id));

create policy "quiz_event_members_select" on public.quiz_event_members
  for select to authenticated using (user_id = auth.uid() or public.has_quiz_access(event_id));

create policy "quiz_teams_member_all" on public.quiz_teams
  for all to authenticated
  using (public.has_quiz_access(event_id))
  with check (public.has_quiz_access(event_id));

create policy "quiz_rounds_member_all" on public.quiz_rounds
  for all to authenticated
  using (public.has_quiz_access(event_id))
  with check (public.has_quiz_access(event_id));

create policy "quiz_scores_member_all" on public.quiz_scores
  for all to authenticated
  using (public.has_quiz_access(event_id))
  with check (
    public.has_quiz_access(event_id)
    and exists (select 1 from public.quiz_teams t where t.id = quiz_scores.team_id and t.event_id = quiz_scores.event_id)
    and exists (select 1 from public.quiz_rounds r where r.id = quiz_scores.round_id and r.event_id = quiz_scores.event_id)
  );

create policy "quiz_assets_member_all" on public.quiz_assets
  for all to authenticated
  using (public.has_quiz_access(event_id))
  with check (public.has_quiz_access(event_id));

-- Presenter role is strictly read-only. Separate SELECT policies do not grant mutation rights.
drop policy if exists "quiz_teams_presenter_select" on public.quiz_teams;
drop policy if exists "quiz_rounds_presenter_select" on public.quiz_rounds;
drop policy if exists "quiz_scores_presenter_select" on public.quiz_scores;
drop policy if exists "quiz_assets_presenter_select" on public.quiz_assets;
create policy "quiz_teams_presenter_select" on public.quiz_teams
  for select to authenticated using (public.has_quiz_view_access(event_id));
create policy "quiz_rounds_presenter_select" on public.quiz_rounds
  for select to authenticated using (public.has_quiz_view_access(event_id));
create policy "quiz_scores_presenter_select" on public.quiz_scores
  for select to authenticated using (public.has_quiz_view_access(event_id));
create policy "quiz_assets_presenter_select" on public.quiz_assets
  for select to authenticated using (public.has_quiz_view_access(event_id));

-- Explicit Data API privileges: RLS policies further restrict each row to session members.
-- Do not expose the quiz tables to unauthenticated requests.
revoke all on table public.quiz_events, public.quiz_teams, public.quiz_rounds,
  public.quiz_scores, public.quiz_assets, public.quiz_event_members, public.quiz_event_secrets from public, anon, authenticated;
grant usage on schema public to authenticated;
grant select, delete on table public.quiz_events to authenticated;
grant update (name, quiz_date, expected_teams, status, current_round_id, current_asset_id, attendance_confirmed, updated_at)
  on table public.quiz_events to authenticated;
grant select, insert, update, delete on table public.quiz_teams to authenticated;
grant select, insert, update, delete on table public.quiz_rounds to authenticated;
grant select, insert, update, delete on table public.quiz_scores to authenticated;
grant select, insert, update, delete on table public.quiz_assets to authenticated;
grant select on table public.quiz_event_members to authenticated;

-- Private Storage bucket. PowerPoint Online previews need a temporary signed URL reachable by Microsoft.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'quiz-presentations',
  'quiz-presentations',
  false,
  52428800,
  array[
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.ms-powerpoint',
    'application/pdf'
  ]
)
on conflict (id) do update set public = false, file_size_limit = 52428800, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "quiz_files_owner_all" on storage.objects;
drop policy if exists "quiz_files_member_all" on storage.objects;
create policy "quiz_files_member_all" on storage.objects
  for all to authenticated
  using (
    bucket_id = 'quiz-presentations'
    and exists (
      select 1 from public.quiz_events e
      where e.id::text = (storage.foldername(name))[1]
        and public.has_quiz_access(e.id)
    )
  )
  with check (
    bucket_id = 'quiz-presentations'
    and exists (
      select 1 from public.quiz_events e
      where e.id::text = (storage.foldername(name))[1]
        and public.has_quiz_access(e.id)
    )
  );
drop policy if exists "quiz_files_presenter_select" on storage.objects;
create policy "quiz_files_presenter_select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'quiz-presentations'
    and exists (
      select 1 from public.quiz_events e
      where e.id::text = (storage.foldername(name))[1]
        and public.has_quiz_view_access(e.id)
    )
  );

-- Enable Realtime for multi-browser host control.
do $$ begin
  alter publication supabase_realtime add table public.quiz_events;
exception when duplicate_object then null; when undefined_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.quiz_teams;
exception when duplicate_object then null; when undefined_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.quiz_rounds;
exception when duplicate_object then null; when undefined_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.quiz_scores;
exception when duplicate_object then null; when undefined_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.quiz_assets;
exception when duplicate_object then null; when undefined_object then null;
end $$;

-- Return legacy session codes after an upgrade so the original host can join with the new anonymous session.
select e.name as quiz_name, s.session_code, e.created_at
from public.quiz_events e
join public.quiz_event_secrets s on s.event_id = e.id
order by e.created_at desc;
