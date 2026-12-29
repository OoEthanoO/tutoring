"use client";

import Link from "next/link";
import React, { useEffect, useState } from "react";
import { getCurrentUser, onAuthChange } from "@/lib/authClient";
import { classEndMs } from "@/lib/classTiming";
import ClassRecordings from "@/components/ClassRecordings";
import RecorderNotice from "@/components/RecorderNotice";
import BreakoutRoomsPanel from "@/components/BreakoutRoomsPanel";
import ZenModeControl from "@/components/ZenModeControl";
import { ClassroomCodeControl } from "@/components/ClassroomCode";
import { breakoutRoomsOpenBeforeStartMs } from "@/lib/breakoutRooms";
import { useI18n } from "@/lib/i18n/I18nProvider";

type T = ReturnType<typeof useI18n>["t"];

type StatusState = {
  type: "idle" | "error";
  message: string;
};

type UpcomingClass = {
  id: string;
  course_id: string;
  course_title: string;
  class_title: string;
  starts_at: string;
  duration_hours: number;
  role_in_course: "student" | "tutor" | "founder";
  /** False when this course opted out of YanLearn Recorder. */
  recordings_enabled?: boolean;
  meets_on_website?: boolean;
  tutor_name?: string | null;
  students?: Array<{ name: string | null; email: string | null }>;
};

/** "Today" or "Tomorrow" for a class on one of those days, by the viewer's own calendar. */
const dayLabel = (startsAt: string, nowMs: number, t: T): string | null => {
  const start = new Date(startsAt);
  const today = new Date(nowMs);
  today.setHours(0, 0, 0, 0);
  const day = new Date(start);
  day.setHours(0, 0, 0, 0);
  const days = Math.round((day.getTime() - today.getTime()) / 86400000);
  return days === 0 ? t("Today") : days === 1 ? t("Tomorrow") : null;
};

const formatTimeRange = (startsAt: string, durationHours: number, locale: string) => {
  const start = new Date(startsAt);
  const end = new Date(classEndMs(start.getTime(), durationHours));

  const dateStr = start.toLocaleDateString(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric"
  });
  
  const startTimeStr = start.toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit"
  });
  
  const endTimeStr = end.toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit"
  });

  return `${dateStr} • ${startTimeStr} - ${endTimeStr}`;
};

const isOngoingClass = (startsAt: string, durationHours: number, nowMs: number) => {
  const start = new Date(startsAt).getTime();
  const end = classEndMs(start, durationHours);
  return nowMs >= start && nowMs <= end;
};

