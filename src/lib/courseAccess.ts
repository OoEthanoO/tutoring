import type { SupabaseClient } from "@supabase/supabase-js";
import type { SessionUser } from "@/lib/authServer";
import { isFounder, resolveAccountRole } from "@/lib/roles";

/**
 * Who someone is to a course: the one answer course chat and class meetings
 * both go by. Tutors are the course's owner and co-tutor; management is the
 * founder trio and their shadows; students are enrolled. Anyone else has no
 * access.
 */

export type CourseRole = "tutor" | "management" | "student";

export type AccessCourse = {
  id: string;
  title: string;
  created_by: string | null;
  co_tutor_id: string | null;
  deleted_at: string | null;
  meeting_method: string | null;
  zen_mode_enabled: boolean | null;
  unlisted?: boolean | null;
};

export const accessCourseColumns = "id, title, created_by, co_tutor_id, deleted_at, meeting_method, zen_mode_enabled, unlisted";

export type CourseAccess = { course: AccessCourse; role: CourseRole };

export const isUuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

/** The role for a course already loaded. `enrolled` is only consulted for non-staff. */
export const courseRoleOf = (
  user: SessionUser,
  course: Pick<AccessCourse, "created_by" | "co_tutor_id">,
  enrolled: boolean
): CourseRole | null => {
  if (course.created_by === user.id || course.co_tutor_id === user.id) return "tutor";
  if (isFounder(resolveAccountRole(user))) return "management";
  return enrolled ? "student" : null;
};

/** Tutors and management run a class; students attend it. */
export const canRunCourse = (role: CourseRole): boolean => role !== "student";

export const getCourseAccess = async (
  db: SupabaseClient,
  user: SessionUser | null,
  courseId: string
): Promise<CourseAccess | null> => {
  if (!user || !isUuid(courseId)) return null;
  const { data } = await db.from("courses").select(accessCourseColumns).eq("id", courseId).maybeSingle();
  const course = data as AccessCourse | null;
  if (!course || course.deleted_at) return null;
  let enrolled = false;
  if (courseRoleOf(user, course, false) === null) {
    const { data: row } = await db
      .from("course_enrollments")
      .select("id")
      .eq("course_id", courseId)
      .eq("student_id", user.id)
      .maybeSingle();
    enrolled = Boolean(row);
  }
  const role = courseRoleOf(user, course, enrolled);
  return role ? { course, role } : null;
};
