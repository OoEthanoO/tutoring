"use client";
import { enrollmentBlocksApplication } from "@/lib/enrollmentRequests";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ClientUser, getCurrentUser, onAuthChange } from "@/lib/authClient";
import { setHasUnsavedData } from "@/lib/unsavedData";
import { coursePath } from "@/lib/courseLinks";
import { classEndMs } from "@/lib/classTiming";
import { MarkdownText } from "@/lib/parseMarkdown";
import { useNotification } from "./Notification";
import StudentApplicationForm from "./StudentApplicationForm";
import { isFounder, resolveUserRole } from "@/lib/roles";
import { formatPaidFee } from "@/lib/paidCourses";
import { isComingSoonCourse } from "@/lib/comingSoon";
import CourseCard, { CalendarIcon, SubjectIcon } from "./CourseCard";
import { courseSubject, type CourseSubject, type CourseSubjectKey } from "@/lib/courseVisuals";
import { useI18n } from "@/lib/i18n/I18nProvider";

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

const getClassTimes = (startsAt: string, durationHours: number = 1) => {
  const start = new Date(startsAt);
  const end = new Date(classEndMs(start.getTime(), durationHours));
  return { start, end };
};

const formatClassSchedule = (start: Date, end: Date, locale: string) => {
  const date = start.toLocaleDateString(locale);
  const startTime = start.toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
  });
  const endTime = end.toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
  });
  return `${date} · ${startTime} - ${endTime}`;
};

const getClassTimeStyle = (start: Date, end: Date) => {
  const now = new Date();
  if (now >= start && now <= end) {
    return "text-amber-400 animate-pulse";
  }
  if (end < now) {
    return "text-emerald-400 line-through";
  }
  return "text-[var(--muted)]";
};

type Course = {
  id: string;
  coming_soon?: boolean | null;
  title: string;
  description: string | null;
  is_completed?: boolean;
  completed_start_date?: string | null;
  completed_end_date?: string | null;
  completed_class_count?: number | null;
  max_students?: number | null;
  donation_fee: number | null;
  grade_level?: number | null;
  // Paid course: families pay `paid_fee` straight to the tutor. The tutor's
  // payment note is sent only to signed-in users.
  is_paid?: boolean;
  paid_fee?: number | null;
  payment_note?: string | null;
  enrollment_count?: number;
  created_by_name?: string | null;
  created_by_email?: string | null;
  created_by_strike_count?: number;
  created_at: string;
  course_classes: CourseClass[];
  enrollment_status?: "pending" | "approved" | "rejected" | "enrolled" | null;
  enrollment_rejection_reason?: string | null;
  donation_link?: string | null;
  co_tutor_name?: string | null;
  co_tutor_email?: string | null;
};

// `unknown` is the (translated) word shown when there is no date.
const formatCompletedDate = (value: string | null | undefined, locale: string, unknown: string) => {
  if (!value) {
    return unknown;
  }
  const [y, m, d] = value.split("-").map(Number);
  const parsed = new Date(y, m - 1, d);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }
  return parsed.toLocaleDateString(locale);
};

const sortCoursesByFirstClassDesc = (left: Course, right: Course) => {
  const getFirstClassTime = (course: Course) => {
    if (course.is_completed && course.completed_start_date) {
      const completedAt = new Date(`${course.completed_start_date}T00:00:00`);
      return completedAt.getTime();
    }

    const classStarts = (course.course_classes ?? [])
      .map((item) => new Date(item.starts_at).getTime())
      .filter((value) => Number.isFinite(value));
    if (classStarts.length > 0) {
      return Math.min(...classStarts);
    }

    return Number.NEGATIVE_INFINITY;
  };

  const leftFirst = getFirstClassTime(left);
  const rightFirst = getFirstClassTime(right);

  if (leftFirst !== rightFirst) {
    return rightFirst - leftFirst; // Latest first
  }

  const leftCreated = new Date(left.created_at).getTime();
  const rightCreated = new Date(right.created_at).getTime();
  if (Number.isFinite(leftCreated) && Number.isFinite(rightCreated)) {
    if (leftCreated !== rightCreated) {
      return rightCreated - leftCreated;
    }
  }

  return left.title.localeCompare(right.title);
};
const sortCoursesByCreationDateDesc = (left: Course, right: Course) => {
  const leftCreated = new Date(left.created_at).getTime();
  const rightCreated = new Date(right.created_at).getTime();
  if (Number.isFinite(leftCreated) && Number.isFinite(rightCreated)) {
    if (leftCreated !== rightCreated) {
      return rightCreated - leftCreated;
    }
  }

  return left.title.localeCompare(right.title);
};

const formatDateOnlyFromTimestamp = (value: number, locale: string, unknown: string) => {
  if (!Number.isFinite(value)) {
    return unknown;
  }
  return new Date(value).toLocaleDateString(locale);
};

