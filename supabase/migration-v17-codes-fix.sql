-- KLJ Quiz V17 - rolcodesaanvulling
-- Voer dit één keer uit in de Supabase SQL-editor.
-- Nodig voor quizzen die zijn aangemaakt nadat migration-v17.sql liep:
-- die kregen wel een hostcode, maar geen bedienings-, punten- of aanwezigheidscode.
-- Idempotent: opnieuw uitvoeren mag.

-- 1. Bestaande quizzen aanvullen.
update public.quiz_event_secrets
set operator_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
where operator_code is null or btrim(operator_code) = '';

update public.quiz_event_secrets
set scores_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
where scores_code is null or btrim(scores_code) = '';

update public.quiz_event_secrets
set attendance_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
where attendance_code is null or btrim(attendance_code) = '';

-- 2. Nieuwe quizzen meteen alle codes geven.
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

  insert into public.quiz_event_secrets(event_id, session_code, operator_code, scores_code, attendance_code)
  values (
    new_event_id,
    clean_code,
    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
  );

  insert into public.quiz_event_members(event_id, user_id, role)
  values (new_event_id, auth.uid(), 'owner')
  on conflict (event_id, user_id) do nothing;

  return new_event_id;
end;
$$;

-- 3. Ook als er ooit een code ontbreekt: bij het openen van het dashboard aanvullen.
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

  update public.quiz_event_secrets
  set operator_code = coalesce(nullif(btrim(operator_code), ''), upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))),
      scores_code = coalesce(nullif(btrim(scores_code), ''), upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))),
      attendance_code = coalesce(nullif(btrim(attendance_code), ''), upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)))
  where event_id = p_event_id
    and (operator_code is null or btrim(operator_code) = ''
      or scores_code is null or btrim(scores_code) = ''
      or attendance_code is null or btrim(attendance_code) = '');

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
