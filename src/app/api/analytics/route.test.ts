import { afterEach, describe, expect, it, vi } from "vitest";
import { loadCoreRows, type CoreRows } from "@/lib/impactStats";
import { GET } from "./route";

vi.mock("@/lib/authServer", () => ({ getAdminClient: vi.fn() }));
vi.mock("@/lib/impactStats", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/impactStats")>(),
  loadCoreRows: vi.fn(),
}));

const now = Date.parse("2026-12-02T20:00:00Z");
const iso = (offsetHours: number) => new Date(now + offsetHours * 3_600_000).toISOString();
const course = (id: string, completed = false) => ({
  id,
  title: id,
  is_completed: completed,
  created_at: iso(-48),
  created_by: null,
  completed_class_count: null,
});
const lesson = (courseId: string, offsetHours: number) => ({
  id: `${courseId}-${offsetHours}`,
  course_id: courseId,
  starts_at: iso(offsetHours),
  duration_hours: 1,
});

afterEach(() => vi.restoreAllMocks());

describe("attendance by course", () => {
  it("shows only ongoing courses and retains the all-course attendance total", async () => {
    vi.spyOn(Date, "now").mockReturnValue(now);
    const tracked = ["upcoming", "in-session", "ended", "archived"];
    const completedLessons = tracked.map((id) => lesson(id, -24));
    const rows: CoreRows = {
      users: [],
      courses: [
        ...tracked.map((id) => course(id, id === "archived")),
        course("untracked"),
        course("not-started"),
        course("ended-untracked"),
      ],
      classes: [
        ...completedLessons,
        lesson("upcoming", 24),
        lesson("in-session", -.5),
        lesson("ended", -1),
        lesson("archived", 24),
        lesson("untracked", -24),
        lesson("untracked", 24),
        lesson("not-started", 24),
        lesson("ended-untracked", -24),
      ],
      enrollments: tracked.map((id) => ({
        course_id: id,
        student_id: "student",
        created_at: iso(-48),
      })),
      attendance: completedLessons.map((cls) => ({
        class_id: cls.id,
        course_id: cls.course_id,
        user_id: cls.course_id === "ended" ? "tutor" : "student",
        is_tutor: cls.course_id === "ended",
      })),
      withdrawals: [],
      donations: [],
    };
    vi.mocked(loadCoreRows).mockResolvedValue(rows);

    const response = await GET();
    expect(response.status).toBe(200);
    const analytics = await response.json();
    expect(analytics.charts.attendanceByCourse.map((row: { courseId: string }) => row.courseId))
      .toEqual(["in-session", "upcoming"]);
    expect(analytics.charts.untrackedCourses.map((row: { courseId: string }) => row.courseId))
      .toEqual(["untracked"]);
    expect(analytics.totals.attendance).toEqual({
      rate: 0.75, attendedSlots: 3, enrolledSlots: 4, trackedClasses: 4,
    });
  });
});
