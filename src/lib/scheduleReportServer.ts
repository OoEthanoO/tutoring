import type { SupabaseClient } from "@supabase/supabase-js";
import { sendBccEmail } from "@/lib/notificationsServer";
import { founderEmails } from "@/lib/roles";
import { chunks, fetchAllRows, idChunkSize } from "@/lib/supabasePaging";
import {
  buildScheduleReport,
  parseRecoveredChanges,
  publishedChangeIdFor,
  scheduleEndMs,
  shouldSendScheduleReport,
  type RecoveredChanges,
  type ReportCourse,
  type ScheduleChangeRow,
  type ScheduleReport,
  type ScheduleTrackingRow,
} from "@/lib/scheduleReport";
import { scheduleReportEmail } from "@/lib/scheduleReportEmail";

/**
 * Database reads and writes for the schedule reports (SCHEDULE_REPORTS.md).
 * The rules themselves are in scheduleReport.ts.
 */

type CourseRow = ReportCourse & {
  id: string;
  title: string | null;
  created_by_name: string | null;
  co_tutor_name: string | null;
};

const courseColumns =
  "id, title, deleted_at, is_completed, coming_soon, unlisted, created_by_name, created_by_email, co_tutor_name, course_classes(starts_at, duration_hours)";
const changeColumns =
  "id, course_id, class_id, edit_id, kind, old_starts_at, new_starts_at, old_duration_hours, new_duration_hours, changed_at";
const trackingColumns = "course_id, published_change_id, tracked_from, partial, recovered, report_sent_at";

const courseTitle = (course: { title: string | null }) => String(course.title ?? "").trim() || "Untitled course";
const tutorNames = (course: CourseRow) =>
  [course.created_by_name, course.co_tutor_name].map((name) => String(name ?? "").trim()).filter(Boolean);

const siteUrl = () =>
  String(process.env.NEXT_PUBLIC_SITE_URL ?? "").trim().replace(/\/+$/, "") || "https://learn.ethanyanxu.com";

const loadCourses = async (client: SupabaseClient): Promise<CourseRow[]> =>
  (await fetchAllRows<CourseRow>((from, to) =>
    client.from("courses").select(courseColumns).is("deleted_at", null)
      .order("id", { ascending: true }).range(from, to)
  )).filter((course) => !course.is_completed && course.unlisted !== true);

const loadTracking = async (client: SupabaseClient): Promise<Map<string, ScheduleTrackingRow>> => {
  const rows = await fetchAllRows<ScheduleTrackingRow>((from, to) =>
    client.from("course_schedule_tracking").select(trackingColumns)
      .order("course_id", { ascending: true }).range(from, to)
  );
  return new Map(rows.map((row) => [String(row.course_id), row]));
};

const loadChanges = async (client: SupabaseClient, courseIds: string[]): Promise<Map<string, ScheduleChangeRow[]>> => {
  const byCourse = new Map<string, ScheduleChangeRow[]>();
  for (const piece of chunks(courseIds, idChunkSize)) {
    const rows = await fetchAllRows<ScheduleChangeRow>((from, to) =>
      client.from("course_schedule_changes").select(changeColumns).in("course_id", piece)
        .order("id", { ascending: true }).range(from, to)
    );
    for (const row of rows) {
      const list = byCourse.get(String(row.course_id)) ?? [];
      list.push(row);
      byCourse.set(String(row.course_id), list);
    }
  }
  return byCourse;
};

// --- The cron ---------------------------------------------------------------

export type ScheduleReportResult = { publishedCourseIds: string[]; reportedCourseIds: string[]; errors: string[] };

/**
 * Each tick: fixes the published schedule of courses that have just opened,
 * and emails management the report of each course that has just ended. The
 * course is claimed (report_sent_at) before sending, so overlapping ticks
 * cannot send it twice; a failed send is reported, not retried, since the
 * report also stays on the site and the failure shows in Admin -> Emails.
 */
