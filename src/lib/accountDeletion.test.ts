import { describe, expect, it } from "vitest";
import { deletionNotice, deletionRefusal } from "@/lib/accountDeletion";

describe("deletionRefusal", () => {
  const ok = { isManagement: false, isImpersonating: false, teachingTitles: [] };
  it("lets a student or a tutor with nothing left to teach delete their account", () => {
    expect(deletionRefusal(ok)).toBeNull();
  });
  it("refuses while impersonating, for management, and for tutors with classes to come", () => {
    expect(deletionRefusal({ ...ok, isImpersonating: true })).toMatch(/signed in as someone else/);
    expect(deletionRefusal({ ...ok, isManagement: true })).toMatch(/Management accounts/);
    expect(deletionRefusal({ ...ok, teachingTitles: ["Grade 9 Math"] })).toMatch(/You still teach Grade 9 Math/);
  });
  it("lists at most three courses", () => {
    expect(deletionRefusal({ ...ok, teachingTitles: ["A", "B", "C", "D"] })).toContain("A, B, C, and more");
  });
  it("names the person in the notice", () => {
    expect(deletionNotice("Sam", "student")).toContain("**Sam** (student)");
  });
});
