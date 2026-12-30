// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ScheduleReportsMenu from "./ScheduleReportsMenu";
import { buildScheduleReport, type ScheduleChangeRow } from "@/lib/scheduleReport";

/** Admin → Schedule reports (SCHEDULE_REPORTS.md), with the API faked. */

let root: Root, container: HTMLDivElement;
let fetcher: ReturnType<typeof vi.fn<typeof fetch>>;
const row = (id: number, classId: string, extra: Partial<ScheduleChangeRow>): ScheduleChangeRow => ({
  id, course_id: "course", class_id: classId, edit_id: `edit-${id}`, kind: "added", old_starts_at: null, new_starts_at: null,
  old_duration_hours: 1, new_duration_hours: 1, changed_at: "2027-01-02T15:00:00Z", ...extra,
});
const report = buildScheduleReport([
  row(1, "a", { new_starts_at: "2027-01-12T22:00:00Z" }),
  row(2, "b", { new_starts_at: "2027-01-19T22:00:00Z" }),
  row(3, "a", { kind: "moved", old_starts_at: "2027-01-12T22:00:00Z", new_starts_at: "2027-01-13T22:00:00Z", changed_at: "2027-01-08T15:00:00Z" }),
  row(4, "b", { kind: "removed", old_starts_at: "2027-01-19T22:00:00Z", changed_at: "2027-01-19T20:00:00Z" }),
], 2);
const course = {
  courseId: "course", title: "Python - Beginner", tutorNames: ["Sam Sample"], ended: true, endsAt: "2027-01-13T23:00:00Z",
  partialSince: null, reportSentAt: "2027-01-19T21:00:00Z", recovered: null, report,
};
const show = async (body: unknown, status = 200) => {
  fetcher.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
  await act(async () => root.render(<ScheduleReportsMenu />));
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fetcher = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetcher);
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

describe("the schedule reports page", () => {
  it("shows the counts, and each class when opened", async () => {
    await show({ courses: [course] });
    expect(container.textContent).toContain("Sam Sample · ended Jan 13, 2027 · email sent Jan 19, 2027");
    expect(container.textContent).toContain("Moves: 1 · classes moved: 1 · edits: 1 (1 with 24 hours' notice or more · 0 with less than 24 hours' notice)");
    expect(container.textContent).toContain("Cancelled: 1 (0 with 24 hours' notice or more · 1 with less than 24 hours' notice)");
    expect(container.textContent).not.toContain("Not complete");
    expect(container.querySelector("table")).toBeNull();
    await act(async () => container.querySelector("button")?.click());
    expect(container.querySelectorAll("tbody tr")).toHaveLength(2);
    expect(container.textContent).toContain("Moved from Tue, Jan 12, 2027, 5:00 PM to Wed, Jan 13, 2027, 5:00 PM");
    expect(container.textContent).toContain("less than 24 hours ahead");
  });

  it("warns when a course's counts are not complete", async () => {
    await show({ courses: [{ ...course, partialSince: "2027-01-05T15:00:00Z" }] });
    expect(container.textContent).toContain("Not complete: this course was already running when schedule history began on Jan 5, 2027.");
  });

  it("splits the changes found in old emails at 24 hours too", async () => {
    await show({ courses: [{ ...course, partialSince: "2027-01-05T15:00:00Z", recovered: {
      from: "2026-12-01T15:00:00Z", to: "2027-01-05T15:00:00Z", moves: { total: 1, early: 1, late: 0, afterStart: 0 }, moveEdits: 1,
      movesWithUnknownNotice: 2, cancellations: { total: 2, early: 1, late: 1, afterStart: 0 }, addedCount: 0, lines: [],
    } }] });
    expect(container.textContent).toContain("Cancelled: 2 (1 with 24 hours' notice or more · 1 with less than 24 hours' notice)");
    expect(container.textContent).toContain("Moves: 3 · edits: 1 (1 with 24 hours' notice or more · 0 with less than 24 hours' notice · 2 with unknown notice)");
  });

  it("shows the server's refusal", async () => {
    await show({ error: "Forbidden." }, 403);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("Forbidden.");
  });
});
