import { classDurationMinutes, classEndMs } from "@/lib/classTiming";
import { scheduleQuietPeriodMs } from "@/lib/courseScheduleDigest";
import { courseEndMs } from "@/lib/courseFeedback";
import { isComingSoonCourse, type ComingSoonCourse } from "@/lib/comingSoon";
import { isUnlistedCourse } from "@/lib/unlistedCourses";

/**
 * Published versus actual class times (SCHEDULE_REPORTS.md). Pure rules,
 * shared by the class-reminders cron, the management page and the email, and
 * unit tested.
 *
 * The database writes one row to course_schedule_changes for every class that
 * is added, moved, resized or removed. The rows up to a course's
 * published_change_id built the schedule it was published with; every later
 * row is a change this report counts, including one that undoes another.
 */

const HOUR_MS = 60 * 60 * 1000;
export const LATE_NOTICE_HOURS = 24;

export type ScheduleChangeKind = "initial" | "added" | "moved" | "resized" | "removed";

/** A row of public.course_schedule_changes. */
export type ScheduleChangeRow = {
  id: number;
  course_id: string;
  class_id: string;
  edit_id: string;
  kind: ScheduleChangeKind;
  old_starts_at: string | null;
  new_starts_at: string | null;
  old_duration_hours: number | string | null;
  new_duration_hours: number | string | null;
  changed_at: string;
};

/** A row of public.course_schedule_tracking. */
export type ScheduleTrackingRow = {
  course_id: string;
  published_change_id: number;
  tracked_from: string;
  partial: boolean;
  recovered: unknown;
  report_sent_at: string | null;
};

type ClassTimes = { starts_at: string | null; duration_hours?: unknown };
export type ReportCourse = Omit<ComingSoonCourse, "course_classes"> & {
  deleted_at?: string | null;
  unlisted?: boolean | null;
  course_classes?: ClassTimes[] | null;
};

/**
 * How far ahead a change was entered on the site: 24 hours or more, less, or
 * only after the class was due to start. It is when management entered the
 * change, not when the tutor asked for it, which the site cannot see.
 */
export type Notice = "early" | "late" | "after_start";

const noticeFor = (startMs: number, changedAtMs: number): Notice => {
  const ahead = startMs - changedAtMs;
  if (ahead < 0) return "after_start";
  return ahead >= LATE_NOTICE_HOURS * HOUR_MS ? "early" : "late";
};

export type NoticeCounts = { total: number; early: number; late: number; afterStart: number };
const noCounts = (): NoticeCounts => ({ total: 0, early: 0, late: 0, afterStart: 0 });
const count = (counts: NoticeCounts, notice: Notice) => {
  counts.total += 1;
  if (notice === "early") counts.early += 1;
  else if (notice === "late") counts.late += 1;
  else counts.afterStart += 1;
};

export type ReportSlot = { startsAt: string; minutes: number };
export type ReportStep =
  | { kind: "moved"; from: string; to: string; changedAt: string; notice: Notice }
  | { kind: "resized"; fromMinutes: number; toMinutes: number; changedAt: string }
  | { kind: "removed"; from: string; changedAt: string; notice: Notice };

export type ReportClass = {
  classId: string;
  /** Its place in the published schedule, or null for a class added later. */
  number: number | null;
  /** What was published; null for a class added later. */
  published: ReportSlot | null;
  /** For a class added later: when it was first set for, and when it was added. */
  added: (ReportSlot & { changedAt: string }) | null;
  /** Its last scheduled time; null when it was cancelled. */
  final: ReportSlot | null;
  steps: ReportStep[];
};

export type ScheduleReport = {
  classes: ReportClass[];
  publishedCount: number;
  finalCount: number;
  addedCount: number;
  /** Published classes, not cancelled, whose last scheduled time is not the published one. */
  differentTimeCount: number;
  /** Every time a class was moved: a class moved three times counts three times. */
  moves: NoticeCounts;
  /** How many saves those moves took: one save can shift many classes. */
  moveEdits: number;
  /** How many different classes were moved at least once. */
  movedClassCount: number;
  cancellations: NoticeCounts;
  /** Changes to a class's length alone. */
  resizes: number;
};

