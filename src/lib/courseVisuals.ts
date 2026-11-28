// What a course looks like at a glance: its subject (worked out from the title,
// since courses have no subject field), that subject's colour and icon, and the
// short facts a course card shows. Pure, so the cards and their tests share it.

export type CourseSubjectKey =
  | "coding"
  | "math"
  | "science"
  | "writing"
  | "languages"
  | "arts"
  | "other";

export type CourseSubject = {
  key: CourseSubjectKey;
  label: string;
  /** The subject's colour. Cards tint their banner with it and draw the icon in it. */
  color: string;
};

const SUBJECTS: Record<CourseSubjectKey, CourseSubject> = {
  coding: { key: "coding", label: "Coding", color: "#7c5cff" },
  math: { key: "math", label: "Math", color: "#2f7df6" },
  science: { key: "science", label: "Science", color: "#0f9d76" },
  writing: { key: "writing", label: "English", color: "#c77700" },
  languages: { key: "languages", label: "Languages", color: "#e0527f" },
  arts: { key: "arts", label: "Arts", color: "#b84fd0" },
  other: { key: "other", label: "Course", color: "#64748b" },
};

// Checked in order, so "Computer Science" is coding, not science.
const KEYWORDS: [CourseSubjectKey, RegExp][] = [
  ["coding", /\b(python|java|javascript|typescript|scratch|coding|code|programming|c\+\+|html|css|web dev|computer|ccc|usaco|algorithm|data structure|machine learning|artificial intelligence|ai|robotics|app dev|game dev)/i],
  ["math", /\b(math|maths|mathematics|algebra|geometry|calculus|trigonometry|trig|functions|fractions|arithmetic|statistics|probability|proofs?|number theory|vectors|waterloo|euclid|gauss|pascal|cayley|fermat)/i],
  ["science", /\b(science|chemistry|physics|biology|stoichiometry|astronomy|ecology|genetics|lab)/i],
  ["languages", /\b(french|spanish|mandarin|chinese|korean|japanese|german|italian|latin|esl|conversation)/i],
  ["writing", /\b(english|essay|writing|reading|grammar|literature|vocabulary|spelling|debate|public speaking|poetry|novel)/i],
  ["arts", /\b(art|drawing|painting|music|piano|guitar|violin|design|photography|animation)/i],
];

export const courseSubject = (title: string | null | undefined): CourseSubject => {
  const text = title ?? "";
  for (const [key, pattern] of KEYWORDS) {
    if (pattern.test(text)) return SUBJECTS[key];
  }
  return SUBJECTS.other;
};

export const subjectByKey = (key: CourseSubjectKey): CourseSubject => SUBJECTS[key];

/** Up to two initials for a tutor's avatar: "Avery Stone" is "AS". */
export const initials = (name: string | null | undefined): string => {
  const words = (name ?? "").replace(/@.*$/, "").split(/[\s._-]+/).filter(Boolean);
  if (words.length === 0) return "?";
  const first = words[0][0] ?? "";
  const last = words.length > 1 ? words[words.length - 1][0] ?? "" : "";
  return (first + last).toUpperCase();
};

type ClassLike = { starts_at: string; duration_hours?: number | null };

export type CourseSchedule =
  | { kind: "live" }
  | { kind: "starts"; at: Date; classCount: number }
  | { kind: "next"; at: Date; left: number; classCount: number }
  | { kind: "ended"; classCount: number }
  | { kind: "none" };

/**
 * Where a course is in its run. `classEndMs` is passed in so this file stays free
 * of the timing rules (a class's end depends on its duration).
 */
export const courseSchedule = (
  classes: ClassLike[] | null | undefined,
  nowMs: number,
  classEndMs: (startMs: number, durationHours?: number | null) => number
): CourseSchedule => {
  const starts = (classes ?? [])
    .map((item) => ({ start: new Date(item.starts_at).getTime(), duration: item.duration_hours }))
    .filter((item) => Number.isFinite(item.start))
    .sort((a, b) => a.start - b.start);
  if (starts.length === 0) return { kind: "none" };
  if (starts.some((item) => nowMs >= item.start && nowMs <= classEndMs(item.start, item.duration))) {
    return { kind: "live" };
  }
  const upcoming = starts.filter((item) => item.start > nowMs);
  if (upcoming.length === 0) return { kind: "ended", classCount: starts.length };
  const at = new Date(upcoming[0].start);
  return upcoming.length === starts.length
    ? { kind: "starts", at, classCount: starts.length }
    : { kind: "next", at, left: upcoming.length, classCount: starts.length };
};

export type SeatInfo = {
  enrolled: number;
  /** null when the course has no limit. */
  max: number | null;
  left: number | null;
  isFull: boolean;
  /** 0 to 1, for the bar. 0 when there is no limit. */
  fill: number;
};

export const seatInfo = (enrolled: number | null | undefined, max: number | null | undefined): SeatInfo => {
  const count = Math.max(0, enrolled ?? 0);
  if (typeof max !== "number" || max <= 0) {
    return { enrolled: count, max: null, left: null, isFull: false, fill: 0 };
  }
  const left = Math.max(0, max - count);
  return { enrolled: count, max, left, isFull: count >= max, fill: Math.min(1, count / max) };
};

/** The words under the seat bar: "3 spots left", "Full", "4 enrolled". */
export const seatLabel = (seats: SeatInfo): string => {
  if (seats.max === null) return `${seats.enrolled} enrolled`;
  if (seats.isFull) return "Full";
  return seats.left === 1 ? "1 spot left" : `${seats.left} spots left`;
};
