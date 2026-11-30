-- Unlisted courses (December 2026): hidden from the public course list and
-- the impact numbers; only management, the course's tutors and its enrolled
-- students see it, and nobody can enrol themselves (src/lib/unlistedCourses.ts).
alter table public.courses add column if not exists unlisted boolean not null default false;
