export type EmailAccount = {
  id: string; name: string; email: string;
  /** Set only for students with a recognized grade, never for tutors or management. */
  grade?: number;
};
export type EmailCourse = { id: string; title: string; completed: boolean; studentIds: string[] };
export type EmailDirectory = { accounts: EmailAccount[]; courses: EmailCourse[] };
export type EmailResult = { sentCount: number; failedIds: string[] };

export const subjectLimit = 200;
export const messageLimit = 20_000;

// Account grades are free text: "8", "G8" and "Grade 8" all mean grade 8.
export function parseGrade(value: string | null | undefined): number | undefined {
  const match = /^(?:g|grade)?\s*0?([1-9]|1[0-2])$/i.exec(value?.trim() ?? "");
  return match ? Number(match[1]) : undefined;
}
