import type { SupabaseClient } from "@supabase/supabase-js";
import { classEndMs } from "@/lib/classTiming";
import { classUsesDiscordVoiceSystem } from "@/lib/discordLiveChannels";
import { webMeetingsConfigured } from "@/lib/meetConfig";
import { discordIsRetired, usesWebMeetings } from "@/lib/meetingMethod";
import { isExecutive, isFounder, resolveRoleByEmail, resolveUserRole, type UserRole } from "@/lib/roles";
import { chunks, fetchAllRows, idChunkSize } from "@/lib/supabasePaging";

/**
 * Discord's retirement for students, server side: once no upcoming class
 * uses Discord any more, students are removed from the server and are no
 * longer asked to connect an account (the rule itself is `discordIsRetired`
 * in meetingMethod.ts). Everything here fails towards "not retired", because
 * acting on a wrong "retired" removes every student from the server.
 */

export type RetirementClass = {
  courseId: string;
  startsAt: string;
  durationHours: unknown;
};

export type RetirementCourse = {
  id: string;
  meetingMethod: unknown;
  /** The course's tutor is one of the founder trio (the Schoolhouse cutoff). */
  founderTaught: boolean;
  /** The course's first class, for the Zoom-era cutoff. Null when unknown. */
  firstClassDate: Date | null;
};

/**
 * How many classes are still to come (their end is in the future) in courses
 * that meet on Discord and really use its voice channels. A class whose
 * course is missing from `courses` is counted: an unknown course must hold
 * retirement back, never let it through.
 */
export const countUpcomingDiscordClasses = ({
  classes,
  courses,
  nowMs,
}: {
  classes: RetirementClass[];
  courses: RetirementCourse[];
  nowMs: number;
}): number => {
  const courseById = new Map(courses.map((course) => [course.id, course]));
  let count = 0;
  for (const item of classes) {
    const startMs = new Date(item.startsAt).getTime();
    if (!Number.isFinite(startMs) || classEndMs(startMs, item.durationHours) <= nowMs) {
      continue;
    }
    const course = courseById.get(item.courseId);
    if (!course) {
      count += 1;
      continue;
    }
    if (usesWebMeetings({ meeting_method: course.meetingMethod })) {
      continue;
    }
    if (
      classUsesDiscordVoiceSystem({
        founderTaught: course.founderTaught,
        firstClassDate: course.firstClassDate,
        classStart: new Date(startMs),
      })
    ) {
      count += 1;
    }
  }
  return count;
};

// duration_hours is numeric(4,2), so no class is longer than 99.99 hours:
// anything that started before this cannot still be running.
const longestClassMs = 100 * 60 * 60 * 1000;

type UpcomingClassRow = {
  id: string;
  course_id: string;
  starts_at: string;
  duration_hours: number | string;
  course:
    | { id: string; created_by: string | null; created_by_email: string | null; meeting_method: string | null }
    | { id: string; created_by: string | null; created_by_email: string | null; meeting_method: string | null }[]
    | null;
};

const countWebCourses = async (db: SupabaseClient): Promise<number | null> => {
  const { count, error } = await db
    .from("courses")
    .select("id", { count: "exact", head: true })
    .eq("meeting_method", "web")
    .is("deleted_at", null);
  return error || typeof count !== "number" ? null : count;
};

