import { describe, expect, it } from "vitest";
import { coursePath, loginReturnTo } from "./courseLinks";

const id = "ec6aa3a6-81cf-4225-9f0f-5a6466ec410e";
describe("course sign-in destinations", () => {
  it("keeps a specific course through sign-in and onboarding", () => {
    const path = coursePath(id);
    expect(path).toBe("/?menu=all_courses&course_id=" + id);
    expect(loginReturnTo(loginReturnTo(path))).toBe(path);
    expect(loginReturnTo("/class-exercises/" + id)).toBe("/class-exercises/" + id);
  });

  it("only returns to a recognized local destination", () => {
    for (const path of [null, [], "//example.test", "/?menu=manage_courses&course_id=" + id,
      coursePath(id) + "&extra=1", coursePath("not a course"), coursePath(id) + "#other"]) {
      expect(loginReturnTo(path)).toBe("/");
    }
  });
});
