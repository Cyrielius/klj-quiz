-- KLJ Quiz transactional round-order swap. Run after migration-session-code-flow.sql.
-- Atomic round-order swap; unlike three independent HTTP updates this cannot
-- leave a round on a temporary order if the connection drops mid-operation.
create or replace function public.swap_quiz_round_order(
  p_event_id uuid,
  p_round_a uuid,
  p_round_b uuid
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  a_order integer;
  b_order integer;
  temporary_order integer;
begin
  if auth.uid() is null or not public.has_quiz_access(p_event_id) then
    raise exception 'Je hebt geen beheertoegang tot deze quiz.';
  end if;
  if p_round_a = p_round_b then return; end if;

  select r.round_order into a_order
  from public.quiz_rounds r
  where r.id = p_round_a and r.event_id = p_event_id
  for update;
  if not found then raise exception 'De eerste ronde hoort niet bij deze quiz.'; end if;

  select r.round_order into b_order
  from public.quiz_rounds r
  where r.id = p_round_b and r.event_id = p_event_id
  for update;
  if not found then raise exception 'De tweede ronde hoort niet bij deze quiz.'; end if;

  select coalesce(max(r.round_order), 0) + 1 into temporary_order
  from public.quiz_rounds r where r.event_id = p_event_id;

  update public.quiz_rounds set round_order = temporary_order where id = p_round_a and event_id = p_event_id;
  update public.quiz_rounds set round_order = a_order where id = p_round_b and event_id = p_event_id;
  update public.quiz_rounds set round_order = b_order where id = p_round_a and event_id = p_event_id;
end;
$$;

revoke all on function public.swap_quiz_round_order(uuid, uuid, uuid) from public, anon;
grant execute on function public.swap_quiz_round_order(uuid, uuid, uuid) to authenticated;
