-- KLJ Quiz V18 — schermkleuren voor de beamer (per quiz).
-- Voer dit één keer uit in de Supabase SQL Editor, ná de bestaande setup.
-- Idempotent: opnieuw uitvoeren mag.

alter table public.quiz_events add column if not exists screen_bg_color text;
alter table public.quiz_events add column if not exists screen_text_color text;
alter table public.quiz_events add column if not exists screen_auto_contrast boolean not null default true;

-- De host schrijft deze kolommen rechtstreeks vanuit de instellingen.
grant update (screen_bg_color, screen_text_color, screen_auto_contrast) on table public.quiz_events to authenticated;