const slot = (startsAt: string | null, hours: unknown): ReportSlot | null =>
  startsAt ? { startsAt, minutes: classDurationMinutes(hours) } : null;

const slotMs = (value: ReportSlot | null) => (value ? Date.parse(value.startsAt) : Number.POSITIVE_INFINITY);

/** Replays a course's change log into the comparison. */
export const buildScheduleReport = (
  rows: readonly ScheduleChangeRow[],
  publishedChangeId: number
): ScheduleReport => {
  const ordered = [...rows].sort((left, right) => left.id - right.id);
  const current = new Map<string, ReportSlot>();
  const byClass = new Map<string, ReportClass>();

  for (const row of ordered.filter((item) => item.id <= publishedChangeId)) {
    const next = slot(row.new_starts_at, row.new_duration_hours);
    if (row.kind === "removed" || !next) current.delete(row.class_id);
    else current.set(row.class_id, next);
  }
  Array.from(current.entries())
    .sort(([, left], [, right]) => slotMs(left) - slotMs(right))
    .forEach(([classId, published], index) => {
      byClass.set(classId, { classId, number: index + 1, published, added: null, final: published, steps: [] });
    });

  const moves = noCounts(), cancellations = noCounts();
  const moveEdits = new Set<string>(), movedClasses = new Set<string>();
  let addedCount = 0, resizes = 0;

  for (const row of ordered.filter((item) => item.id > publishedChangeId)) {
    const changedAtMs = Date.parse(row.changed_at);
    const next = slot(row.new_starts_at, row.new_duration_hours);
    if (row.kind === "added" || row.kind === "initial") {
      if (!next) continue;
      addedCount += 1;
      byClass.set(row.class_id, {
        classId: row.class_id, number: null, published: null,
        added: { ...next, changedAt: row.changed_at }, final: next, steps: [],
      });
      continue;
    }
    const lesson = byClass.get(row.class_id);
    if (!lesson || !row.old_starts_at) continue;

    if (row.kind === "moved" && next) {
      // Moving a class forward can leave families less notice than its old
      // time suggests, so the earlier of the two times decides.
      const notice = noticeFor(Math.min(Date.parse(row.old_starts_at), Date.parse(next.startsAt)), changedAtMs);
      lesson.steps.push({ kind: "moved", from: row.old_starts_at, to: next.startsAt, changedAt: row.changed_at, notice });
      lesson.final = next;
      count(moves, notice);
      moveEdits.add(row.edit_id);
      movedClasses.add(row.class_id);
    } else if (row.kind === "resized" && next) {
      lesson.steps.push({
        kind: "resized", fromMinutes: classDurationMinutes(row.old_duration_hours), toMinutes: next.minutes, changedAt: row.changed_at,
      });
      lesson.final = next;
      resizes += 1;
    } else if (row.kind === "removed") {
      const notice = noticeFor(Date.parse(row.old_starts_at), changedAtMs);
      lesson.steps.push({ kind: "removed", from: row.old_starts_at, changedAt: row.changed_at, notice });
      lesson.final = null;
      count(cancellations, notice);
    }
  }

  const classes = Array.from(byClass.values()).sort(
    (left, right) => slotMs(left.published ?? left.added) - slotMs(right.published ?? right.added)
  );
  return {
    classes,
    publishedCount: classes.filter((lesson) => lesson.published).length,
    finalCount: classes.filter((lesson) => lesson.final).length,
    addedCount,
    differentTimeCount: classes.filter((lesson) =>
      lesson.published && lesson.final && slotMs(lesson.published) !== slotMs(lesson.final)).length,
    moves,
    moveEdits: moveEdits.size,
    movedClassCount: movedClasses.size,
    cancellations,
    resizes,
  };
};

