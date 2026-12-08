-- KLJ Quiz timeline, custom submission screen and music support. Run in Supabase SQL Editor.
alter table public.quiz_events add column if not exists quiz_timeline jsonb not null default '[]'::jsonb;
alter table public.quiz_events add column if not exists current_timeline_step integer not null default -1;
alter table public.quiz_events add column if not exists presentation_message text not null default '';
alter table public.quiz_events drop constraint if exists quiz_events_presentation_mode_check;
alter table public.quiz_events add constraint quiz_events_presentation_mode_check check (presentation_mode in ('slides','black','standings','waiting','message'));
grant update (presentation_message, quiz_timeline, current_timeline_step, updated_at) on table public.quiz_events to authenticated;
update storage.buckets set allowed_mime_types = array[
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.ms-powerpoint','application/pdf','audio/mpeg','audio/mp3','audio/wav','audio/x-wav','audio/ogg','audio/mp4','audio/m4a','audio/x-m4a','audio/aac','audio/aacp','audio/flac','audio/x-flac','audio/webm','audio/opus'
] where id = 'quiz-presentations';
