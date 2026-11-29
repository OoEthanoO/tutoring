"use client";

import type { CSSProperties, ReactNode } from "react";
import { classEndMs } from "@/lib/classTiming";
import { MarkdownText } from "@/lib/parseMarkdown";
import {
  courseSchedule,
  courseSubject,
  initials,
  seatInfo,
  seatLabel,
  type CourseSubjectKey,
} from "@/lib/courseVisuals";
import { formatPaidFee } from "@/lib/paidCourses";

export type CourseCardCourse = {
  id: string;
  title: string;
  description: string | null;
  is_completed?: boolean;
  max_students?: number | null;
  donation_fee: number | null;
  is_paid?: boolean;
  paid_fee?: number | null;
  grade_level?: number | null;
  enrollment_count?: number;
  enrollment_status?: "pending" | "approved" | "rejected" | "enrolled" | null;
  course_classes: { starts_at: string; duration_hours: number }[];
};

type IconProps = { className?: string };

const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

/** One drawing per subject, on a 24 × 24 grid. */
export function SubjectIcon({ subject, className }: IconProps & { subject: CourseSubjectKey }) {
  const paths: Record<CourseSubjectKey, ReactNode> = {
    coding: (
      <>
        <polyline points="8 7 3 12 8 17" />
        <polyline points="16 7 21 12 16 17" />
        <line x1="13.5" y1="5" x2="10.5" y2="19" />
      </>
    ),
    math: (
      <>
        <line x1="5" y1="7" x2="11" y2="7" />
        <line x1="8" y1="4" x2="8" y2="10" />
        <line x1="14" y1="7" x2="20" y2="7" />
        <line x1="5.5" y1="14.5" x2="10.5" y2="19.5" />
        <line x1="10.5" y1="14.5" x2="5.5" y2="19.5" />
        <line x1="14" y1="15.5" x2="20" y2="15.5" />
        <line x1="14" y1="18.5" x2="20" y2="18.5" />
      </>
    ),
    science: (
      <>
        <path d="M9 3h6" />
        <path d="M10 3v6l-5.2 8.6A2 2 0 0 0 6.5 21h11a2 2 0 0 0 1.7-3.4L14 9V3" />
        <path d="M7.5 15h9" />
      </>
    ),
    writing: (
      <>
        <path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1z" />
        <line x1="14" y1="7" x2="17" y2="10" />
      </>
    ),
    languages: (
      <>
        <path d="M4 5h11a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H9l-4 3.5V15H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z" />
        <path d="M17 9h3a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-1v2.5L16 18h-3" />
      </>
    ),
    arts: (
      <>
        <path d="M9 18V5l11-2v13" />
        <circle cx="6.5" cy="18" r="2.5" />
        <circle cx="17.5" cy="16" r="2.5" />
      </>
    ),
    other: (
      <>
        <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5v-15z" />
        <path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5" />
      </>
    ),
  };
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className} {...stroke}>
      {paths[subject]}
    </svg>
  );
}

export function CalendarIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className} {...stroke}>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
      <line x1="3.5" y1="10" x2="20.5" y2="10" />
      <line x1="8" y1="3" x2="8" y2="6.5" />
      <line x1="16" y1="3" x2="16" y2="6.5" />
    </svg>
  );
}

const dayAndDate = (date: Date) =>
  date.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });

const timeOfDay = (date: Date) => date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

type Chip = { text: string; tone: "live" | "good" | "warn" | "neutral" };

const chipClass: Record<Chip["tone"], string> = {
  live: "bg-red-600 text-white",
  good: "bg-emerald-600 text-white",
  warn: "bg-amber-500 text-black",
  neutral: "bg-[var(--surface)] text-[var(--foreground)] border border-[var(--border)]",
};

/**
 * One course as a card: a banner in its subject's colour, then what a family
 * looks for first (when it runs, who teaches it, whether there is room).
 * `summary` replaces the schedule line for a course that is over.
 */