const getCompletedCourseSummary = (course: Course, locale: string, unknown: string) => {
  if (course.is_completed) {
    return {
      startLabel: formatCompletedDate(course.completed_start_date, locale, unknown),
      endLabel: formatCompletedDate(course.completed_end_date, locale, unknown),
      classCount: course.completed_class_count ?? 0,
    };
  }

  const classStarts = (course.course_classes ?? [])
    .map((item) => new Date(item.starts_at).getTime())
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => a - b);

  const startLabel =
    classStarts.length > 0
      ? formatDateOnlyFromTimestamp(classStarts[0], locale, unknown)
      : unknown;
  const endLabel =
    classStarts.length > 0
      ? formatDateOnlyFromTimestamp(classStarts[classStarts.length - 1], locale, unknown)
      : unknown;

  return {
    startLabel,
    endLabel,
    classCount: classStarts.length,
  };
};

function FilterChip({
  active,
  color,
  onClick,
  children,
}: {
  active: boolean;
  color?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      style={color ? ({ "--subject": color } as CSSProperties) : undefined}
      className={
        active
          ? "inline-flex items-center gap-1.5 rounded-full border border-[var(--foreground)] bg-[var(--foreground)] px-3.5 py-1.5 text-sm font-semibold text-[var(--background)] transition"
          : `inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-1.5 text-sm font-medium transition hover:border-[var(--foreground)] ${
              color ? "text-[var(--subject)]" : "text-[var(--foreground)]"
            }`
      }
    >
      {children}
    </button>
  );
}

function CourseSection({
  title,
  count,
  hint,
  children,
}: {
  title: string;
  count: number;
  hint: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-lg font-semibold text-[var(--foreground)]">
          {title} <span className="font-normal text-[var(--muted)]">{count}</span>
        </h3>
        <p className="text-sm text-[var(--muted)]">{hint}</p>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">{children}</div>
    </div>
  );
}

