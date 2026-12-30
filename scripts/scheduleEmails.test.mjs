import { describe, expect, it } from "vitest";
import { parseRecoveredChanges } from "@/lib/scheduleReport";
import { formatCourseChangeDateTime } from "@/lib/courseChangeNotifications";
import { afterSetup, coursesForEmail, parseTorontoTime, parseUpdateEmail, summarizeRecovered } from "./scheduleEmails.mjs";

const html = (...lines) => `<p>A course you tutor, <strong>X</strong>, was updated.</p><ul>${lines.map((line) => `<li>${line}</li>`).join("")}</ul>`;
const HOUR = 60 * 60 * 1000;

describe("reading old update emails", () => {
  it("reads the times exactly as the site writes them, summer and winter", () => {
    for (const time of ["2027-01-12T22:00:00.000Z", "2026-07-02T04:30:00.000Z", "2026-11-01T17:05:00.000Z"]) {
      expect(new Date(parseTorontoTime(formatCourseChangeDateTime(time))).toISOString()).toBe(time);
    }
    expect(parseTorontoTime("Not set")).toBeNaN();
  });

  it("counts moves, bulk shifts and removals, and skips everything else", () => {
    const from = "2027-01-12T22:00:00.000Z", to = "2027-01-13T22:00:00.000Z";
    const move = parseUpdateEmail(html(
      `Class 1 was moved from ${formatCourseChangeDateTime(from)} to ${formatCourseChangeDateTime(to)}.`,
      "3 additional classes in the schedule were shifted."
    ), "2027-01-10T22:00:00.000Z");
    const removal = parseUpdateEmail(html(`Class 2 scheduled for ${formatCourseChangeDateTime(to)} was removed.`), "2027-01-13T20:00:00.000Z");
    const found = summarizeRecovered([move, removal], from, to);
    expect(found).toMatchObject({
      moves: { total: 1, early: 1 }, moveEdits: 1, movesWithUnknownNotice: 3, cancellations: { total: 1, late: 1 },
    });
    // The site must be able to read what the script saves.
    expect(parseRecoveredChanges(JSON.parse(JSON.stringify(found)))).toEqual(found);
  });

  it("does not count a shift of length, a rename or another course change", () => {
    expect(parseUpdateEmail(html("Class 1 duration changed from 60 min to 70 min.", "3 additional classes in the schedule were shifted."), "2027-01-10T22:00:00Z")).toBeNull();
    expect(parseUpdateEmail(html("Course description was updated."), "2027-01-10T22:00:00Z")).toBeNull();
    expect(parseUpdateEmail(null, "2027-01-10T22:00:00Z")).toBeNull();
  });

  it("leaves out the edits made while the course was being set up", () => {
    const created = Date.parse("2027-01-01T12:00:00Z");
    const edits = [5, 20, 60].map((minutes) => ({ at: new Date(created + minutes * 60 * 1000).toISOString() }));
    expect(afterSetup(edits, created)).toEqual([edits[2]]);
  });

  it("matches a course by title and tutor, and reports every course that fits", () => {
    const course = { id: "a", title: "Python", created_at: "2026-12-01T00:00:00Z", tutorEmails: ["Tutor@example.test"] };
    const email = { subject: "Course Updated: Python", created_at: "2026-12-05T00:00:00Z", to_addresses: [], bcc_addresses: ["tutor@example.test"] };
    const ids = (courses) => coursesForEmail(email, courses).map((item) => item.id);
    expect(ids([course])).toEqual(["a"]);
    expect(ids([course, { ...course, id: "b" }])).toEqual(["a", "b"]);
    expect(ids([{ ...course, tutorEmails: ["other@example.test"] }])).toEqual([]);
    expect(ids([{ ...course, created_at: new Date(Date.parse(email.created_at) + HOUR).toISOString() }])).toEqual([]);
  });
});
