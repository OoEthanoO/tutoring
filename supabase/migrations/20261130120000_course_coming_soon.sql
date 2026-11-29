-- Management can keep a course under "Coming soon" even when it has class
-- dates, so it can be listed before enrolment opens (src/lib/comingSoon.ts).
alter table public.courses
  add column if not exists coming_soon boolean not null default false;
