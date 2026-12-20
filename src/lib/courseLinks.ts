import { exerciseReturnTo } from "./classExercises";

const coursePrefix = "/?menu=all_courses&course_id=";
const courseIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const coursePath = (id: string) => coursePrefix + encodeURIComponent(id);

// Accept only destinations we generate, including after profile completion.
export function loginReturnTo(value: unknown) {
  if (typeof value === "string" && value.startsWith(coursePrefix)) {
    const id = value.slice(coursePrefix.length);
    if (courseIdPattern.test(id)) return coursePath(id);
  }
  return exerciseReturnTo(value);
}
