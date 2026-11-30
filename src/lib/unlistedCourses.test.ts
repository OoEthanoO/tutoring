import { describe, expect, it } from "vitest";
import { canSeeUnlistedCourse } from "./unlistedCourses";

const course = { unlisted: true, created_by: "tutor", co_tutor_id: "co" };
const nobody = { userId: null, isManagement: false, enrolled: false };

describe("canSeeUnlistedCourse", () => {
  it("shows a listed course to everyone", () => {
    expect(canSeeUnlistedCourse({ unlisted: false }, nobody)).toBe(true);
    expect(canSeeUnlistedCourse({}, nobody)).toBe(true);
  });
  it("hides an unlisted course from visitors and other users", () => {
    expect(canSeeUnlistedCourse(course, nobody)).toBe(false);
    expect(canSeeUnlistedCourse(course, { ...nobody, userId: "someone" })).toBe(false);
  });
  it("shows it to management, its tutors and its students", () => {
    expect(canSeeUnlistedCourse(course, { ...nobody, userId: "m", isManagement: true })).toBe(true);
    expect(canSeeUnlistedCourse(course, { ...nobody, userId: "tutor" })).toBe(true);
    expect(canSeeUnlistedCourse(course, { ...nobody, userId: "co" })).toBe(true);
    expect(canSeeUnlistedCourse(course, { ...nobody, userId: "s", enrolled: true })).toBe(true);
  });
});
