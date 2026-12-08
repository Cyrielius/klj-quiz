-- KLJ Quiz: additive migration for shared beamer controls.
-- Back up your Supabase project before running this in SQL Editor.
-- Safe to run more than once; it does not remove quiz data.

alter table public.quiz_events
  add column if not exists current_slide_index integer not null default 1;

alter table public.quiz_events
  add column if not exists presentation_mode text not null default 'slides';

-- Replace an older check constraint as well; submission messages use the `message` mode.
alter table public.quiz_events drop constraint if exists quiz_events_presentation_mode_check;
alter table public.quiz_events add constraint quiz_events_presentation_mode_check
  check (presentation_mode in ('slides','black','standings','waiting','message'));

do $$ begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'quiz_events_current_slide_index_check'
      and conrelid = 'public.quiz_events'::regclass
  ) then
    alter table public.quiz_events
      add constraint quiz_events_current_slide_index_check
      check (current_slide_index >= 1);
  end if;
end $$;

-- The event's existing RLS policy still restricts updates to quiz hosts.
-- Grant the host permission to update only these new columns.
grant update (current_slide_index, presentation_mode, updated_at)
  on table public.quiz_events to authenticated;

select 'KLJ beamer control migration complete' as result;

-- Transactional score entry: validates the full round and then saves/deletes all
-- submitted team scores as one database transaction (no partially saved batch).
create or replace function public.save_quiz_round_scores(
  p_event_id uuid,
  p_round_id uuid,
  p_scores jsonb
)
returns setof public.quiz_scores
language plpgsql
security invoker
set search_path = ''
as $$
declare
  round_max_points numeric;
begin
  if auth.uid() is null or not public.has_quiz_access(p_event_id) then
    raise exception 'Je hebt geen beheertoegang tot deze quiz.';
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
