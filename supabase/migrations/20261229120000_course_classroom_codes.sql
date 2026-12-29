-- A course's Google Classroom code, shown at the top of its class room (December 2026).
-- See src/lib/classroomCode.ts.
--
-- Its own table rather than a column on courses: the code lets anyone join the
-- Classroom, so it must never travel with the public course list.

create table if not exists public.course_classroom_codes (
  course_id uuid primary key references public.courses(id) on delete cascade,
  code text not null check (code ~ '^[A-Za-z0-9]{5,12}$'),
  updated_at timestamptz not null default now()
);

alter table public.course_classroom_codes enable row level security;
drop policy if exists "Deny all access" on public.course_classroom_codes;
create policy "Deny all access" on public.course_classroom_codes for all using (false);

comment on table public.course_classroom_codes is 'Google Classroom codes shown to a course''s members in its class room. Service role only.';
