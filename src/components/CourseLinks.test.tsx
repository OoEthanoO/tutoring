// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { coursePath } from "@/lib/courseLinks";
import CoursesMenu from "./CoursesMenu";

vi.mock("@/lib/authClient", () => ({ getCurrentUser: async () => null, onAuthChange: () => () => {} }));
vi.mock("./Notification", () => ({ useNotification: () => ({ showNotification: vi.fn() }) }));

const id = "ec6aa3a6-81cf-4225-9f0f-5a6466ec410e";
const course = {
  id, title: "Grade 9 Science", created_by_name: "Test tutor", created_at: "2026-10-01T15:00:00Z",
  course_classes: [{ id: "lesson", title: "Lesson 1", starts_at: "2099-10-01T15:00:00Z", duration_hours: 1 }],
};
let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.history.replaceState(null, "", coursePath(id));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});
async function open(extra = {}) {
  vi.stubGlobal("fetch", async () => Response.json({ courses: [{ ...course, ...extra }] }));
  await act(async () => root.render(<CoursesMenu initialCourseId={id} />));
}
it("opens the course, carries it into sign-in, and clears the URL on close", async () => {
  await open();
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain(course.title);
  const link = dialog.querySelector<HTMLAnchorElement>('a[href^="/login"]')!;
  expect(new URL(link.href).searchParams.get("next")).toBe(coursePath(id));
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(false);
  await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Close course details"]')!.click());
  expect(location.search).toBe("?menu=all_courses");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
it.each([{ coming_soon: true }, { is_completed: true }, { max_students: 1, enrollment_count: 1 }])(
  "does not offer enrollment for unavailable courses %o", async extra => {
    await open(extra);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.querySelector('a[href^="/login"]')).toBeNull();
  }
);
it("does not count coming-soon courses as available spots", async () => {
  await open({ coming_soon: true });
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Close course details"]')!.click());
  const filter = [...container.querySelectorAll("button")].find(b => b.textContent === "Spots available")!;
  await act(async () => filter.click());
  expect(container.textContent).toContain("No courses match.");
});
