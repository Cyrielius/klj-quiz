-- KLJ Quiz security hardening.
-- Existing projects: run after migration-session-code-flow.sql and the other app migrations.
-- Fresh installs: the updated setup.sql already includes this script.
-- The application uses anonymous Auth identities; attempts are limited per identity.

create table if not exists public.quiz_code_attempt_limits (
  user_id uuid not null references auth.users(id) on delete cascade,
  code_kind text not null check (code_kind in ('host', 'presenter')),
  window_started_at timestamptz not null default now(),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  blocked_until timestamptz,
  primary key (user_id, code_kind)
);
alter table public.quiz_code_attempt_limits enable row level security;
revoke all on table public.quiz_code_attempt_limits from public, anon, authenticated;

create or replace function public.consume_quiz_code_attempt(p_code_kind text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  current_count integer;
  current_block timestamptz;
begin
  if current_user_id is null or p_code_kind not in ('host', 'presenter') then
    return false;
  end if;

  insert into public.quiz_code_attempt_limits(user_id, code_kind, window_started_at, attempt_count, blocked_until)
  values (current_user_id, p_code_kind, now(), 1, null)
  on conflict (user_id, code_kind) do update
  set
    window_started_at = case
      when public.quiz_code_attempt_limits.window_started_at <= now() - interval '10 minutes'
        or (public.quiz_code_attempt_limits.blocked_until is not null and public.quiz_code_attempt_limits.blocked_until <= now())
      then now()
      else public.quiz_code_attempt_limits.window_started_at
    end,
    attempt_count = case
      when public.quiz_code_attempt_limits.window_started_at <= now() - interval '10 minutes'
        or (public.quiz_code_attempt_limits.blocked_until is not null and public.quiz_code_attempt_limits.blocked_until <= now())
      then 1
      else public.quiz_code_attempt_limits.attempt_count + 1
    end,
    blocked_until = case
      when public.quiz_code_attempt_limits.blocked_until > now()
      then public.quiz_code_attempt_limits.blocked_until
      when public.quiz_code_attempt_limits.window_started_at <= now() - interval '10 minutes'
        or (public.quiz_code_attempt_limits.blocked_until is not null and public.quiz_code_attempt_limits.blocked_until <= now())
      then null
      when public.quiz_code_attempt_limits.attempt_count >= 8
      then now() + interval '10 minutes'
      else null
    end
  returning attempt_count, blocked_until into current_count, current_block;

  return current_count <= 8 and (current_block is null or current_block <= now());
end;
$$;
revoke all on function public.consume_quiz_code_attempt(text) from public, anon, authenticated;

-- Return NULL for invalid/blocked code attempts. Returning (rather than raising) is
-- intentional: the attempt counter must commit even when the submitted code is wrong.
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
  if not public.consume_quiz_code_attempt('host') then return null; end if;
  if clean_code !~ '^[A-Z0-9]{8,12}$' then return null; end if;

  select s.event_id into target_event_id
  from public.quiz_event_secrets s
  where upper(s.session_code) = clean_code
  limit 1;

  if target_event_id is null then return null; end if;

  insert into public.quiz_event_members(event_id, user_id, role)
  values (target_event_id, auth.uid(), 'collaborator')
  on conflict (event_id, user_id) do nothing;

  return target_event_id;
end;
$$;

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
  if not public.consume_quiz_code_attempt('presenter') then return null; end if;
  if clean_code !~ '^[A-Z0-9]{8,12}$' then return null; end if;

  select e.id into target_event_id
  from public.quiz_events e
  where upper(e.presenter_code) = clean_code
  limit 1;

  if target_event_id is null then return null; end if;

  insert into public.quiz_event_members(event_id, user_id, role)
  values (target_event_id, auth.uid(), 'presenter')
  on conflict (event_id, user_id) do nothing;

  return target_event_id;
end;
$$;

revoke all on function public.join_quiz_by_code(text) from public, anon;
revoke all on function public.join_quiz_presentation_by_code(text) from public, anon;
grant execute on function public.join_quiz_by_code(text) to authenticated;
grant execute on function public.join_quiz_presentation_by_code(text) to authenticated;

-- The host and projector also use private channels for Postgres Changes.
-- The topic membership check authorizes joining; table RLS still filters each row.
drop policy if exists "quiz_live_members_can_join" on realtime.messages;
create policy "quiz_live_members_can_join"
on realtime.messages for select to authenticated
using (
  extension in ('broadcast', 'presence')
  and exists (
    select 1 from public.quiz_events e
    where (select realtime.topic()) in (
      'quiz-live-' || e.id::text,
      'quiz-projector-' || e.id::text
    )
      and public.has_quiz_view_access(e.id)
  )
);

-- Realtime channels are private and scoped to quiz membership. Viewers can publish
-- Presence but only organisers can broadcast drawing commands to the beamer.
drop policy if exists "quiz_draw_members_can_read" on realtime.messages;
drop policy if exists "quiz_draw_hosts_can_broadcast" on realtime.messages;
drop policy if exists "quiz_draw_members_can_track_presence" on realtime.messages;

create policy "quiz_draw_members_can_read"
on realtime.messages for select to authenticated
using (
  extension in ('broadcast', 'presence')
  and exists (
    select 1 from public.quiz_events e
    where (select realtime.topic()) = 'quiz-draw-' || e.id::text
      and public.has_quiz_view_access(e.id)
  )
);

create policy "quiz_draw_hosts_can_broadcast"
on realtime.messages for insert to authenticated
with check (
  extension = 'broadcast'
  and exists (
    select 1 from public.quiz_events e
    where (select realtime.topic()) = 'quiz-draw-' || e.id::text
      and public.has_quiz_access(e.id)
  )
);

create policy "quiz_draw_members_can_track_presence"
on realtime.messages for insert to authenticated
with check (
  extension = 'presence'
  and exists (
    select 1 from public.quiz_events e
    where (select realtime.topic()) = 'quiz-draw-' || e.id::text
      and public.has_quiz_view_access(e.id)
  )
);
