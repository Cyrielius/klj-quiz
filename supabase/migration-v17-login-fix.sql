-- KLJ Quiz V17 — rolcodes en login herstellen
--
-- Voer dit één keer uit in de Supabase SQL-editor als:
--   * inloggen met de bedienings-, punten- of aanwezigheidscode een fout geeft, of
--   * er na een reeks testen plots geen enkele code meer werkt.
--
-- Waarom: elke codevraag (ook een geslaagde!) verhoogde de pogingenteller.
-- Na 9 pogingen binnen 10 minuten blokkeerde de database alle codes, ook de juiste.
-- Deze versie wist de teller zodra een code klopt. Foute codes blijven tellen.
--
-- Idempotent: dit mag gerust meerdere keren uitgevoerd worden.

-- 0. Iedereen die nu geblokkeerd is, meteen weer laten inloggen.
delete from public.quiz_code_attempt_limits;

-- 0b. Zeker zijn dat alle rolnamen toegelaten zijn (ook als setup.sql later liep).
alter table public.quiz_event_members drop constraint if exists quiz_event_members_role_check;
alter table public.quiz_event_members add constraint quiz_event_members_role_check
  check (role in ('owner','collaborator','operator','scores','attendance','presenter'));

-- 1. Eén code, alle rollen.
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

-- 2. Hostcode (oudere flows).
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

  delete from public.quiz_code_attempt_limits l
  where l.user_id = auth.uid() and l.code_kind = 'host';

  return target_event_id;
end;
$$;

-- 3. Beamer-/presentatiecode.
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

  delete from public.quiz_code_attempt_limits l
  where l.user_id = auth.uid() and l.code_kind = 'presenter';

  return target_event_id;
end;
$$;

revoke all on function public.join_quiz_by_code(text) from public, anon;
revoke all on function public.join_quiz_presentation_by_code(text) from public, anon;
grant execute on function public.join_quiz_by_code(text) to authenticated;
grant execute on function public.join_quiz_presentation_by_code(text) to authenticated;

-- 4. Ontbrekende rolcodes van bestaande quizzen aanvullen.
update public.quiz_event_secrets
set operator_code = coalesce(nullif(btrim(operator_code), ''), upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))),
    scores_code = coalesce(nullif(btrim(scores_code), ''), upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))),
    attendance_code = coalesce(nullif(btrim(attendance_code), ''), upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)))
where operator_code is null or btrim(operator_code) = ''
   or scores_code is null or btrim(scores_code) = ''
   or attendance_code is null or btrim(attendance_code) = '';
