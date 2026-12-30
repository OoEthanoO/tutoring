-- Published versus actual class times (December 2026). See SCHEDULE_REPORTS.md.
--
-- course_classes holds only the current schedule: moving a class overwrites
-- starts_at and cancelling one deletes the row. From here on a trigger writes
-- every such change to course_schedule_changes, whatever made it (the website,
-- a script or SQL), so management can compare a course's published schedule
-- with what happened. The rules are in src/lib/scheduleReport.ts.
--
-- Safe to apply twice, and safe with the website version before this feature:
-- that version simply leaves schedule_edit_id alone.

-- One row per class and change. class_id has no foreign key on purpose: the
-- row must outlive a cancelled class.
create table if not exists public.course_schedule_changes (
  id bigint generated always as identity primary key,
  course_id uuid not null references public.courses(id) on delete cascade,
  class_id uuid not null,
  -- Shared by all the classes one save changed (a bulk shift).
  edit_id uuid not null default gen_random_uuid(),
  -- initial: already scheduled when this table was created. moved: another
  -- start time (and perhaps another length). resized: only another length.
  kind text not null check (kind in ('initial', 'added', 'moved', 'resized', 'removed')),
  old_starts_at timestamptz,
  new_starts_at timestamptz,
  old_duration_hours numeric(4,2),
  new_duration_hours numeric(4,2),
  changed_at timestamptz not null default clock_timestamp()
);

create index if not exists course_schedule_changes_course_idx
  on public.course_schedule_changes(course_id, id);

alter table public.course_schedule_changes enable row level security;
drop policy if exists "Deny all access" on public.course_schedule_changes;
create policy "Deny all access" on public.course_schedule_changes for all using (false);

comment on table public.course_schedule_changes is
  'Every class added, moved, resized or removed, written by a trigger on course_classes. Service role only; see SCHEDULE_REPORTS.md.';

-- One row per published course.
create table if not exists public.course_schedule_tracking (
  course_id uuid primary key references public.courses(id) on delete cascade,
  -- The changes up to and including this one built the published schedule;
  -- every later one counts in the report.
  published_change_id bigint not null,
  tracked_from timestamptz not null default now(),
  -- The course was already published when tracking began, so what it had
  -- before that is not known here.
  partial boolean not null default false,
  -- What scripts/recover-schedule-changes.mjs found in old update emails.
  recovered jsonb,
  -- When management was last emailed this course's report.
  report_sent_at timestamptz
);

alter table public.course_schedule_tracking enable row level security;
drop policy if exists "Deny all access" on public.course_schedule_tracking;
create policy "Deny all access" on public.course_schedule_tracking for all using (false);

comment on table public.course_schedule_tracking is
  'Which changes made up each course''s published schedule, and whether its report was emailed. Service role only; see SCHEDULE_REPORTS.md.';

-- The website sets the same new value on every class one save changes, so the
-- log can tell one bulk shift from many separate edits.
alter table public.course_classes
  add column if not exists schedule_edit_id uuid;

comment on column public.course_classes.schedule_edit_id is
  'The save that last changed this class''s time or length; see SCHEDULE_REPORTS.md.';

create or replace function public.log_course_schedule_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.course_schedule_changes
      (course_id, class_id, edit_id, kind, new_starts_at, new_duration_hours)
    values (new.course_id, new.id, coalesce(new.schedule_edit_id, gen_random_uuid()), 'added',
      new.starts_at, new.duration_hours);
    return null;
  end if;

  if tg_op = 'UPDATE' then
    if new.starts_at is distinct from old.starts_at
      or new.duration_hours is distinct from old.duration_hours then
      insert into public.course_schedule_changes
        (course_id, class_id, edit_id, kind, old_starts_at, new_starts_at, old_duration_hours, new_duration_hours)
      values (new.course_id, new.id,
        -- An unchanged id belongs to an earlier save, so this change stands alone.
        case when new.schedule_edit_id is distinct from old.schedule_edit_id
          then coalesce(new.schedule_edit_id, gen_random_uuid()) else gen_random_uuid() end,
        case when new.starts_at is distinct from old.starts_at then 'moved' else 'resized' end,
        old.starts_at, new.starts_at, old.duration_hours, new.duration_hours);
    end if;
    return null;
  end if;

  -- When a whole course is deleted for good, its classes go with it and there
  -- is no course left to report on.
  if exists (select 1 from public.courses where id = old.course_id) then
    insert into public.course_schedule_changes
      (course_id, class_id, kind, old_starts_at, old_duration_hours)
    values (old.course_id, old.id, 'removed', old.starts_at, old.duration_hours);
  end if;
  return null;
end;
$$;
revoke all on function public.log_course_schedule_change() from public;

drop trigger if exists log_course_schedule_change on public.course_classes;
create trigger log_course_schedule_change
  after insert or delete or update on public.course_classes
  for each row execute function public.log_course_schedule_change();

-- Courses that exist already: record what they have now. A course families
-- can already enroll in (the rule in src/lib/comingSoon.ts) is marked partial,
-- because earlier changes to it are gone. The others are published later, by
-- the class-reminders cron, like any new course.
with seeded as (
  insert into public.course_schedule_changes
    (course_id, class_id, kind, new_starts_at, new_duration_hours)
  select lesson.course_id, lesson.id, 'initial', lesson.starts_at, lesson.duration_hours
  from public.course_classes lesson
  where not exists (
    select 1 from public.course_schedule_changes existing where existing.course_id = lesson.course_id
  )
  order by lesson.course_id, lesson.starts_at
  returning course_id, id
)
insert into public.course_schedule_tracking (course_id, published_change_id, partial)
select course.id, max(seeded.id), true
from seeded join public.courses course on course.id = seeded.course_id
where not coalesce(course.is_completed, false)
  and not coalesce(course.coming_soon, false)
  and (coalesce(course.created_by_name, '') <> '' or coalesce(course.created_by_email, '') <> '')
group by course.id
on conflict (course_id) do nothing;

notify pgrst, 'reload schema';