export default function MyClassesMenu() {
  const { t, locale } = useI18n();
  const [userId, setUserId] = useState<string | null>(null);
  // Loaded data is stored with the user it was loaded for, so a user switch
  // never shows the previous user's data while the new user's loads.
  const [loadedClasses, setLoadedClasses] = useState<{
    forUserId: string | null;
    list: UpcomingClass[];
  }>({ forUserId: null, list: [] });
  const classes =
    loadedClasses.forUserId === userId ? loadedClasses.list : [];
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [status, setStatus] = useState<StatusState>({
    type: "idle",
    message: "",
  });
  const [isLoading, setIsLoading] = useState(false);
  const [loadedAttendance, setLoadedAttendance] = useState<{
    forUserId: string | null;
    list: { classId: string; courseTitle: string; classTitle: string; startsAt: string; attended: boolean }[];
  }>({ forUserId: null, list: [] });
  const pastAttendance =
    loadedAttendance.forUserId === userId ? loadedAttendance.list : [];
  const [attendanceHasDiscord, setAttendanceHasDiscord] = useState(true);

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

    const loadClasses = async () => {
      setIsLoading(true);
      const response = await fetch("/api/my-classes");
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: string }
          | null;
        setStatus({
          type: "error",
          message: payload?.error ?? "Unable to load upcoming classes.",
        });
        setIsLoading(false);
        return;
      }

      const data = (await response.json()) as { classes: UpcomingClass[] };
      setLoadedClasses({ forUserId: userId, list: data.classes ?? [] });
      setIsLoading(false);
    };

    loadClasses();
  }, [userId]);

  useEffect(() => {
    if (!userId) {
      return;
    }
    const loadAttendance = async () => {
      const response = await fetch("/api/my-attendance");
      if (!response.ok) {
        return;
      }
      const data = (await response.json()) as {
        hasDiscord?: boolean;
        classes?: { classId: string; courseTitle: string; classTitle: string; startsAt: string; attended: boolean }[];
      };
      setAttendanceHasDiscord(data.hasDiscord ?? true);
      setLoadedAttendance({ forUserId: userId, list: data.classes ?? [] });
    };
    loadAttendance();
  }, [userId]);

  if (!userId) {
    return null;
  }

  // Only tutors of courses that are actually recorded are told about the
  // recorder: a course with recordings off exempts them from the app.
  const teachesARecordedClass = classes.some(
    (cls) => cls.role_in_course !== "student" && cls.recordings_enabled !== false
  );

  return (
    <section className="space-y-6 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
      <header className="flex items-start justify-between">
        <div className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--muted)]">
            {t("Classes")}
          </p>
          <h2 className="text-2xl font-semibold tracking-tight text-[var(--foreground)]">
            {t("My classes")}
          </h2>
        </div>
        {!isLoading && classes.length > 0 ? (
          <div className="flex items-center justify-center rounded-full bg-[var(--foreground)]/5 px-3 py-1 text-xs font-medium text-[var(--foreground)]">
            {classes.length === 1
              ? t("{count} class left", { count: classes.length })
              : t("{count} classes left", { count: classes.length })}
          </div>
        ) : null}
      </header>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] px-4 py-3">
        <p className="text-sm text-[var(--foreground)]">
          {t("Try your microphone, speakers and camera before class in a practice room only you can join.")}
        </p>
        <Link
          href="/meet/test"
          className="shrink-0 rounded-full border border-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:bg-[var(--border)]"
        >
          {t("Test your class room")}
        </Link>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] px-4 py-3">
        <p className="text-sm">{t("Write and run Python between classes. Practice code stays in your browser.")}</p>
        <Link href="/python-practice" className="shrink-0 rounded-full border border-[var(--foreground)] px-4 py-2 text-xs font-semibold">{t("Open Python practice")}</Link>
      </div>

      {status.type === "error" ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-400">
          {t(status.message)}
        </div>
      ) : null}

      {isLoading ? (
        <p className="text-sm text-[var(--muted)]">{t("Loading classes...")}</p>
      ) : null}

      {!isLoading && classes.length === 0 ? (
        <p className="text-sm text-[var(--muted)]">
          {t("You have no upcoming classes.")}
        </p>
      ) : null}

      {teachesARecordedClass ? <RecorderNotice /> : null}

      {/* A website class has its Zen mode switch in the class room itself. */}
      {[...new Map(classes.filter(c => c.role_in_course !== "student" && !c.meets_on_website).map(c => [c.course_id, c])).values()]
        .map(c => <ZenModeControl key={c.course_id} courseId={c.course_id} courseTitle={c.course_title} />)}
      {/* The code is shown in the website's class room, so only website courses have one. */}
      {[...new Map(classes.filter(c => c.role_in_course !== "student" && c.meets_on_website).map(c => [c.course_id, c])).values()]
        .map(c => <ClassroomCodeControl key={c.course_id} courseId={c.course_id} courseTitle={c.course_title} />)}

      <div className="space-y-3">
        {classes.map((cls) => {
          const ongoing = isOngoingClass(cls.starts_at, cls.duration_hours, nowMs);
          // Tutors (and the trio) get breakout rooms from when students are
          // let in until the class ends.
          const startMs = new Date(cls.starts_at).getTime();
          const showBreakouts =
            cls.role_in_course !== "student" &&
            !cls.meets_on_website &&
            nowMs >= startMs - breakoutRoomsOpenBeforeStartMs &&
            nowMs <= classEndMs(startMs, cls.duration_hours);
          return (
            <div
              key={`${cls.course_id}-${cls.id}`}
              className={`flex flex-col gap-2 rounded-xl border px-5 py-4 transition-colors hover:border-[var(--foreground)]/20 ${
                ongoing ? "border-amber-400 animate-pulse" : "border-[var(--border)]"
              }`}
            >
            <div className="flex flex-wrap items-center gap-4">
              {/* The date as a tile, so a week of classes reads down the left edge. */}
              <div
                aria-hidden="true"
                className="grid h-14 w-14 shrink-0 place-items-center rounded-xl bg-[var(--surface-muted)] text-center leading-none"
              >
                <span>
                  <span className="block text-xs font-semibold uppercase text-[var(--muted)]">
                    {new Date(cls.starts_at).toLocaleDateString(locale, { month: "short" })}
                  </span>
                  <span className="mt-1 block text-xl font-semibold text-[var(--foreground)]">
                    {new Date(cls.starts_at).getDate()}
                  </span>
                </span>
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-base font-semibold text-[var(--foreground)]">
                  {cls.course_title}
                </p>
                <p className="text-sm text-[var(--foreground)]">
                  {formatTimeRange(cls.starts_at, cls.duration_hours, locale)}
                </p>
                <p className="text-sm text-[var(--muted)]">
                  {cls.class_title} <span className="mx-1">•</span> {t("Tutor: {name}", { name: cls.tutor_name || t("Unknown") })}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {cls.meets_on_website ? (
                  <a
                    href={`/meet/${cls.id}`}
                    className="rounded-full bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500"
                  >
                    {ongoing ? t("Join class") : t("Class room")}
                  </a>
                ) : null}
                {ongoing ? (
                  <span className="rounded-full bg-red-600 px-2.5 py-1 text-xs font-bold text-white">{t("Live now")}</span>
                ) : dayLabel(cls.starts_at, nowMs, t) ? (
                  <span className="rounded-full bg-[var(--foreground)] px-2.5 py-1 text-xs font-bold text-[var(--background)]">
                    {dayLabel(cls.starts_at, nowMs, t)}
                  </span>
                ) : null}
                <span className="rounded-full border border-[var(--border)] px-2.5 py-1 text-xs font-semibold text-[var(--muted)]">
                  {cls.role_in_course === "student"
                    ? t("Student")
                    : cls.role_in_course === "tutor"
                      ? t("Tutor")
                      : t("Founder")}
                </span>
              </div>
              </div>
              {showBreakouts ? <BreakoutRoomsPanel classId={cls.id} /> : null}
            </div>
          );
        })}
      </div>

      <ClassRecordings userId={userId} />

      {pastAttendance.length > 0 ? (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--muted)]">
            {t("Past attendance")}
          </p>
          {!attendanceHasDiscord ? (
            <p className="text-xs text-amber-600">
              {t("Connect and join Discord so your class attendance can be tracked automatically.")}
            </p>
          ) : null}
          <div className="space-y-2">
            {pastAttendance.slice(0, 12).map((cls) => (
              <div
                key={cls.classId}
                className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border)] px-4 py-2"
              >
                <div>
                  <p className="text-sm font-medium text-[var(--foreground)]">{cls.courseTitle}</p>
                  <p className="text-xs text-[var(--muted)]">
                    {cls.classTitle} <span className="mx-1">•</span>{" "}
                    {new Date(cls.startsAt).toLocaleDateString(locale, {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                    })}
                  </p>
                </div>
                {cls.attended ? (
                  <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-500">
                    {t("Attended")}
                  </span>
                ) : (
                  <span className="rounded-full border border-red-500/30 bg-red-500/10 px-2.5 py-0.5 text-xs font-semibold text-red-500">
                    {t("Absent")}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
