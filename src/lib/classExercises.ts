export type ExerciseCodeComment = { start: number; end: number; text: string };
export type ExerciseQuestion = {
  id: string; class_id: string; number: number; prompt: string;
  language?: "text" | "python"; starter_code?: string; allow_errors?: boolean;
  opened_at: string; closes_at: string; stopped_at: string | null;
};
export type ExerciseSubmission = {
  id: string; question_id: string; student_id: string; attempt: number; answer: string;
  status: "pending" | "correct" | "incorrect"; feedback: string;
  code_comments?: ExerciseCodeComment[];
  submitted_at: string; graded_at: string | null; studentName?: string;
};
export type ExerciseState = {
  classId: string; courseTitle: string; classTitle: string; startsAt: string;
  currentQuestionId: string | null; questions: ExerciseQuestion[];
  submissions: ExerciseSubmission[]; serverNow: number; canSubmit: boolean;
  announced: boolean; link: string;
  /** Students only: how many people have the current question marked perfect. A number, never who. */
  perfectCount?: number | null;
  /** False until the production Python exercise migration is visible to the API. */
  pythonReady?: boolean;
};
/** Coding courses start on Python exercises; every other subject starts on written answers. */
export const isCodingCourse = (title: string | undefined) => /\b(python|java|javascript|c\+\+|coding|code|programming|computer science|software)\b|c\+\+/i.test(title ?? "");
/** Written work reads as text. Recorder questions in coding courses are untyped but often hold code. */
export const isProse = (question: Pick<ExerciseQuestion, "language"> | undefined, courseTitle: string | undefined) =>
  question?.language !== "python" && !isCodingCourse(courseTitle);
export const exerciseIdValid = (id: unknown): id is string =>
  typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
export const exerciseReturnTo = (path: unknown) =>
  typeof path === "string" && path.startsWith("/class-exercises/") && exerciseIdValid(path.slice("/class-exercises/".length)) ? path : "/";
export const exerciseOpen = (question: ExerciseQuestion | undefined, currentId: string | null, now: number) =>
  !!question && question.id === currentId && !question.stopped_at && now >= Date.parse(question.opened_at) && now < Date.parse(question.closes_at);
export const exerciseSecondsLeft = (question: ExerciseQuestion | undefined, currentId: string | null, now: number) =>
  exerciseOpen(question, currentId, now) ? Math.max(0, Math.ceil((Date.parse(question!.closes_at) - now) / 1000)) : 0;
/** Time left over when a tutor stopped the question early; 0 if it ran out. */
export const exerciseUnusedSeconds = (question: ExerciseQuestion | undefined) =>
  question?.stopped_at ? Math.max(0, Math.ceil((Date.parse(question.closes_at) - Date.parse(question.stopped_at)) / 1000)) : 0;
export const clockText = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
export const exerciseCanSubmit = (open: boolean, latest?: ExerciseSubmission) => open && (!latest || latest.status === "incorrect");

export function validateExerciseAction(action: unknown, input: Record<string, unknown>, student: boolean): string | null {
  if (typeof action !== "string" || !((student ? ["submit"] : ["publish", "stop", "grade", "announce", "error_policy", "reopen", "timer"]).includes(String(action)))) return "Unknown exercise action.";
  const text = (value: unknown, max: number, required = true) => typeof value === "string" && value.length <= max && (!required || value.trim().length > 0);
  if (action === "publish" && (!exerciseIdValid(input.id) || !text(input.prompt, 16000) || !Number.isInteger(input.durationSeconds) || Number(input.durationSeconds) < 10 || Number(input.durationSeconds) > 7200)) return "Enter a question and a duration between 10 seconds and 120 minutes.";
  if (action === "publish" && ((input.language != null && input.language !== "python" && input.language !== "text") || (input.allowErrors != null && typeof input.allowErrors !== "boolean") || (input.starterCode != null && !text(input.starterCode, 30000, false)))) return "Choose a supported exercise type and keep starter code under 30,000 characters.";
  if (action === "error_policy" && (!exerciseIdValid(input.questionId) || typeof input.allowErrors !== "boolean")) return "Choose a Python question and a submission setting.";
  if (action === "reopen" && (!exerciseIdValid(input.questionId) || !Number.isInteger(input.durationSeconds) || Number(input.durationSeconds) < 10 || Number(input.durationSeconds) > 7200)) return "Select the current question and a duration from 10 seconds to 120 minutes.";
  if (action === "timer") {
    const { durationSeconds: total, addSeconds: add } = input;
    const setsTime = add === undefined && Number.isInteger(total) && Number(total) >= 10 && Number(total) <= 7200;
    const addsTime = total === undefined && Number.isInteger(add) && add !== 0 && Math.abs(Number(add)) <= 7200;
    if (!exerciseIdValid(input.questionId) || (!setsTime && !addsTime)) return "Choose a time from 10 seconds to 120 minutes.";
  }
  if (action === "submit" && (!exerciseIdValid(input.id) || !exerciseIdValid(input.questionId) || !text(input.answer, 30000))) return "Enter an answer of at most 30,000 characters.";
  if (action === "stop" && !exerciseIdValid(input.questionId)) return "Choose a question to stop.";
  if (action === "grade" && (!exerciseIdValid(input.submissionId) || !["correct", "incorrect"].includes(String(input.status)) || !text(input.feedback, 10000, false))) return "Choose correct or incorrect and keep feedback under 10,000 characters.";
  if (action === "grade" && input.comments !== undefined && !exerciseCommentsValid(input.comments)) return "Choose valid code ranges and write a short comment for each.";
  return null;
}

/** Include a comment that was typed but not added, so grading never drops it. */
export const withPendingComment = (comments: ExerciseCodeComment[], pending: ExerciseCodeComment | null) =>
  pending?.text.trim() && comments.length < 30 ? [...comments, { ...pending, text: pending.text.trim() }] : comments;

export function exerciseCommentsValid(value: unknown, answer?: string): value is ExerciseCodeComment[] {
  if (!Array.isArray(value) || value.length > 30) return false;
  return value.every(c => {
    if (!c || typeof c !== "object" || !Number.isInteger(c.start) || !Number.isInteger(c.end) ||
        c.start < 0 || c.end <= c.start || c.end > (answer?.length ?? 30000) ||
        typeof c.text !== "string" || !c.text.trim() || c.text.length > 1500) return false;
    const splits = (i: number) => answer && i > 0 && i < answer.length &&
      /[\uD800-\uDBFF]/.test(answer[i - 1]) && /[\uDC00-\uDFFF]/.test(answer[i]);
    return !splits(c.start) && !splits(c.end);
  });
}