function CourseLink({ id }: { id: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const [manualLink, setManualLink] = useState("");
  const copy = async () => {
    const url = new URL(coursePath(id), window.location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setManualLink("");
    } catch {
      setManualLink(url);
    }
  };
  return (
    <div className="min-w-0">
      <button type="button" onClick={copy} className="inline-flex min-h-10 items-center gap-1.5 text-sm font-medium text-[var(--foreground)] hover:underline">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="h-4 w-4">
          <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7L12 5M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7L12 19" />
        </svg>
        <span aria-live="polite">{copied ? t("Course link copied") : t("Copy course link")}</span>
      </button>
      {manualLink && (
        <input readOnly autoFocus aria-label={t("Course link")} value={manualLink}
          onFocus={event => event.currentTarget.select()} onClick={event => event.currentTarget.select()}
          className="block w-full rounded border border-[var(--border)] p-2 text-sm" />
      )}
    </div>
  );
}

export default function CoursesMenu({ initialCourseId = null }: { initialCourseId?: string | null }) {
  const { t, locale } = useI18n();
  const [user, setUser] = useState<ClientUser | null>(null);
  const userId = user?.id ?? null;
  const [courses, setCourses] = useState<Course[]>([]);
  const [selectedId, setSelectedId] = useState(initialCourseId);
  const selectedCourse = courses.find(course => course.id === selectedId) ?? null;
  const setSelectedCourse = (course: Course | null) => {
    setSelectedId(course?.id ?? null);
    const url = new URL(window.location.href);
    if (course) url.searchParams.set("course_id", course.id);
    else url.searchParams.delete("course_id");
    window.history.replaceState(null, "", url);
  };
  const protectApplication = Boolean(userId && selectedCourse);
  const [isEnrolling, setIsEnrolling] = useState(false);
  const [hasOpenedDonationLink, setHasOpenedDonationLink] = useState(false);
  const [hasSentPayment, setHasSentPayment] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => new Date().getTime());
  const [status, setStatus] = useState<StatusState>({
    type: "idle",
    message: "",
  });
  const { showNotification } = useNotification();
  const [isLoadingCourses, setIsLoadingCourses] = useState(false);
  const [hideTutorNames, setHideTutorNames] = useState(false);
  const [query, setQuery] = useState("");
  const [subjectFilter, setSubjectFilter] = useState<CourseSubjectKey | null>(null);
  const [openOnly, setOpenOnly] = useState(false);
  const [showCompleted, setShowCompleted] = useState(false);
  const isFounderUser = user ? isFounder(resolveUserRole(user.email, user.role)) : false;

  const getTutorDisplayName = (course: Course) => {
    if (isFounderUser && hideTutorNames) return t("Tutor Hidden");
    
    const primaryName = course.created_by_name || course.created_by_email || t("Not Determined");
    if (course.co_tutor_name || course.co_tutor_email) {
      const secondaryName = course.co_tutor_name || course.co_tutor_email || "";
      return t("{first} and {second}", { first: primaryName, second: secondaryName });
    }
    return primaryName;
  };

  const modalScrollRef = useRef<HTMLDivElement>(null);
  const backdropClickedRef = useRef(false);

  useEffect(() => {
    setHasUnsavedData("courses-menu", protectApplication);
    return () => setHasUnsavedData("courses-menu", false);
  }, [protectApplication]);

  useEffect(() => {
    if (selectedCourse && modalScrollRef.current) {
      modalScrollRef.current.scrollTop = 0;
    }
  }, [selectedCourse]);

  useEffect(() => {
    if (selectedCourse) {
      const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
      document.body.style.paddingRight = `${scrollbarWidth}px`;
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.paddingRight = "";
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.paddingRight = "";
      document.body.style.overflow = "";
    };
  }, [selectedCourse]);

  useEffect(() => {
    if (!protectApplication) {
      return;
    }

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [protectApplication]);

  useEffect(() => {
    const load = async () => {
      const user = await getCurrentUser();
      setUser(user);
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
    const loadCourses = async () => {
      setIsLoadingCourses(true);
      // A failure from an earlier load must not stay on screen once this one works.
      setStatus({ type: "idle", message: "" });
      const response = await fetch("/api/courses");
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: string }
          | null;
        setStatus({
          type: "error",
          message: payload?.error ?? t("Unable to load courses."),
        });
        setIsLoadingCourses(false);
        return;
      }

      const data = (await response.json()) as { courses: Course[] };
      setCourses(data.courses ?? []);
      setIsLoadingCourses(false);
    };

    loadCourses();
  }, [userId, t]);

  const hasGrayClass = useCallback(
    (course: Course) =>
      (course.course_classes ?? []).some((item) => {
        const startsAt = new Date(item.starts_at).getTime();
        return Number.isFinite(startsAt) && startsAt > nowMs;
      }),
    [nowMs]
  );

  const hasYellowClass = useCallback(
    (course: Course) =>
      (course.course_classes ?? []).some((item) => {
        const startsAt = new Date(item.starts_at).getTime();
        if (!Number.isFinite(startsAt)) {
          return false;
        }
        const endsAt = classEndMs(startsAt, item.duration_hours);
        return nowMs >= startsAt && nowMs <= endsAt;
      }),
    [nowMs]
  );

  // "Coming soon": no class dates, no tutor, or held back by management
  // (src/lib/comingSoon.ts). Listed, but nobody can enroll.
  const isComingSoon = useCallback((course: Course) => isComingSoonCourse(course), []);

  const isAvailableSectionCourse = useCallback(
    (course: Course) =>
      !course.is_completed && !isComingSoon(course) && (hasGrayClass(course) || hasYellowClass(course)),
    [hasGrayClass, hasYellowClass, isComingSoon]
  );

  const isFullCourse = useCallback((course: Course) => {
    if (typeof course.max_students === "number" && course.max_students > 0) {
      return (course.enrollment_count ?? 0) >= course.max_students;
    }
    return false;
  }, []);

  const isEnrolledInCourse = useCallback((course: Course) => {
    return enrollmentBlocksApplication(course.enrollment_status);
  }, []);

  const availableCourses = useMemo(
    () =>
      courses
        .filter((course) => isAvailableSectionCourse(course))
        .sort((a, b) => {
          const getFirstClassTime = (course: Course) => {
            const allClasses = (course.course_classes ?? [])
              .map((item) => new Date(item.starts_at).getTime())
              .filter((value) => Number.isFinite(value));
            if (allClasses.length > 0) {
              return Math.min(...allClasses);
            }
            return Number.NEGATIVE_INFINITY;
          };

          const aFirst = getFirstClassTime(a);
          const bFirst = getFirstClassTime(b);

          if (aFirst !== bFirst) {
            return bFirst - aFirst;
          }

          return sortCoursesByCreationDateDesc(a, b);
        }),
    // nowMs is covered transitively: isAvailableSectionCourse's identity
    // changes with nowMs via hasGrayClass/hasYellowClass.
    [courses, isAvailableSectionCourse]
  );

  const upcomingCourses = useMemo(
    () =>
      courses
        .filter(
          (course) =>
            !isAvailableSectionCourse(course) && isComingSoon(course)
        )
        .sort(sortCoursesByCreationDateDesc),
    [courses, isAvailableSectionCourse, isComingSoon]
  );



  const completedCourses = useMemo(
    () =>
      courses
        .filter(
          (course) =>
            !isAvailableSectionCourse(course) &&
            !isComingSoon(course) &&
            (course.is_completed ||
              (course.course_classes && course.course_classes.length > 0))
        )
        .sort(sortCoursesByFirstClassDesc),
    [courses, isAvailableSectionCourse, isComingSoon]
  );

  const totalClassTimeMinutes = useMemo(() => {
    const minutes = courses.reduce((sum, course) => {
      if (course.is_completed) {
        const completedCount =
          typeof course.completed_class_count === "number"
            ? course.completed_class_count
            : 0;
        const safeCompletedCount =
          Number.isFinite(completedCount) && completedCount > 0
            ? completedCount
            : 0;
        return sum + safeCompletedCount * 60;
      }

      const classMinutes = (course.course_classes ?? []).reduce(
        (classSum, courseClass) => {
          const { start, end } = getClassTimes(courseClass.starts_at, courseClass.duration_hours || 1);
          const startMs = start.getTime();
          const endMs = end.getTime();
          if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
            return classSum;
          }
          const fullDurationMinutes = Math.round((endMs - startMs) / (60 * 1000));
          if (nowMs >= endMs) {
            return classSum + fullDurationMinutes;
          }
          if (nowMs <= startMs) {
            return classSum;
          }
          const elapsedMinutes = Math.floor((nowMs - startMs) / (60 * 1000));
          const boundedElapsed = Math.max(0, Math.min(fullDurationMinutes, elapsedMinutes));
          return classSum + boundedElapsed;
        },
        0
      );
      return sum + classMinutes;
    }, 0);
    return minutes;
  }, [courses, nowMs]);

  // Search and filters narrow every section the same way.
  const isFiltering = query.trim() !== "" || subjectFilter !== null || openOnly;
  const matchesFilters = useCallback(
    (course: Course) => {
      if (subjectFilter && courseSubject(course.title).key !== subjectFilter) return false;
      if (openOnly && (course.is_completed || isFullCourse(course))) return false;
      const words = query.trim().toLowerCase();
      if (!words) return true;
      const tutor = isFounderUser && hideTutorNames ? "" : `${course.created_by_name ?? ""} ${course.co_tutor_name ?? ""}`;
      return `${course.title} ${course.description ?? ""} ${courseSubject(course.title).label} ${tutor}`
        .toLowerCase()
        .includes(words);
    },
    [subjectFilter, openOnly, query, isFullCourse, isFounderUser, hideTutorNames]
  );
  const shownAvailable = useMemo(() => availableCourses.filter(matchesFilters), [availableCourses, matchesFilters]);
  const shownUpcoming = useMemo(
    () => (openOnly ? [] : upcomingCourses.filter(matchesFilters)),
    [upcomingCourses, matchesFilters, openOnly]
  );
  // "Spots available" is about joining, and a finished course can't be joined.
  const shownCompleted = useMemo(
    () => (openOnly ? [] : completedCourses.filter(matchesFilters)),
    [completedCourses, matchesFilters, openOnly]
  );
  const subjectsPresent = useMemo(() => {
    const seen = new Map<CourseSubjectKey, CourseSubject>();
    for (const course of courses) {
      const subject = courseSubject(course.title);
      if (subject.key !== "other") seen.set(subject.key, subject);
    }
    return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [courses]);
  // Where the trio edits a course: its edit form in Manage courses.
  const editHrefFor = (course: Course) =>
    isFounderUser ? `/?menu=manage_courses&course=${encodeURIComponent(course.id)}&edit=1` : undefined;
  const clearFilters = () => {
    setQuery("");
    setSubjectFilter(null);
    setOpenOnly(false);
  };
  const hoursTaught = Math.floor(totalClassTimeMinutes / 60);
  const hoursTaughtLabel =
    hoursTaught === 1 ? t("1 hour") : t("{count} hours", { count: hoursTaught.toLocaleString(locale) });

  const isPaidCourse = selectedCourse?.is_paid === true;
  // A paid course never asks for a donation, whatever link its tutor holds.
  const requiresDonationLink = !isPaidCourse && Boolean(selectedCourse?.donation_link);
  const paymentNote = isPaidCourse ? (selectedCourse?.payment_note ?? "").trim() : "";
  const isGuest = !userId;

  const openEnrollmentModal = (course: Course) => {
    setHasOpenedDonationLink(false);
    setHasSentPayment(false);
    setSelectedCourse(course);
  };

  const isCourseEnded = selectedCourse
    ? selectedCourse.is_completed ||
      (selectedCourse.course_classes &&
        selectedCourse.course_classes.length > 0 &&
        !hasGrayClass(selectedCourse) &&
        !hasYellowClass(selectedCourse))
    : false;
  const isSelectedComingSoon = selectedCourse ? isComingSoon(selectedCourse) : false;
  // Closed to new requests: over, or still coming soon.
  const isEnrollmentClosed = isCourseEnded || isSelectedComingSoon;

  return (
    <>
    <section className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-2xl font-semibold tracking-tight text-[var(--foreground)]">{t("Courses")}</h2>
          <p className="text-sm text-[var(--muted)]">
            {isLoadingCourses
              ? t("Loading courses...")
              : t("{count} running now · {hours} taught so far", {
                  count: availableCourses.length,
                  hours: hoursTaughtLabel,
                })}
          </p>
        </div>
        {isFounderUser && (
          <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-[var(--muted)] transition-colors hover:text-[var(--foreground)]">
            <input
              type="checkbox"
              checked={hideTutorNames}
              onChange={(e) => setHideTutorNames(e.target.checked)}
              className="h-4 w-4 cursor-pointer rounded border-[var(--border)] bg-transparent text-[var(--foreground)]"
            />
            {t("Hide tutor names")}
          </label>
        )}
      </header>

      {status.type === "error" ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-400">
          {status.message}
        </div>
      ) : null}

      {selectedId && !selectedCourse && !isLoadingCourses && courses.length > 0 && status.type !== "error" && (
        <p role="status" className="text-sm text-[var(--muted)]">{t("This course is no longer listed. Browse the other courses below.")}</p>
      )}
      {!isLoadingCourses && courses.length > 0 ? (
        <div className="space-y-3">
          <div className="relative">
            <svg
              className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              aria-hidden="true"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("Search by course, subject or tutor")}
              aria-label={t("Search courses")}
              className="w-full rounded-full border border-[var(--border)] bg-[var(--surface)] py-3 pl-11 pr-4 text-sm text-[var(--foreground)] outline-none transition focus:border-[var(--foreground)]"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("Filter courses")}>
            <FilterChip active={subjectFilter === null} onClick={() => setSubjectFilter(null)}>
              {t("All subjects")}
            </FilterChip>
            {subjectsPresent.map((subject) => (
              <FilterChip
                key={subject.key}
                active={subjectFilter === subject.key}
                color={subject.color}
                onClick={() => setSubjectFilter(subjectFilter === subject.key ? null : subject.key)}
              >
                <SubjectIcon subject={subject.key} className="h-4 w-4" />
                {t(subject.label)}
              </FilterChip>
            ))}
            <span className="mx-1 hidden h-5 w-px bg-[var(--border)] sm:block" aria-hidden="true" />
            <FilterChip active={openOnly} onClick={() => setOpenOnly(!openOnly)}>
              {t("Spots available")}
            </FilterChip>
          </div>
        </div>
      ) : null}

      {!isLoadingCourses && courses.length === 0 && status.type !== "error" ? (
        <p className="rounded-2xl border border-dashed border-[var(--border)] px-6 py-10 text-center text-sm text-[var(--muted)]">
          {t("No courses yet. New ones are posted here as tutors open them.")}
        </p>
      ) : null}

      {!isLoadingCourses && courses.length > 0 && shownAvailable.length + shownUpcoming.length + shownCompleted.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border)] px-6 py-10 text-center">
          <p className="text-sm font-semibold text-[var(--foreground)]">{t("No courses match.")}</p>
          <button
            type="button"
            onClick={clearFilters}
            className="mt-3 rounded-full border border-[var(--foreground)] px-4 py-2 text-sm font-semibold text-[var(--foreground)] transition hover:bg-[var(--border)]"
          >
            {t("Clear search and filters")}
          </button>
        </div>
      ) : null}

      {!isLoadingCourses && shownAvailable.length ? (
        <CourseSection title={t("Running now")} count={shownAvailable.length} hint={t("Open for enrollment unless marked full")}>
          {shownAvailable.map((course) => (
            <CourseCard
              key={course.id}
              course={course}
              tutorName={getTutorDisplayName(course)}
              nowMs={nowMs}
              onOpen={() => openEnrollmentModal(course)}
              editHref={editHrefFor(course)}
            />
          ))}
        </CourseSection>
      ) : null}

      {!isLoadingCourses && shownUpcoming.length ? (
        <CourseSection title={t("Coming soon")} count={shownUpcoming.length} hint={t("Enrollment opens later")}>
          {shownUpcoming.map((course) => (
            <CourseCard
              key={course.id}
              comingSoon
              course={course}
              tutorName={getTutorDisplayName(course)}
              nowMs={nowMs}
              onOpen={() => openEnrollmentModal(course)}
              editHref={editHrefFor(course)}
            />
          ))}
        </CourseSection>
      ) : null}

      {!isLoadingCourses && shownCompleted.length ? (
        showCompleted || isFiltering ? (
          <CourseSection title={t("Completed")} count={shownCompleted.length} hint={t("Past courses, kept for reference")}>
            {shownCompleted.map((course) => {
              const { startLabel, endLabel, classCount } = getCompletedCourseSummary(course, locale, t("Unknown"));
              return (
                <CourseCard
                  key={course.id}
                  course={course}
                  tutorName={getTutorDisplayName(course)}
                  nowMs={nowMs}
                  summary={
                    classCount === 1
                      ? t("{start} – {end} · 1 class", { start: startLabel, end: endLabel })
                      : t("{start} – {end} · {count} classes", { start: startLabel, end: endLabel, count: classCount })
                  }
                  onOpen={() => openEnrollmentModal(course)}
                  editHref={editHrefFor(course)}
                />
              );
            })}
          </CourseSection>
        ) : (
          <button
            type="button"
            onClick={() => setShowCompleted(true)}
            className="w-full rounded-2xl border border-dashed border-[var(--border)] px-6 py-4 text-sm font-semibold text-[var(--muted)] transition hover:border-[var(--foreground)] hover:text-[var(--foreground)]"
          >
            {shownCompleted.length === 1
              ? t("Show 1 completed course")
              : t("Show {count} completed courses", { count: shownCompleted.length })}
          </button>
        )
      ) : null}
    </section>

      {selectedCourse ? createPortal(
        <div
          key={selectedCourse.id}
          className="fixed inset-0 z-[9999] grid place-items-center p-4 bg-black/50"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              backdropClickedRef.current = true;
            } else {
              backdropClickedRef.current = false;
            }
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && backdropClickedRef.current) {
              setSelectedCourse(null);
            }
            backdropClickedRef.current = false;
          }}
        >
          <div
            role="dialog" aria-modal="true" aria-labelledby="course-detail-title"
            className="w-full md:w-[50vw] max-h-full flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-xl overflow-hidden min-h-0"
            onClick={(e) => e.stopPropagation()}
          >
            <div ref={modalScrollRef} className="flex-1 min-h-0 overflow-y-auto">
              <div
                className="course-banner grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 px-4 py-4 sm:flex sm:gap-4 sm:px-6 sm:py-5"
                style={{ "--subject": courseSubject(selectedCourse.title).color } as CSSProperties}
              >
                <span className="col-start-1 row-start-1 grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[var(--surface)] text-[var(--subject)] shadow-sm sm:h-12 sm:w-12">
                  <SubjectIcon subject={courseSubject(selectedCourse.title).key} className="h-5 w-5 sm:h-7 sm:w-7" />
                </span>
                <div className="col-span-2 row-start-2 min-w-0 flex-1 space-y-1">
                  <p className="text-xs font-bold uppercase tracking-wider text-[var(--subject)]">
                    {t(courseSubject(selectedCourse.title).label)}
                    {selectedCourse.grade_level ? ` · ${t("Grade {grade}", { grade: selectedCourse.grade_level })}` : ""}
                  </p>
                  <h3 id="course-detail-title" className="break-words text-lg font-semibold leading-snug text-[var(--foreground)] sm:text-xl">
                    {selectedCourse.title}
                  </h3>
                  <p className="text-sm text-[var(--muted)]">
                    {t("Taught by {tutor}", { tutor: getTutorDisplayName(selectedCourse) })}
                  </p>
                </div>
                <div className="col-start-2 row-start-1 flex shrink-0 items-center gap-2 justify-self-end">
                  {isFounderUser ? (
                    <button
                      type="button"
                      onClick={() => {
                        const href = editHrefFor(selectedCourse);
                        setSelectedCourse(null);
                        // A plain navigation: this component is also rendered outside the app router (tests).
                        if (href) window.location.assign(href);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[var(--foreground)] bg-[var(--surface)] px-3.5 py-1.5 text-sm font-semibold text-[var(--foreground)] transition hover:bg-[var(--border)]"
                    >
                      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1z" />
                      </svg>
                      {t("Edit course")}
                    </button>
                  ) : null}
                  <button
                    onClick={() => setSelectedCourse(null)}
                    className="rounded-full bg-[var(--surface)] p-2 text-[var(--muted)] transition hover:bg-[var(--border)] hover:text-[var(--foreground)]"
                    autoFocus
                    aria-label={t("Close course details")}
                  >
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
              </div>
              <div className="space-y-4 p-6">

              {selectedCourse.enrollment_status === "rejected" && (
                <div className="space-y-2 rounded-xl border border-[var(--border)] p-4 text-sm text-[var(--foreground)]">
                  <p className="font-semibold">{t("Your previous enrollment request was rejected.")}</p>
                  {selectedCourse.enrollment_rejection_reason && <p className="whitespace-pre-wrap break-words">{t("Reason: {reason}", { reason: selectedCourse.enrollment_rejection_reason })}</p>}
                  <p className="text-xs text-[var(--muted)]">{t("You can submit a new application while enrollment is open and places are available.")}</p>
                </div>
              )}
              {!isGuest && !isEnrollmentClosed && !isFullCourse(selectedCourse) && !isEnrolledInCourse(selectedCourse) && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 dark:border-amber-700 dark:bg-amber-950/30">
                  <span className="mt-0.5 flex-shrink-0 text-amber-600 text-base leading-none" aria-hidden="true">⚠️</span>
                  <p className="text-xs font-semibold text-amber-800 dark:text-amber-400">
                    {isPaidCourse
                      ? t("Before registering, please carefully check the course tutor and course time you select. This is a paid course: the fee goes directly to the tutor and YanLearn never receives it, so any refund would have to come from the tutor.")
                      : t("Before registering, please carefully check the course tutor and course time you select. Each course has a different donation link, and if you select the wrong one, your donation cannot be refunded.")}
                  </p>
                </div>
              )}

              {isSelectedComingSoon && (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] p-4 text-sm text-[var(--foreground)]">
                  <p className="font-semibold">{t("Coming soon")}</p>
                  <p className="mt-1 text-xs text-[var(--muted)]">{t("This course is not open for enrollment yet. Check back once it opens.")}</p>
                </div>
              )}

              {selectedCourse.description ? (
                <div className="text-sm text-[var(--muted)]">
                  <MarkdownText text={selectedCourse.description} />
                </div>
              ) : null}

              {!isSelectedComingSoon && !isPaidCourse && selectedCourse.donation_fee != null && selectedCourse.donation_fee > 0 && (
                <div className="text-sm text-[var(--muted)]">
                  {t("Donation Fee: ${amount}", { amount: selectedCourse.donation_fee })}
                </div>
              )}
              {!isSelectedComingSoon && isPaidCourse && (
                <div className="text-sm text-[var(--muted)]">
                  {t("Course Fee: {fee}, paid directly to the tutor", { fee: formatPaidFee(selectedCourse.paid_fee) })}
                </div>
              )}

              {!isCourseEnded && (
                <div className="space-y-2">
                  <p className="flex items-center gap-2 text-sm font-semibold text-[var(--foreground)]">
                    <CalendarIcon className="h-4 w-4" />
                    {t("Classes")}
                  </p>
                  {selectedCourse.course_classes?.length ? (
                    <ul className="space-y-1 text-sm text-[var(--muted)]">
                      {sortClassesByStart(selectedCourse.course_classes).map((courseClass) => {
                        const { start, end } = getClassTimes(
                          courseClass.starts_at,
                          courseClass.duration_hours || 1
                        );
                        const tone = getClassTimeStyle(start, end);
                        return (
                          <li key={courseClass.id} className={tone}>
                            {courseClass.title} · {formatClassSchedule(start, end, locale)}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="text-xs text-[var(--muted)]">{t("No classes yet.")}</p>
                  )}
                </div>
              )}

              {!isGuest && !isEnrollmentClosed && !isFullCourse(selectedCourse) && !isEnrolledInCourse(selectedCourse) && (
                <p className="text-xs text-[var(--muted)]">
                  {t("When you enroll, the founder will review your request. You will receive an email when it is approved or rejected.")}
                </p>
              )}
              {(selectedCourse.created_by_strike_count ?? 0) > 0 && (
                <p className="text-xs text-red-500 font-semibold italic">
                  {t("Warning: In the past 3 months the tutor has arbitrarily cancelled a class near class time, so you should beware of taking this particular tutor's courses.")}
                </p>
              )}
              {!isGuest && !isEnrollmentClosed && !isFullCourse(selectedCourse) && !isEnrolledInCourse(selectedCourse) && (
                isPaidCourse ? (
                  <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] p-4 shadow-sm">
                    <div className="flex flex-col gap-1">
                      <p className="text-xs font-semibold text-[var(--foreground)]">
                        {t("Payment Required")}
                      </p>
                      <p className="text-xs text-[var(--muted)] leading-relaxed">
                        {t("This is a paid course. Send {fee} directly to the tutor, then fill out the student application form below. The payment goes to the tutor, not to YanLearn and not to SickKids.", { fee: formatPaidFee(selectedCourse.paid_fee) })}
                      </p>
                    </div>
                    {paymentNote ? (
                      <>
                        <div className="space-y-1">
                          <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
                            {t("How to pay the tutor")}
                          </p>
                          <p className="whitespace-pre-wrap break-words rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--foreground)]">
                            {paymentNote}
                          </p>
                        </div>
                        <label className="flex items-start gap-2 text-xs font-semibold text-[var(--foreground)]">
                          <input
                            type="checkbox"
                            checked={hasSentPayment}
                            onChange={(event) => setHasSentPayment(event.target.checked)}
                            className="mt-0.5 h-4 w-4 rounded border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] focus:ring-0"
                          />
                          {t("I have sent the payment to the tutor")}
                        </label>
                        <p role="status" className="text-xs text-[var(--muted)]">
                          {hasSentPayment
                            ? t("You can now submit your enrollment request after filling out the form below. The tutor confirms that the payment arrived before your request is reviewed.")
                            : t("Tick the box once the payment is sent to unlock enrollment submission.")}
                        </p>
                      </>
                    ) : (
                      <p role="status" className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                        {t("The tutor has not added payment details yet, so enrollment for this course is not open. Please check back later.")}
                      </p>
                    )}
                  </div>
                ) : requiresDonationLink ? (
                  <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] p-4 shadow-sm">
                    <div className="flex flex-col gap-1">
                      <p className="text-xs font-semibold text-[var(--foreground)]">
                        {t("Donation Required")}
                      </p>
                      <p className="text-xs text-[var(--muted)] leading-relaxed">
                        {t("To finish the enrollment, you must make donation using the provided link and fill out the student application form below.")}
                      </p>
                    </div>
                    <a
                      href={selectedCourse.donation_link!}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setHasOpenedDonationLink(true)}
                      onAuxClick={(event) => {
                        if (event.button === 1) setHasOpenedDonationLink(true);
                      }}
                      className="block w-full rounded-full bg-[var(--foreground)] py-2 text-center text-xs font-bold text-[var(--surface)] transition hover:opacity-90 active:scale-[0.98]"
                    >
                      {hasOpenedDonationLink ? t("Donation Link Opened ✓") : t("Open Donation Link")}
                    </a>
                    <p role="status" className="text-xs text-[var(--muted)]">
                      {hasOpenedDonationLink
                        ? t("You can now submit your enrollment request after filling out the form below.")
                        : t("Open the donation link to unlock enrollment submission.")}
                    </p>
                    <p className="text-xs text-[var(--muted)] leading-relaxed">
                      {t("If you have already donated for this course, open the link again to unlock the form. You do not need to donate again.")}
                    </p>
                  </div>
                ) : (
                  <p className="text-xs font-semibold text-[var(--muted)]">
                    {t("To finish enrollment, please fill out the application form below.")}
                  </p>
                )
              )}

              {!isGuest && !isEnrollmentClosed && (
                <StudentApplicationForm
                  initialGrade={user?.grade}
                  initialSchool={user?.school}
                  initialStudentName={user?.full_name}
                  isSubmitting={isEnrolling}
                  isConfirmDisabled={(requiresDonationLink && !hasOpenedDonationLink) || (isPaidCourse && (!paymentNote || !hasSentPayment)) || isFullCourse(selectedCourse) || isEnrolledInCourse(selectedCourse)}
                  isFull={isFullCourse(selectedCourse)}
                  isEnrolled={isEnrolledInCourse(selectedCourse)}
                  isGuest={isGuest}
                  enrollmentStatus={selectedCourse.enrollment_status}
                  onCancel={() => {
                    setSelectedCourse(null);
                  }}
                  onSubmit={async (formData) => {
                    setIsEnrolling(true);
                    setStatus({ type: "idle", message: "" });
                    const response = await fetch(
                      `/api/courses/${selectedCourse!.id}/enroll`,
                      {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(formData),
                      }
                    );

                    if (!response.ok) {
                      const payload = (await response.json().catch(() => null)) as
                        | { error?: string }
                        | null;
                      const msg = payload?.error ?? t("Unable to submit enrollment request.");
                      setStatus({
                        type: "error",
                        message: msg,
                      });
                      showNotification(msg, "error");
                      setIsEnrolling(false);
                      return;
                    }

                    showNotification(t("Enrollment request submitted successfully!"), "success");

                    setCourses((current) =>
                      current.map((course) =>
                        course.id === selectedCourse!.id
                          ? { ...course, enrollment_status: "pending", enrollment_rejection_reason: null }
                          : course
                      )
                    );
                    setSelectedCourse(null);
                    setIsEnrolling(false);
                  }}
                />
              )}

              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] px-4 py-3 sm:px-6">
              <CourseLink key={selectedCourse.id} id={selectedCourse.id} />
              {isGuest && !isEnrollmentClosed && (
                isFullCourse(selectedCourse) ? (
                  <span className="text-sm text-[var(--muted)]">{t("Course Full")}</span>
                ) : (
                  <a href={`/login?next=${encodeURIComponent(coursePath(selectedCourse.id))}`}
                    className="inline-flex min-h-10 items-center rounded-full bg-[var(--foreground)] px-4 text-sm font-semibold text-[var(--background)] hover:opacity-90">
                    {t("Sign in to apply")}
                  </a>
                )
              )}
            </div>
          </div>
        </div>
      , document.body) : null}
    </>
  );
}
