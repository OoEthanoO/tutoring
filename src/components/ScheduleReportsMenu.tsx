"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import type { Notice, NoticeCounts, RecoveredChanges, ReportClass, ReportSlot, ScheduleReport } from "@/lib/scheduleReport";

type ManagedReport = {
  courseId: string;
  title: string;
  tutorNames: string[];
  ended: boolean;
  endsAt: string | null;
  partialSince: string | null;
  reportSentAt: string | null;
  recovered: RecoveredChanges | null;
  report: ScheduleReport;
};

const timeZone = "America/Toronto";

/** Every move the old emails show, including those whose notice they don't give. */
const recoveredMoves = (recovered: RecoveredChanges) => recovered.moves.total + recovered.movesWithUnknownNotice;

/**
 * Admin → Schedule reports (management only): how each published course's
 * classes compare with the schedule it was published with (SCHEDULE_REPORTS.md).
 */
export default function ScheduleReportsMenu() {
  const { t, locale } = useI18n();
  const [courses, setCourses] = useState<ManagedReport[] | null>(null);
  const [error, setError] = useState("");
  const [openCourseId, setOpenCourseId] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      try {
        const response = await fetch("/api/admin/schedule-reports");
        const data = (await response.json().catch(() => null)) as { courses?: ManagedReport[]; error?: string } | null;
        if (!response.ok) {
          setError(data?.error ?? t("Could not load the schedule reports."));
          setCourses([]);
          return;
        }
        setCourses(data?.courses ?? []);
      } catch {
        setError(t("Could not load the schedule reports."));
        setCourses([]);
      }
    };
    load();
  }, [t]);

  const day = (value: string) =>
    new Date(value).toLocaleDateString(locale, { timeZone, month: "short", day: "numeric", year: "numeric" });
  const dateTime = (value: string) =>
    new Date(value).toLocaleString(locale, {
      timeZone, weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
    });
  const slotText = (slot: ReportSlot) => t("{time} ({minutes} min)", { time: dateTime(slot.startsAt), minutes: slot.minutes });

  const noticeText: Record<Notice, string> = {
    early: t("24 hours or more ahead"),
    late: t("less than 24 hours ahead"),
    after_start: t("after it was due to start"),
  };
  const breakdown = (counts: NoticeCounts) =>
    [
      t("{count} with 24 hours' notice or more", { count: counts.early }),
      t("{count} with less than 24 hours' notice", { count: counts.late }),
      ...(counts.afterStart > 0 ? [t("{count} entered after the class was due to start", { count: counts.afterStart })] : []),
    ].join(" · ");

  const finalText = (lesson: ReportClass) => {
    if (!lesson.final) return t("Cancelled");
    const { published, final } = lesson;
    return published && Date.parse(published.startsAt) === Date.parse(final.startsAt) && published.minutes === final.minutes
      ? t("As published")
      : slotText(final);
  };
  const steps = (lesson: ReportClass) => [
    ...(lesson.added ? [t("Added {time}", { time: dateTime(lesson.added.changedAt) })] : []),
    ...lesson.steps.map((step) => {
      const entered = dateTime(step.changedAt);
      if (step.kind === "moved") {
        return t("Moved from {from} to {to}, entered {entered}, {notice}", {
          from: dateTime(step.from), to: dateTime(step.to), entered, notice: noticeText[step.notice],
        });
      }
      if (step.kind === "resized") {
        return t("Length changed from {from} to {to} min, entered {entered}", { from: step.fromMinutes, to: step.toMinutes, entered });
      }
      return t("Cancelled {entered}, {notice}", { entered, notice: noticeText[step.notice] });
    }),
  ];

  const cell = "border border-[var(--border)] px-2 py-1 text-left align-top";

  return (
    <section className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold text-[var(--foreground)]">{t("Schedule reports")}</h2>
        <p className="text-xs text-[var(--muted)]">
          {t("How each course's classes compare with the schedule it was published with. When a course ends, management gets its report by email. Notice is counted from when management entered the change here, not from when the tutor asked for it. Every move counts, even one that puts a class back. A class that was missed but never removed still shows on the final schedule. Only management can see this page.")}
        </p>
      </div>
      {error ? <p role="alert" className="text-xs text-red-500">{error}</p> : null}
      {courses === null ? <p className="text-xs text-[var(--muted)]">{t("Loading…")}</p> : null}
      {courses !== null && courses.length === 0 && !error ? (
        <p className="text-xs text-[var(--muted)]">{t("No course has a schedule report yet.")}</p>
      ) : null}
      <ul className="space-y-3">
        {(courses ?? []).map((course) => {
          const { report, recovered } = course;
          const isOpen = openCourseId === course.courseId;
          return (
            <li key={course.courseId} className="space-y-2 rounded-xl border border-[var(--border)] p-4">
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[var(--foreground)]">{course.title}</p>
                <p className="text-xs text-[var(--muted)]">
                  {[
                    ...course.tutorNames,
                    ...(course.endsAt
                      ? [course.ended ? t("ended {date}", { date: day(course.endsAt) }) : t("ends {date}", { date: day(course.endsAt) })]
                      : []),
                    ...(course.reportSentAt ? [t("email sent {date}", { date: day(course.reportSentAt) })] : []),
                  ].join(" · ")}
                </p>
              </div>
              <ul className="space-y-1 text-xs text-[var(--foreground)]">
                <li>{t("Classes: {published} published, {final} on the final schedule", { published: report.publishedCount, final: report.finalCount })}</li>
                <li>
                  {t("Cancelled: {count}", { count: report.cancellations.total })}
                  {report.cancellations.total > 0 ? <span className="text-[var(--muted)]"> ({breakdown(report.cancellations)})</span> : null}
                </li>
                <li>
                  {t("Moves: {moves} · classes moved: {classes} · edits: {edits}", {
                    moves: report.moves.total, classes: report.movedClassCount, edits: report.moveEdits,
                  })}
                  {report.moves.total > 0 ? <span className="text-[var(--muted)]"> ({breakdown(report.moves)})</span> : null}
                </li>
                {report.addedCount > 0 ? <li>{t("Added later: {count}", { count: report.addedCount })}</li> : null}
                {report.resizes > 0 ? <li>{t("Length changes: {count}", { count: report.resizes })}</li> : null}
                <li>{t("Ended up at a different time than published: {count}", { count: report.differentTimeCount })}</li>
              </ul>
              {course.partialSince ? (
                <p className="text-xs font-semibold text-amber-600">
                  {t("Not complete: this course was already running when schedule history began on {date}. “Published” means its schedule on that day, and earlier changes are not counted above.", { date: day(course.partialSince) })}
                </p>
              ) : null}
              {recovered ? (
                <div className="space-y-1 text-xs text-[var(--muted)]">
                  <p>{t("Before that, old update emails ({from} to {to}) show at least this much; the real numbers may be higher.", { from: day(recovered.from), to: day(recovered.to) })}</p>
                  <ul className="space-y-1">
                    <li>
                      {t("Cancelled: {count}", { count: recovered.cancellations.total })}
                      {recovered.cancellations.total > 0 ? ` (${breakdown(recovered.cancellations)})` : null}
                    </li>
                    <li>
                      {t("Moves: {moves} · edits: {edits}", { moves: recoveredMoves(recovered), edits: recovered.moveEdits })}
                      {recoveredMoves(recovered) > 0
                        ? ` (${[
                            breakdown(recovered.moves),
                            ...(recovered.movesWithUnknownNotice > 0
                              ? [t("{count} with unknown notice", { count: recovered.movesWithUnknownNotice })]
                              : []),
                          ].join(" · ")})`
                        : null}
                    </li>
                  </ul>
                </div>
              ) : null}
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setOpenCourseId(isOpen ? null : course.courseId)}
                className="rounded-full border border-[var(--border)] px-3 py-1 text-xs font-semibold text-[var(--foreground)] transition hover:border-[var(--foreground)]"
              >
                {isOpen ? t("Hide classes") : t("Show classes")}
              </button>
              {isOpen ? (
                <div className="space-y-2 overflow-x-auto">
                  <table className="w-full min-w-[640px] border-collapse text-xs text-[var(--foreground)]">
                    <thead>
                      <tr>
                        <th className={cell}>{t("Class")}</th>
                        <th className={cell}>{t("Published")}</th>
                        <th className={cell}>{t("Final schedule")}</th>
                        <th className={cell}>{t("Changes")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.classes.map((lesson) => (
                        <tr key={lesson.classId}>
                          <td className={cell}>{lesson.number ?? t("Added")}</td>
                          <td className={cell}>{lesson.published ? slotText(lesson.published) : t("Not published")}</td>
                          <td className={cell}>{finalText(lesson)}</td>
                          <td className={cell}>
                            {steps(lesson).map((line, index) => <p key={index}>{line}</p>)}
                            {steps(lesson).length === 0 ? t("None") : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {recovered && recovered.lines.length > 0 ? (
                    <ul className="list-disc space-y-1 pl-5 text-xs text-[var(--muted)]">
                      {recovered.lines.map((line, index) => <li key={index}>{dateTime(line.at)}: {line.text}</li>)}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