export const runScheduleReports = async (
  client: SupabaseClient,
  nowMs: number,
  options: { timeZone: string; emailEnabled: boolean }
): Promise<ScheduleReportResult> => {
  const result: ScheduleReportResult = { publishedCourseIds: [], reportedCourseIds: [], errors: [] };
  const [courses, tracking] = await Promise.all([loadCourses(client), loadTracking(client)]);

  // Only courses that could need something now have their changes loaded.
  const mayPublish = courses.filter((course) => !tracking.has(course.id) && (course.course_classes?.length ?? 0) > 0);
  const mayReport = options.emailEnabled
    ? courses.filter((course) => {
        const row = tracking.get(course.id);
        if (!row) return false;
        // With no class left, only the change log knows when it was to end.
        return (course.course_classes?.length ?? 0) === 0
          ? !row.report_sent_at
          : shouldSendScheduleReport(course, row, [], nowMs);
      })
    : [];
  const changes = await loadChanges(client, [...mayPublish, ...mayReport].map((course) => course.id));

  for (const course of mayPublish) {
    const publishedChangeId = publishedChangeIdFor(course, changes.get(course.id) ?? [], nowMs);
    if (publishedChangeId === null) continue;
    const { error } = await client.from("course_schedule_tracking").upsert(
      { course_id: course.id, published_change_id: publishedChangeId },
      { onConflict: "course_id", ignoreDuplicates: true }
    );
    if (error) result.errors.push(`Could not save the published schedule of course ${course.id}: ${error.message}`);
    else result.publishedCourseIds.push(course.id);
  }

  for (const course of mayReport) {
    const row = tracking.get(course.id) as ScheduleTrackingRow;
    const rows = changes.get(course.id) ?? [];
    if (!shouldSendScheduleReport(course, row, rows, nowMs)) continue;

    const claim = client.from("course_schedule_tracking")
      .update({ report_sent_at: new Date(nowMs).toISOString() }).eq("course_id", course.id);
    const { data: claimed, error: claimError } = await (row.report_sent_at
      ? claim.eq("report_sent_at", row.report_sent_at)
      : claim.is("report_sent_at", null)
    ).select("course_id");
    if (claimError) {
      result.errors.push(`Could not claim the schedule report of course ${course.id}: ${claimError.message}`);
      continue;
    }
    if (!claimed || claimed.length === 0) continue;

    const { subject, html } = scheduleReportEmail({
      title: courseTitle(course),
      tutorNames: tutorNames(course),
      report: buildScheduleReport(rows, row.published_change_id),
      partialSince: row.partial ? row.tracked_from : null,
      recovered: parseRecoveredChanges(row.recovered),
      siteUrl: siteUrl(),
      timeZone: options.timeZone,
    });
    const { failed } = await sendBccEmail(founderEmails, subject, html);
    result.reportedCourseIds.push(course.id);
    for (const failure of failed) {
      result.errors.push(`Schedule report to ${failure.email} failed: ${failure.reason}`);
    }
  }
  return result;
};

// --- Management -------------------------------------------------------------

export type ManagedScheduleReport = {
  courseId: string;
  title: string;
  tutorNames: string[];
  ended: boolean;
  /** When the last class ends or ended. */
  endsAt: string | null;
  /** Set when the course was already running when tracking began. */
  partialSince: string | null;
  reportSentAt: string | null;
  recovered: RecoveredChanges | null;
  report: ScheduleReport;
};

/** Every published course's comparison so far: running ones first, then the latest to end. */
export const loadManagementScheduleReports = async (
  client: SupabaseClient,
  nowMs: number
): Promise<ManagedScheduleReport[]> => {
  const [courses, tracking] = await Promise.all([loadCourses(client), loadTracking(client)]);
  const tracked = courses.filter((course) => tracking.has(course.id));
  const changes = await loadChanges(client, tracked.map((course) => course.id));

  return tracked
    .flatMap((course): { endMs: number; item: ManagedScheduleReport }[] => {
      const row = tracking.get(course.id) as ScheduleTrackingRow;
      const rows = changes.get(course.id) ?? [];
      const endMs = scheduleEndMs(course, rows);
      // Over before tracking began: there is nothing to compare.
      if (endMs === null || endMs <= Date.parse(row.tracked_from)) return [];
      return [{ endMs, item: {
        courseId: course.id,
        title: courseTitle(course),
        tutorNames: tutorNames(course),
        ended: endMs <= nowMs,
        endsAt: new Date(endMs).toISOString(),
        partialSince: row.partial ? row.tracked_from : null,
        reportSentAt: row.report_sent_at,
        recovered: parseRecoveredChanges(row.recovered),
        report: buildScheduleReport(rows, row.published_change_id),
      } }];
    })
    .sort((left, right) =>
      Number(left.item.ended) - Number(right.item.ended) ||
      (left.item.ended ? right.endMs - left.endMs : left.endMs - right.endMs))
    .map(({ item }) => item);
};
