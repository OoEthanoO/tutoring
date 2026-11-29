import { describe, expect, it } from "vitest";
import { isComingSoonCourse } from "./comingSoon";

const tutor = { created_by_name: "Tutor", created_by_email: "t@example.com" };
const classes = [{ starts_at: "2027-01-09T01:00:00Z" }];

describe("isComingSoonCourse", () => {
  it("is coming soon without class dates", () => {
    expect(isComingSoonCourse({ ...tutor, course_classes: [] })).toBe(true);
    expect(isComingSoonCourse({ ...tutor })).toBe(true);
  });

  it("is coming soon without a tutor, even with classes", () => {
    expect(isComingSoonCourse({ course_classes: classes })).toBe(true);
  });

  it("is coming soon when management set it, even with classes", () => {
    expect(isComingSoonCourse({ ...tutor, course_classes: classes, coming_soon: true })).toBe(true);
  });

  it("is open with a tutor and classes and no override", () => {
    expect(isComingSoonCourse({ ...tutor, course_classes: classes, coming_soon: false })).toBe(false);
    expect(isComingSoonCourse({ ...tutor, course_classes: classes })).toBe(false);
  });

  it("is never coming soon once completed", () => {
    expect(isComingSoonCourse({ ...tutor, is_completed: true, coming_soon: true })).toBe(false);
    expect(isComingSoonCourse({ is_completed: true, course_classes: [] })).toBe(false);
  });
});
