/**
 * What `GET /api/courses` may send. The list is public (signed-out visitors
 * see it), and many tutors are minors, so their email addresses go to
 * management only. Everyone else gets their names.
 *
 * Emails are set to null, not left out, so apps reading the list keep the
 * same fields.
 */
export type CourseTutorEmails = {
  created_by_email?: string | null;
  co_tutor_email?: string | null;
};

export function withTutorEmailsFor<T extends CourseTutorEmails>(course: T, viewer: { isManagement: boolean }): T {
  if (viewer.isManagement) return course;
  return { ...course, created_by_email: null, co_tutor_email: null };
}
