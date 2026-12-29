/**
 * A course's Google Classroom code: tutors and management set it, and everyone
 * in the class room sees it at the top. Google's codes are letters and numbers
 * only. A pasted invite link (…?cjc=code) works too.
 */

const pattern = /^[A-Za-z0-9]{5,12}$/;

/** The code, null to remove it, or undefined when it is not a class code. */
export const readClassroomCode = (value: unknown): string | null | undefined => {
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (!text) return null;
  const code = /[?&]cjc=([^&#\s]+)/i.exec(text)?.[1] ?? text;
  return pattern.test(code) ? code : undefined;
};
