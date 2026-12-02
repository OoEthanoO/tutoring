/**
 * Unlisted courses (December 2026), such as the App Store review demo course:
 * `courses.unlisted`, ticked by the trio in Manage courses.
 * - The course list shows one only to management, its tutor and co-tutor, and
 *   its enrolled students (`GET /api/courses`).
 * - Nobody can enroll themselves or ask to; management adds students directly.
 * - The public impact numbers leave it out.
 */
export type UnlistedCourse = {
  unlisted?: boolean | null;
  created_by?: string | null;
  co_tutor_id?: string | null;
};

export function canSeeUnlistedCourse(
  course: UnlistedCourse,
  viewer: { userId: string | null; isManagement: boolean; enrolled: boolean }
): boolean {
  if (course.unlisted !== true) return true;
  if (viewer.isManagement || viewer.enrolled) return true;
  if (!viewer.userId) return false;
  return course.created_by === viewer.userId || course.co_tutor_id === viewer.userId;
}

export const UNLISTED_ENROL_ERROR = "This course is not open for enrollment.";

/**
 * In the iOS app an unlisted course (the App Store review demo) belongs to its
 * enrolled students only: its tutor and management neither see it in My classes
 * or Chats nor get its chat notifications. The website is unchanged.
 */
export const hiddenFromStaffInApp = (course: { unlisted?: boolean | null }): boolean =>
  isUnlistedCourse(course);

/** The class reminders cron sends an unlisted course no reminders, digests or follow-ups. */
export const isUnlistedCourse = (course: { unlisted?: boolean | null }): boolean => course.unlisted === true;
