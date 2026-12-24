import { describe, expect, it } from "vitest";
import { listedHoursTaught } from "@/lib/hoursTaught";

const now = Date.parse("2026-12-24T00:00:00Z");
const past = { starts_at: "2026-12-20T23:00:00Z", duration_hours: 1.5 };
const future = { starts_at: "2027-01-10T23:00:00Z", duration_hours: 1 };

describe("listedHoursTaught", () => {
  it("adds legacy completed classes and classes that have started", () => {
    expect(
      listedHoursTaught(
        [
          { is_completed: true, completed_class_count: 10, course_classes: [] },
          { course_classes: [past, past, future] },
        ],
        now
      )
    ).toBe(13);
  });
  it("leaves out unlisted courses, which management can see", () => {
    expect(listedHoursTaught([{ course_classes: [past, past] }, { unlisted: true, course_classes: [past] }], now)).toBe(3);
  });
});