const lastChange = (rows: readonly ScheduleChangeRow[]) =>
  rows.reduce<ScheduleChangeRow | null>((latest, row) => (!latest || row.id > latest.id ? row : latest), null);

/**
 * The last change that belongs to the published schedule, or null while the
 * course is not published yet.
 *
 * A course is published once families can enroll in it (it is not "Coming
 * soon") and its schedule has then stayed the same for 20 minutes. So typing
 * the dates in one by one, or fixing a mistake straight after creating the
 * course, is not a change of schedule.
 */
export const publishedChangeIdFor = (
  course: ReportCourse,
  rows: readonly ScheduleChangeRow[],
  nowMs: number
): number | null => {
  if (course.deleted_at || course.is_completed || isUnlistedCourse(course) || isComingSoonCourse(course)) return null;
  const latest = lastChange(rows);
  return latest && nowMs - Date.parse(latest.changed_at) >= scheduleQuietPeriodMs ? latest.id : null;
};

/** When a course's schedule is over: its last class's end, or, with every class cancelled, the last date it had. */
export const scheduleEndMs = (course: ReportCourse, rows: readonly ScheduleChangeRow[]): number | null => {
  const remaining = courseEndMs(course.course_classes);
  if (remaining !== null) return remaining;
  const cancelled = rows
    .filter((row) => row.kind === "removed" && row.old_starts_at)
    .map((row) => classEndMs(Date.parse(String(row.old_starts_at)), row.old_duration_hours));
  return cancelled.length ? Math.max(...cancelled) : null;
};

/**
 * Whether the cron should email the report now: the course has ended and its
 * schedule has been left alone for 20 minutes. It goes once, unless classes
 * added afterwards make the course end a second time.
 */
export const shouldSendScheduleReport = (
  course: ReportCourse,
  tracking: ScheduleTrackingRow,
  rows: readonly ScheduleChangeRow[],
  nowMs: number
): boolean => {
  if (course.deleted_at || course.is_completed || isUnlistedCourse(course)) return false;
  const endMs = scheduleEndMs(course, rows);
  if (endMs === null || endMs > nowMs) return false;
  // It was over before anything was tracked: there is nothing to compare.
  if (endMs <= Date.parse(tracking.tracked_from)) return false;
  if (tracking.report_sent_at && endMs <= Date.parse(tracking.report_sent_at)) return false;
  const latest = lastChange(rows);
  return !latest || nowMs - Date.parse(latest.changed_at) >= scheduleQuietPeriodMs;
};

// --- Changes recovered from old emails ---------------------------------------

/**
 * What scripts/recover-schedule-changes.mjs saved for a course that was
 * already running when tracking began. Always shown apart from the counts
 * above and always as "at least", since emails do not hold everything.
 */
export type RecoveredChanges = {
  from: string;
  to: string;
  moves: NoticeCounts;
  moveEdits: number;
  /** Moved in a bulk shift whose email gave no dates or notice for them. */
  movesWithUnknownNotice: number;
  cancellations: NoticeCounts;
  addedCount: number;
  lines: { at: string; text: string }[];
};

const isCounts = (value: unknown): value is NoticeCounts => {
  const counts = value as NoticeCounts | null;
  return Boolean(counts) && typeof counts === "object" &&
    [counts?.total, counts?.early, counts?.late, counts?.afterStart].every((item) => typeof item === "number");
};

export const parseRecoveredChanges = (value: unknown): RecoveredChanges | null => {
  if (!value || typeof value !== "object") return null;
  const data = value as RecoveredChanges;
  const usable =
    typeof data.from === "string" && typeof data.to === "string" && isCounts(data.moves) && isCounts(data.cancellations) &&
    typeof data.moveEdits === "number" && typeof data.movesWithUnknownNotice === "number" &&
    typeof data.addedCount === "number" && Array.isArray(data.lines) &&
    data.lines.every((line) => typeof line?.at === "string" && typeof line?.text === "string");
  return usable ? data : null;
};
