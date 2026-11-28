-- When a course was last moved between Discord and the website. A course moved
-- to the website keeps its Discord channel for a week after this moment, so its
-- tutor has time to tell the students (src/lib/meetingMethod.ts). Null for a
-- course that was never moved, which includes every course created on the
-- website: those never have a Discord channel.
alter table public.courses add column if not exists meeting_method_changed_at timestamptz;

notify pgrst, 'reload schema';