export default function CourseCard({
  course,
  tutorName,
  nowMs,
  summary,
  onOpen,
  editHref,
  comingSoon = false,
}: {
  course: CourseCardCourse;
  tutorName: string;
  nowMs: number;
  summary?: string;
  onOpen: () => void;
  /** For someone who may edit the course: where its edit form is. Adds an Edit link to the card. */
  editHref?: string;
  /** Listed but not open for enrolment yet (src/lib/comingSoon.ts). */
  comingSoon?: boolean;
}) {
  const subject = courseSubject(course.title);
  const schedule = courseSchedule(course.course_classes, nowMs, classEndMs);
  const seats = seatInfo(course.enrollment_count, course.max_students);
  const over = course.is_completed === true || schedule.kind === "ended";

  const chip: Chip | null =
    schedule.kind === "live"
      ? { text: "Live now", tone: "live" }
      : course.enrollment_status === "enrolled" || course.enrollment_status === "approved"
        ? { text: "Enrolled", tone: "good" }
        : course.enrollment_status === "pending"
          ? { text: "Request sent", tone: "warn" }
          : comingSoon
            ? { text: "Coming soon", tone: "neutral" }
          : over
            ? { text: "Completed", tone: "neutral" }
            : seats.isFull
              ? { text: "Full", tone: "neutral" }
              : null;

  const when =
    summary ??
    (schedule.kind === "live"
      ? "A class is on right now"
      : schedule.kind === "starts"
        ? `Starts ${dayAndDate(schedule.at)} · ${timeOfDay(schedule.at)}`
        : schedule.kind === "next"
          ? `Next class ${dayAndDate(schedule.at)} · ${timeOfDay(schedule.at)}`
          : schedule.kind === "ended"
            ? `${schedule.classCount} ${schedule.classCount === 1 ? "class" : "classes"}, finished`
            : "Schedule to be announced");

  const classCount =
    schedule.kind === "starts"
      ? `${schedule.classCount} ${schedule.classCount === 1 ? "class" : "classes"}`
      : schedule.kind === "next"
        ? `${schedule.left} of ${schedule.classCount} left`
        : null;

  // A "Coming soon" course shows no fee or donation until it opens.
  const price = comingSoon
    ? null
    : course.is_paid
    ? `${formatPaidFee(course.paid_fee)} course fee`
    : course.donation_fee != null && course.donation_fee > 0
      ? `$${course.donation_fee} donation`
      : "No fee";

  const tint = { "--subject": subject.color } as CSSProperties;

  return (
    <div className="relative flex min-w-0">
    <button
      type="button"
      onClick={onOpen}
      style={tint}
      aria-label={`${course.title}. ${subject.label}. ${when}. Tutor: ${tutorName}. ${seatLabel(seats)}. Open course details`}
      className={`group flex w-full min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border bg-[var(--surface)] text-left transition hover:-translate-y-0.5 hover:shadow-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--subject)] ${
        schedule.kind === "live" ? "border-red-500" : "border-[var(--border)] hover:border-[var(--subject)]"
      } ${over ? "opacity-80" : ""}`}
    >
      <div className="course-banner relative flex h-[76px] w-full items-center gap-3 px-4">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[var(--surface)] text-[var(--subject)] shadow-sm">
          <SubjectIcon subject={subject.key} className="h-6 w-6" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-bold uppercase tracking-wider text-[var(--subject)]">
            {subject.label}
          </span>
          {course.grade_level ? (
            <span className="block text-xs font-medium text-[var(--muted)]">Grade {course.grade_level}</span>
          ) : null}
        </span>
        {chip ? (
          <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${chipClass[chip.tone]}`}>
            {chip.tone === "live" ? (
              <span className="mr-1.5 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-white align-middle" />
            ) : null}
            {chip.text}
          </span>
        ) : null}
      </div>

      <div className="flex flex-1 flex-col gap-2 p-4">
        <p className={`line-clamp-2 text-base font-semibold leading-snug text-[var(--foreground)] ${editHref ? "pr-16" : ""}`}>
          {course.title}
        </p>
        {course.description ? (
          <div className="line-clamp-2 text-sm leading-snug text-[var(--muted)]">
            <MarkdownText text={course.description} />
          </div>
        ) : null}

        <p className="mt-auto flex items-center gap-2 pt-2 text-sm font-medium text-[var(--foreground)]">
          <CalendarIcon className="h-4 w-4 shrink-0 text-[var(--subject)]" />
          <span className="min-w-0 truncate">{when}</span>
        </p>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--muted)]">
          {classCount ? <span>{classCount}</span> : null}
          {classCount && price ? <span aria-hidden="true">·</span> : null}
          {price ? <span>{price}</span> : null}
        </p>
      </div>

      <div className="flex items-center gap-3 border-t border-[var(--border)] px-4 py-3">
        <span
          aria-hidden="true"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--surface-muted)] text-xs font-bold text-[var(--foreground)]"
        >
          {initials(tutorName)}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm text-[var(--foreground)]">{tutorName}</span>
        {over ? null : (
          <span className="w-24 shrink-0 text-right">
            <span className="block text-xs font-semibold text-[var(--foreground)]">{seatLabel(seats)}</span>
            {seats.max !== null ? (
              <span className="mt-1 block h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]">
                <span
                  className={`block h-full rounded-full ${seats.isFull ? "bg-[var(--muted)]" : "bg-[var(--subject)]"}`}
                  style={{ width: `${Math.round(seats.fill * 100)}%` }}
                />
              </span>
            ) : null}
          </span>
        )}
      </div>
    </button>
    {editHref ? (
      // Beside the card's button, not inside it: a link cannot sit in a button.
      <a
        href={editHref}
        aria-label={`Edit ${course.title}`}
        className="absolute right-3 top-[88px] inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] shadow-sm transition hover:border-[var(--foreground)]"
      >
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" aria-hidden="true" {...stroke}>
          <path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1z" />
        </svg>
        Edit
      </a>
    ) : null}
    </div>
  );
}
