-- KLJ Quiz V17 — ontbrekende schrijfrechten op quiz_events.
--
-- De zuipbekervelden (mode, zuipbeker, screen_override) zijn later toegevoegd,
-- maar de kolomrechten uit migration-session-code-flow.sql zijn nooit aangevuld.
-- Daardoor kreeg de host "permission denied for table quiz_events" zodra hij
-- de zuipbeker aan- of uitzette of de zuipbekeropslag als fallback gebruikte.
--
-- Idempotent: dit mag gerust meerdere keren uitgevoerd worden.

grant update (
  name,
  quiz_date,
  expected_teams,
  status,
  current_round_id,
  current_asset_id,
  current_slide_index,
  presentation_mode,
  presentation_message,
  quiz_timeline,
  current_timeline_step,
  attendance_confirmed,
  mode,
  zuipbeker,
  screen_override,
  presenter_code,
  updated_at
) on table public.quiz_events to authenticated;
