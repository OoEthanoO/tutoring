# Schedule reports

Added December 2026. When a course ends, management gets one email comparing
how its classes were scheduled in the end with the schedule it was published
with: how many were cancelled, how many times classes were moved, and how much
notice there was. The same comparison is at Admin → Schedule reports while the
course runs. Tutors and students see neither.

## Rules

1. **What is recorded.** `course_classes` holds only the current schedule, so
   a database trigger writes a row to `course_schedule_changes` for every
   class added, moved, resized (another length) or removed, whatever made the
   change: the website, a script or SQL. Renaming a class is not a change.
2. **The published schedule.** A course is published once families can enroll
   in it (it is not Coming soon) and its schedule has then stayed the same for
   20 minutes. Changes up to that point are part of setting it up. The
   class-reminders cron saves that point in `course_schedule_tracking`.
3. **Moves.** Every move after that counts, including one that puts a class
   back. A bulk shift ("apply this same change to all subsequent classes") is
   one edit but moves several classes, so the report gives both numbers: moves
   (one per class) and edits (one per save).
4. **Cancellations.** Removing a class from the schedule is a cancellation. A
   replacement added as a new class shows under "Added later".
5. **Notice.** 24 hours or more, less than 24 hours, or entered after the
   class was due to start. It is measured from when **management entered the
   change**, because the site cannot see when the tutor asked. For a move, the
   earlier of the old and the new time decides. This is separate from late
   notices, which management records by hand.
6. **What it cannot tell.** A class that was missed but never removed stays on
   the final schedule. Attendance is not part of the report. It also does not
   know whose idea a change was.
7. **The email.** One per course, to the site's founder addresses
   (`founderEmails`, the list that enrollment and course request emails use),
   once the last class has ended and the schedule has been left alone for 20
   minutes. If classes added afterwards make the course end again, one more
   goes then. The course is claimed in `report_sent_at` before sending, so
   overlapping ticks cannot send it twice. A failed send is not retried: it
   shows in Admin → Emails, and the report stays on the page. Later
   corrections change the page, not the email.
8. **Left out.** Deleted, unlisted and imported (`is_completed`) courses, and
   courses that ended before the migration was applied.

## Courses that were already running

Their original schedule and earlier changes were never kept. The migration
records what they have on the day it is applied and marks them `partial`; the
page and the email say that their counts are not complete.

Some earlier changes are in the "Course Updated" emails in `email_log`. This
script looks for them. It sends nothing, and only prints unless `--save` is
given, which adds what it found to the course's report as a separate "at
least" line, never mixed into the counts:

```sh
node scripts/recover-schedule-changes.mjs                    # every such course
node scripts/recover-schedule-changes.mjs --course "Python"  # titles containing this
node scripts/recover-schedule-changes.mjs --save
```

It needs `.env.local` and the database tunnel, as local development does. It
misses:

- everything before the email log began (2026-11-24);
- which other classes a bulk shift moved, and their notice: those emails only
  say how many;
- emails from before a course was renamed, or sent when its tutors had no
  email address on file;
- emails that fit two courses with the same title and tutor. It lists these.

For a course created since then, its first dates are in the "Course Request
Approved" or "New course" email in Admin → Emails. The script does not read
those. The database backups (every 6 hours, kept 60 days; `SELF_HOSTING.md`) hold the
whole schedule at each point, so they could fill more of the gap. Nothing
reads them for this yet.

## Where it lives

- Migration: `supabase/migrations/20261230120000_schedule_reports.sql`. Apply
  it **before** deploying this code: without it, saving a class fails, because
  `schedule_edit_id` is missing. The previous website version runs fine on it.
- Rules (pure, unit tested): `src/lib/scheduleReport.ts`; the email:
  `src/lib/scheduleReportEmail.ts`; reads, writes and sending:
  `src/lib/scheduleReportServer.ts`.
- `api/classes/[classId]` sets `course_classes.schedule_edit_id` to one new
  value for every class a save changes. That is how the log tells a bulk shift
  from separate edits.
- Cron: the "Schedule reports" step in `api/cron/class-reminders/route.ts`
  (`scheduleReports` in its response).
- Page: `ScheduleReportsMenu.tsx`, `api/admin/schedule-reports` (management).
- Recovery: `scripts/recover-schedule-changes.mjs`, `scripts/scheduleEmails.mjs`.
