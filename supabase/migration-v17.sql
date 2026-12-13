-- KLJ Quiz V17 — rollen, codes, tafels en zuipbeker.
-- Voer dit één keer uit in de Supabase SQL Editor, ná de bestaande setup.
-- Idempotent: opnieuw uitvoeren mag.

create extension if not exists pgcrypto;

-- ── 1. Nieuwe eventvelden ──────────────────────────────────────────────
alter table public.quiz_events add column if not exists mode text not null default 'quiz';
alter table public.quiz_events drop constraint if exists quiz_events_mode_check;
alter table public.quiz_events add constraint quiz_events_mode_check
  check (mode in ('quiz','zuipbeker'));

alter table public.quiz_events add column if not exists zuipbeker jsonb not null default '{}'::jsonb;

alter table public.quiz_events add column if not exists screen_override text;
alter table public.quiz_events drop constraint if exists quiz_events_screen_override_check;
alter table public.quiz_events add constraint quiz_events_screen_override_check
  check (screen_override is null or screen_override in ('black','waiting','standings','sponsors'));

-- De host schrijft deze kolommen rechtstreeks (zuipbeker aan/uit, schermkeuze).
-- Zonder deze kolomrechten faalt dat met "permission denied for table quiz_events".
grant update (mode, zuipbeker, screen_override) on table public.quiz_events to authenticated;

-- ── 2. Tafel per team ──────────────────────────────────────────────────
alter table public.quiz_teams add column if not exists table_number integer;
create unique index if not exists quiz_teams_table_uq
  on public.quiz_teams(event_id, table_number)
  where table_number is not null;

-- ── 3. Codes per rol ───────────────────────────────────────────────────
alter table public.quiz_event_secrets add column if not exists operator_code text;
alter table public.quiz_event_secrets add column if not exists scores_code text;
alter table public.quiz_event_secrets add column if not exists attendance_code text;

update public.quiz_event_secrets
set operator_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
where operator_code is null or btrim(operator_code) = '';
update public.quiz_event_secrets
set scores_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
where scores_code is null or btrim(scores_code) = '';
update public.quiz_event_secrets
set attendance_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
where attendance_code is null or btrim(attendance_code) = '';

create unique index if not exists quiz_event_secrets_operator_uq
  on public.quiz_event_secrets(operator_code) where operator_code is not null;
create unique index if not exists quiz_event_secrets_scores_uq
  on public.quiz_event_secrets(scores_code) where scores_code is not null;
create unique index if not exists quiz_event_secrets_attendance_uq
  on public.quiz_event_secrets(attendance_code) where attendance_code is not null;

-- ── 4. Rollen ──────────────────────────────────────────────────────────
alter table public.quiz_event_members drop constraint if exists quiz_event_members_role_check;
alter table public.quiz_event_members add constraint quiz_event_members_role_check
  check (role in ('owner','collaborator','operator','scores','attendance','presenter'));

create or replace function public.has_quiz_role(target_event_id uuid, roles text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.quiz_event_members m
    where m.event_id = target_event_id
      and m.user_id = auth.uid()
      and m.role = any(roles)
  );
$$;

revoke all on function public.has_quiz_role(uuid, text[]) from public, anon;
grant execute on function public.has_quiz_role(uuid, text[]) to authenticated;

-- Alle rollen mogen het evenement en de quizgegevens lezen (nooit de codes).
create or replace function public.has_quiz_view_access(target_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.quiz_event_members m
    where m.event_id = target_event_id
      and m.user_id = auth.uid()
      and m.role in ('owner','collaborator','operator','scores','attendance','presenter')
  );
$$;

-- Operator mag alleen tijdens een live quiz de bedieningsvelden aanpassen.
drop policy if exists "quiz_events_operator_update" on public.quiz_events;
create policy "quiz_events_operator_update" on public.quiz_events
  for update to authenticated
  using (public.has_quiz_role(id, array['operator']) and status = 'live')
  with check (public.has_quiz_role(id, array['operator']) and status in ('live','finished'));

-- ── 5. Pogingen-limiet uitbreiden met rolcodes ─────────────────────────
alter table public.quiz_code_attempt_limits drop constraint if exists quiz_code_attempt_limits_code_kind_check;
alter table public.quiz_code_attempt_limits add constraint quiz_code_attempt_limits_code_kind_check
  check (code_kind in ('host','presenter','role'));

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
  if current_user_id is null or p_code_kind not in ('host','presenter','role') then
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