const countUpcomingDiscordClassesInDatabase = async (
  db: SupabaseClient,
  nowMs: number
): Promise<number | null> => {
  try {
    const rows = await fetchAllRows<UpcomingClassRow>((from, to) =>
      db
        .from("course_classes")
        .select(
          "id, course_id, starts_at, duration_hours, course:courses!inner(id, created_by, created_by_email, meeting_method)"
        )
        .is("courses.deleted_at", null)
        .gte("starts_at", new Date(nowMs - longestClassMs).toISOString())
        .order("id")
        .range(from, to) as unknown as PromiseLike<{ data: UpcomingClassRow[] | null; error: { message: string } | null }>
    );

    const courseRowById = new Map<string, { created_by: string | null; created_by_email: string | null; meeting_method: string | null }>();
    for (const row of rows) {
      const course = Array.isArray(row.course) ? row.course[0] : row.course;
      if (course) courseRowById.set(String(row.course_id), course);
    }
    // Only Discord courses need the two cutoffs looked up.
    const discordCourseIds = [...courseRowById.entries()]
      .filter(([, course]) => !usesWebMeetings(course))
      .map(([id]) => id);

    const firstClassDateByCourseId = new Map<string, Date>();
    for (const ids of chunks(discordCourseIds, idChunkSize)) {
      const firstClasses = await fetchAllRows<{ course_id: string; starts_at: string }>((from, to) =>
        db
          .from("course_classes")
          .select("course_id, starts_at")
          .in("course_id", ids)
          .order("starts_at", { ascending: true })
          .order("id")
          .range(from, to)
      );
      for (const item of firstClasses) {
        const courseId = String(item.course_id);
        if (!firstClassDateByCourseId.has(courseId)) {
          firstClassDateByCourseId.set(courseId, new Date(item.starts_at));
        }
      }
    }

    const tutorIds = Array.from(
      new Set(
        discordCourseIds
          .map((id) => String(courseRowById.get(id)?.created_by ?? "").trim())
          .filter(Boolean)
      )
    );
    const tutorById = new Map<string, { email: string | null; role: string | null }>();
    for (const ids of chunks(tutorIds, idChunkSize)) {
      const { data, error } = await db.from("app_users").select("id, email, role").in("id", ids);
      if (error) throw new Error(error.message);
      for (const tutor of data ?? []) {
        tutorById.set(String(tutor.id), { email: tutor.email ?? null, role: tutor.role ?? null });
      }
    }

    const courses: RetirementCourse[] = [...courseRowById.entries()].map(([id, course]) => {
      const tutor = course.created_by ? tutorById.get(String(course.created_by)) : undefined;
      const role = tutor
        ? resolveUserRole(tutor.email ?? course.created_by_email, tutor.role)
        : resolveRoleByEmail(course.created_by_email);
      return {
        id,
        meetingMethod: course.meeting_method,
        founderTaught: isFounder(role),
        firstClassDate: firstClassDateByCourseId.get(id) ?? null,
      };
    });

    return countUpcomingDiscordClasses({
      classes: rows.map((row) => ({
        courseId: String(row.course_id),
        startsAt: row.starts_at,
        durationHours: row.duration_hours,
      })),
      courses,
      nowMs,
    });
  } catch (error) {
    console.error("Discord retirement: could not count upcoming Discord classes:", error);
    return null;
  }
};

/**
 * Whether Discord is retired for students right now. True only when website
 * meetings are configured, at least one course meets on the website, and the
 * count of upcoming Discord classes is a real zero. Any failed read is
 * "not retired".
 */
export const readDiscordRetirement = async (
  db: SupabaseClient,
  nowMs: number = Date.now()
): Promise<boolean> => {
  try {
    const configured = webMeetingsConfigured();
    if (!configured) {
      return false;
    }
    // Off unless management has switched it on: nothing here is automatic.
    const { data: settings, error: settingsError } = await db
      .from("site_settings")
      .select("discord_retirement_allowed")
      .eq("id", true)
      .maybeSingle();
    if (settingsError || settings?.discord_retirement_allowed !== true) {
      return false;
    }
    const webCourseCount = await countWebCourses(db);
    if (!webCourseCount) {
      return false;
    }
    const upcomingDiscordClassCount = await countUpcomingDiscordClassesInDatabase(db, nowMs);
    return discordIsRetired({
      retirementAllowed: true,
      webMeetingsConfigured: configured,
      webCourseCount,
      upcomingDiscordClassCount,
    });
  } catch (error) {
    console.error("Discord retirement: read failed:", error);
    return false;
  }
};

/**
 * When Discord was first retired for students (`site_settings.discord_retired_at`),
 * or null when it never was or the setting could not be read. The website uses
 * it to stop offering "Connect Discord" to students.
 */
export const discordRetiredAt = async (db: SupabaseClient): Promise<string | null> => {
  try {
    const { data, error } = await db
      .from("site_settings")
      .select("discord_retired_at")
      .eq("id", true)
      .maybeSingle();
    if (error) {
      return null;
    }
    const value = String((data as { discord_retired_at?: string | null } | null)?.discord_retired_at ?? "").trim();
    return value || null;
  } catch {
    return null;
  }
};

/**
 * Whether connecting Discord is closed to this person: Discord has been
 * retired for students and they are a student. Executives and everyone above
 * keep Discord, which the organisation itself still runs on.
 */
export const discordClosedTo = ({
  retiredAt,
  role,
}: {
  retiredAt: string | null | undefined;
  role: UserRole | null;
}): boolean => Boolean(String(retiredAt ?? "").trim()) && !isExecutive(role);

/** The same question for a signed-in account, reading the setting. Executives cost no query. */
export const discordClosedToAccount = async (
  db: SupabaseClient,
  role: UserRole | null
): Promise<boolean> => {
  if (isExecutive(role)) {
    return false;
  }
  return discordClosedTo({ retiredAt: await discordRetiredAt(db), role });
};
