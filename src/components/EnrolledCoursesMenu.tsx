import React, { useEffect, useState } from "react";
import Link from "next/link";
import { getCurrentUser, onAuthChange } from "@/lib/authClient";
import { MarkdownText } from "@/lib/parseMarkdown";
import { classDurationMinutes, classEndMs } from "@/lib/classTiming";
import CourseFeedbackCard from "@/components/CourseFeedbackCard";
import { CalendarIcon, SubjectIcon } from "@/components/CourseCard";
import { courseSchedule, courseSubject } from "@/lib/courseVisuals";
import { useI18n } from "@/lib/i18n/I18nProvider";
import type { TranslateVars } from "@/lib/i18n/lang";

type Translate = (english: string, vars?: TranslateVars) => string;

/** "Next class Wed, Dec 3, 6:00 PM", or where the course stands when there is none. */
const nextClassLine = (
  classes: { starts_at: string; duration_hours: number }[],
  nowMs: number,
  locale: string,
  t: Translate,
) => {
  const schedule = courseSchedule(classes, nowMs, classEndMs);
  const when = (at: Date) =>
    at.toLocaleString(locale, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  if (schedule.kind === "live") return t("A class is on right now");
  if (schedule.kind === "starts") return t("First class {when}", { when: when(schedule.at) });
  if (schedule.kind === "next") return t("Next class {when}", { when: when(schedule.at) });
  return t("All classes finished");
};

type StatusState = {
  type: "idle" | "error";
  message: string;
};

type CourseClass = {
  id: string;
  title: string;
  starts_at: string;
  duration_hours: number;
  created_at: string;
};

const sortClassesByStart = (classes: CourseClass[]) =>
  [...classes].sort(
    (a, b) =>
      new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime()
  );

type Course = {
  id: string;
  title: string;
  description: string | null;
  is_completed?: boolean;
  completed_start_date?: string | null;
  completed_end_date?: string | null;
  completed_class_count?: number | null;
  created_by_name?: string | null;
  created_by_email?: string | null;
  created_at: string;
  course_classes: CourseClass[];
  enrollment_status?: string | null;
  enrollment_rejection_reason?: string | null;
};

// `unknown` is the (translated) word shown when there is no date.
const formatCompletedDate = (value: string | null | undefined, locale: string, unknown: string) => {
  if (!value) {
    return unknown;
  }
  const parsed = new Date(`${value}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }
  return parsed.toLocaleDateString(locale);
};

export default function EnrolledCoursesMenu() {
  const { t, locale } = useI18n();
  const [userId, setUserId] = useState<string | null>(null);
  // Courses are stored with the user they were loaded for, so a user switch
  // never shows the previous user's list while the new one loads.
  const [loadedCourses, setLoadedCourses] = useState<{
    forUserId: string | null;
    list: Course[];
  }>({ forUserId: null, list: [] });
  const courses = loadedCourses.forUserId === userId ? loadedCourses.list : [];
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [status, setStatus] = useState<StatusState>({
    type: "idle",
    message: "",
  });
  const [isLoadingCourses, setIsLoadingCourses] = useState(false);

  useEffect(() => {
    const load = async () => {
      const user = await getCurrentUser();
      setUserId(user?.id ?? null);
    };

    load();

    return onAuthChange(load);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!userId) {
      return;
    }

    const loadCourses = async () => {
      setIsLoadingCourses(true);
      const response = await fetch("/api/enrolled");
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: string }
          | null;
        setStatus({
          type: "error",
          message: payload?.error ?? t("Unable to load enrolled courses."),
        });
        setIsLoadingCourses(false);
        return;
      }

      const data = (await response.json()) as { courses: Course[] };
      setLoadedCourses({ forUserId: userId, list: data.courses ?? [] });
      setIsLoadingCourses(false);
    };

    loadCourses();
  }, [userId, t]);

  if (!userId) {
    return null;
  }

  return (
    <section className="space-y-6 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
      <header className="space-y-1">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--muted)]">
          {t("Courses")}
        </p>
        <h2 className="text-2xl font-semibold tracking-tight text-[var(--foreground)]">
          {t("My enrollments")}
        </h2>
      </header>

      <CourseFeedbackCard key={userId} />

      {status.type === "error" ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-400">
          {status.message}
        </div>
      ) : null}

      {isLoadingCourses ? (
        <p className="text-sm text-[var(--muted)]">{t("Loading courses...")}</p>
      ) : null}

      {!isLoadingCourses && courses.length === 0 ? (
        <p className="text-sm text-[var(--muted)]">
          {t("You are not enrolled in any courses yet.")}
        </p>
      ) : null}

      <div className="space-y-3">
        {courses.map((course) => {
          const ongoing = (course.course_classes ?? []).some((cls) => {
            const start = new Date(cls.starts_at).getTime();
            if (Number.isNaN(start)) return false;
            const end = classEndMs(start, cls.duration_hours);
            return nowMs >= start && nowMs <= end;
          });
          
          return (
            <div
              key={course.id}
              className={`space-y-4 rounded-xl border px-4 py-4 ${
                ongoing ? "border-amber-400 animate-pulse" : "border-[var(--border)]"
              }`}
            >
            <div>
              <div
                className="flex items-start justify-between gap-4"
                style={{ "--subject": courseSubject(course.title).color } as React.CSSProperties}
              >
                <span className="course-banner grid h-11 w-11 shrink-0 place-items-center rounded-xl text-[var(--subject)]">
                  <SubjectIcon subject={courseSubject(course.title).key} className="h-6 w-6" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-base font-semibold text-[var(--foreground)]">
                    {course.title}
                  </p>
                  <p className="text-sm text-[var(--muted)]">
                    {t("Tutor: {name}", {
                      name: course.created_by_name || course.created_by_email || t("Unknown tutor"),
                    })}
                  </p>
                </div>
                {course.enrollment_status === "pending" ? (
                  <span className="shrink-0 inline-block rounded-full border border-amber-400 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-700 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-400">
                    {t("Under Review")}
                  </span>
                ) : course.enrollment_status === "rejected" ? (
                  <span className="shrink-0 inline-block rounded-full border border-red-300 bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-600 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-400">
                    {t("Rejected")}
                  </span>
                ) : (
                  <span className="shrink-0 inline-block rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-400">
                    {t("Enrolled")}
                  </span>
                )}
              </div>
              {course.enrollment_status === "rejected" && (
                <div className="mt-3 space-y-2 text-xs text-[var(--foreground)]">
                  {course.enrollment_rejection_reason && <p className="whitespace-pre-wrap break-words">{t("Reason: {reason}", { reason: course.enrollment_rejection_reason })}</p>}
                  <Link href="/?menu=all_courses" className="font-semibold underline underline-offset-2">{t("View courses and re-enroll")}</Link>
                </div>
              )}
              {course.description ? (
                <div className="mt-3 text-xs text-[var(--muted)]">
                  <MarkdownText text={course.description} />
                </div>
              ) : null}
            </div>

            <div className="space-y-2">
              {course.is_completed ? (
                <p className="text-xs text-[var(--muted)]">
                  {t("Completed course: {start} to {end} · {count} classes", {
                    start: formatCompletedDate(course.completed_start_date, locale, t("Unknown")),
                    end: formatCompletedDate(course.completed_end_date, locale, t("Unknown")),
                    count: course.completed_class_count ?? 0,
                  })}
                </p>
              ) : course.course_classes?.length ? (
                // The next class is what a student needs; the whole schedule opens under it.
                <details className="group text-sm">
                  <summary className="flex cursor-pointer list-none items-center gap-2 font-medium text-[var(--foreground)]">
                    <CalendarIcon className="h-4 w-4 shrink-0 text-[var(--muted)]" />
                    <span>{nextClassLine(course.course_classes, nowMs, locale, t)}</span>
                    <span className="text-[var(--muted)] underline underline-offset-2 group-open:hidden">
                      {t("Show all {count}", { count: course.course_classes.length })}
                    </span>
                    <span className="hidden text-[var(--muted)] underline underline-offset-2 group-open:inline">
                      {t("Hide")}
                    </span>
                  </summary>
                  <ul className="mt-2 space-y-1 text-sm text-[var(--muted)]">
                    {sortClassesByStart(course.course_classes).map((courseClass) => (
                      <li key={courseClass.id}>
                        {courseClass.title} ·{" "}
                        {new Date(courseClass.starts_at).toLocaleString(locale)} ·{" "}
                        {t("{minutes} min", { minutes: classDurationMinutes(courseClass.duration_hours) })}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : (
                <p className="text-xs text-[var(--muted)]">{t("No classes yet.")}</p>
              )}
            </div>
          </div>
        )})}
      </div>
    </section>
  );
}