-- ── 6. Eén code, alle rollen ───────────────────────────────────────────
create or replace function public.join_quiz_role_by_code(p_code text)
returns table(event_id uuid, role text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  clean_code text := upper(regexp_replace(coalesce(p_code, ''), '\s+', '', 'g'));
  target_event uuid;
  code_role text;
  effective_role text;
begin
  if auth.uid() is null then
    raise exception 'Geen sessie. Herlaad de pagina.';
  end if;
  if clean_code = '' then
    return;
  end if;
  if not public.consume_quiz_code_attempt('role') then
    return;
  end if;

  select s.event_id into target_event
  from public.quiz_event_secrets s
  where upper(s.session_code) = clean_code
  limit 1;
  if target_event is not null then code_role := 'owner'; end if;

  if target_event is null then
    select s.event_id into target_event
    from public.quiz_event_secrets s
    where upper(s.operator_code) = clean_code
    limit 1;
    if target_event is not null then code_role := 'operator'; end if;
  end if;

  if target_event is null then
    select s.event_id into target_event
    from public.quiz_event_secrets s
    where upper(s.scores_code) = clean_code
    limit 1;
    if target_event is not null then code_role := 'scores'; end if;
  end if;

  if target_event is null then
    select s.event_id into target_event
    from public.quiz_event_secrets s
    where upper(s.attendance_code) = clean_code
    limit 1;
    if target_event is not null then code_role := 'attendance'; end if;
  end if;

  if target_event is null then
    select e.id into target_event
    from public.quiz_events e
    where upper(e.presenter_code) = clean_code
    limit 1;
    if target_event is not null then code_role := 'presenter'; end if;
  end if;

  if target_event is null then
    return;
  end if;

  insert into public.quiz_event_members(event_id, user_id, role)
  values (target_event, auth.uid(), code_role)
  on conflict (event_id, user_id) do update
  set role = case
    when public.quiz_event_members.role = 'owner' then 'owner'
    when public.quiz_event_members.role = 'collaborator' then 'collaborator'
    when excluded.role = 'owner' then 'owner'
    when excluded.role = 'collaborator' then 'collaborator'
    when public.quiz_event_members.role = 'operator' then 'operator'
    when excluded.role = 'operator' then 'operator'
    when public.quiz_event_members.role = 'scores' then 'scores'
    when excluded.role = 'scores' then 'scores'
    when public.quiz_event_members.role = 'attendance' then 'attendance'
    else excluded.role
  end;

  select m.role into effective_role
  from public.quiz_event_members m
  where m.event_id = target_event and m.user_id = auth.uid();

  -- Een correcte code telt niet mee voor de pogingenlimiet.
  delete from public.quiz_code_attempt_limits l
  where l.user_id = auth.uid() and l.code_kind = 'role';

  return query select target_event, effective_role;
end;
$$;

revoke all on function public.join_quiz_role_by_code(text) from public, anon;
grant execute on function public.join_quiz_role_by_code(text) to authenticated;

-- ── 7. Codes tonen aan de host ─────────────────────────────────────────
create or replace function public.get_quiz_codes(p_event_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  if not public.has_quiz_role(p_event_id, array['owner','collaborator']) then
    raise exception 'Alleen de host kan de codes zien.';
  end if;

  select jsonb_build_object(
    'host', s.session_code,
    'operator', s.operator_code,
    'scores', s.scores_code,
    'attendance', s.attendance_code,
    'presenter', e.presenter_code
  )
  into result
  from public.quiz_event_secrets s
  join public.quiz_events e on e.id = s.event_id
  where s.event_id = p_event_id;

  return coalesce(result, '{}'::jsonb);
end;
$$;

revoke all on function public.get_quiz_codes(uuid) from public, anon;
grant execute on function public.get_quiz_codes(uuid) to authenticated;

-- ── 8. Aanwezigheid + tafel ────────────────────────────────────────────
create or replace function public.set_quiz_attendance(
  p_event_id uuid,
  p_team_id uuid,
  p_present boolean,
  p_table_number integer default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.has_quiz_role(p_event_id, array['owner','collaborator','operator','attendance']) then
    raise exception 'Je hebt geen toegang om de aanwezigheid aan te passen.';
  end if;

  if p_table_number is not null and p_table_number < 1 then
    raise exception 'Een tafelnummer moet groter zijn dan 0.';
  end if;

  begin
    update public.quiz_teams
    set is_present = p_present,
        table_number = p_table_number
    where id = p_team_id and event_id = p_event_id;
  exception when unique_violation then
    raise exception 'Tafel % is al bezet door een ander team.', p_table_number;
  end;

  if not found then
    raise exception 'Dat team hoort niet bij deze quiz.';
  end if;
end;
$$;

revoke all on function public.set_quiz_attendance(uuid, uuid, boolean, integer) from public, anon;
grant execute on function public.set_quiz_attendance(uuid, uuid, boolean, integer) to authenticated;

-- Aanwezigheid bevestigen/heropenen mag ook door de aanwezigheidsrol.
create or replace function public.set_quiz_attendance_confirmed(p_event_id uuid, p_confirmed boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.has_quiz_role(p_event_id, array['owner','collaborator','operator','attendance']) then
    raise exception 'Je hebt geen toegang om de aanwezigheid te bevestigen.';
  end if;
  update public.quiz_events
  set attendance_confirmed = p_confirmed, updated_at = now()
  where id = p_event_id;
end;
$$;

revoke all on function public.set_quiz_attendance_confirmed(uuid, boolean) from public, anon;
grant execute on function public.set_quiz_attendance_confirmed(uuid, boolean) to authenticated;

-- ── 9. Punten: ook voor de puntenrol ───────────────────────────────────
create or replace function public.save_quiz_round_scores(
  p_event_id uuid,
  p_round_id uuid,
  p_scores jsonb
)
returns setof public.quiz_scores
language plpgsql
security definer
set search_path = ''
as $$
declare
  round_max_points numeric;
begin
  if auth.uid() is null
     or not public.has_quiz_role(p_event_id, array['owner','collaborator','operator','scores']) then
    raise exception 'Je hebt geen toegang om punten in te voeren.';
  end if;

  select r.max_points into round_max_points
  from public.quiz_rounds r
  where r.id = p_round_id and r.event_id = p_event_id;
  if not found then
    raise exception 'De geselecteerde ronde bestaat niet (meer) in deze quiz.';
  end if;

  if p_scores is null or jsonb_typeof(p_scores) <> 'array' then
    raise exception 'De puntenlijst heeft een ongeldig formaat.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_scores) as x(item)
    where jsonb_typeof(x.item) <> 'object'
       or not (x.item ? 'team_id')
       or not (x.item ? 'points')
       or (x.item->>'team_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or jsonb_typeof(x.item->'points') not in ('number', 'null')
  ) then
    raise exception 'Een of meer puntenregels zijn ongeldig.';
  end if;

  if (select count(*) from jsonb_array_elements(p_scores)) <>
     (select count(distinct x.item->>'team_id') from jsonb_array_elements(p_scores) as x(item)) then
    raise exception 'Een team komt meerdere keren in dezelfde puntenlijst voor.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_scores) as x(item)
    left join public.quiz_teams t
      on t.id = (x.item->>'team_id')::uuid and t.event_id = p_event_id
    where t.id is null
  ) then
    raise exception 'Een team hoort niet bij deze quiz.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_scores) as x(item)
    where x.item->'points' <> 'null'::jsonb
      and ((x.item->>'points')::numeric < 0 or (x.item->>'points')::numeric > round_max_points)
  ) then
    raise exception 'Een score valt buiten het toegestane bereik voor deze ronde.';
  end if;

  delete from public.quiz_scores q
  using jsonb_array_elements(p_scores) as x(item)
  where q.event_id = p_event_id
    and q.round_id = p_round_id
    and q.team_id = (x.item->>'team_id')::uuid
    and x.item->'points' = 'null'::jsonb;

  return query
  insert into public.quiz_scores (event_id, team_id, round_id, points, updated_at)
  select p_event_id, (x.item->>'team_id')::uuid, p_round_id, (x.item->>'points')::numeric, now()
  from jsonb_array_elements(p_scores) as x(item)
  where x.item->'points' <> 'null'::jsonb
  on conflict (team_id, round_id) do update
    set points = excluded.points, updated_at = excluded.updated_at
  returning *;
end;
$$;

revoke all on function public.save_quiz_round_scores(uuid, uuid, jsonb) from public, anon;
grant execute on function public.save_quiz_round_scores(uuid, uuid, jsonb) to authenticated;

-- ── 10. Host schrijft de zuipbeker-snapshot ────────────────────────────
create or replace function public.set_quiz_zuipbeker(p_event_id uuid, p_data jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.has_quiz_role(p_event_id, array['owner','collaborator']) then
    raise exception 'Alleen de host kan de zuipbeker synchroniseren.';
  end if;
  update public.quiz_events
  set zuipbeker = coalesce(p_data, '{}'::jsonb), updated_at = now()
  where id = p_event_id;
end;
$$;

revoke all on function public.set_quiz_zuipbeker(uuid, jsonb) from public, anon;
grant execute on function public.set_quiz_zuipbeker(uuid, jsonb) to authenticated;

-- Klaar.
