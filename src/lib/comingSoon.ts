/**
 * "Coming soon" courses (November 2026): listed so families can see them,
 * but nobody can enroll yet. A course is coming soon when it is not completed
 * and any of these holds:
 * - management ticked "Coming soon" (`courses.coming_soon`), even though it
 *   already has class dates;
 * - it has no tutor (the account behind it is gone);
 * - it has no class dates yet.
 * The course list and the enroll route both use this, so the page and the
 * server never disagree.
 */
export type ComingSoonCourse = {
  is_completed?: boolean | null;
  coming_soon?: boolean | null;
  created_by_name?: string | null;
  created_by_email?: string | null;
  course_classes?: unknown[] | null;
};

export function hasNoTutor(course: ComingSoonCourse): boolean {
  return !course.created_by_name && !course.created_by_email;
}

export function isComingSoonCourse(course: ComingSoonCourse): boolean {
  if (course.is_completed) return false;
  if (course.coming_soon === true) return true;
  if (hasNoTutor(course)) return true;
  return (course.course_classes?.length ?? 0) === 0;
}

export const COMING_SOON_ENROL_ERROR =
  "This course is coming soon. Enrollment opens once it is ready.";
