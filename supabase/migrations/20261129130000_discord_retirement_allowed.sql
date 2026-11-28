-- Removing students from the Discord server once no class uses Discord is no
-- longer automatic: management has to allow it first (Admin, Site Settings).
-- Until the YanLearn app exists, Discord is where students and tutors reach
-- each other quickly, so it must not go just because every course has moved.
alter table public.site_settings
  add column if not exists discord_retirement_allowed boolean not null default false;

notify pgrst, 'reload schema';
