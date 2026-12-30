import { describe, expect, it } from "vitest";
import {
  buildScheduleReport,
  parseRecoveredChanges,
  publishedChangeIdFor,
  shouldSendScheduleReport,
  type ScheduleChangeRow,
  type ScheduleTrackingRow,
} from "./scheduleReport";
import { scheduleReportEmail } from "./scheduleReportEmail";

const HOUR = 60 * 60 * 1000, MINUTE = 60 * 1000;
const at = (value: string) => new Date(value).toISOString();
const plus = (value: string, ms: number) => new Date(Date.parse(value) + ms).toISOString();

// Three weekly classes at 5 PM Toronto time, published on January 2.
const one = at("2027-01-12T22:00:00Z"), two = at("2027-01-19T22:00:00Z"), three = at("2027-01-26T22:00:00Z");
const publishedAt = at("2027-01-02T15:00:00Z");

let id = 0;
const row = (kind: ScheduleChangeRow["kind"], classId: string, changedAt: string, extra: Partial<ScheduleChangeRow> = {}): ScheduleChangeRow => ({
  id: ++id, course_id: "course", class_id: classId, edit_id: `edit-${id}`, kind,
  old_starts_at: null, new_starts_at: null, old_duration_hours: null, new_duration_hours: null, changed_at: changedAt, ...extra,
});
const added = (classId: string, startsAt: string, changedAt = publishedAt) =>
  row("added", classId, changedAt, { new_starts_at: startsAt, new_duration_hours: 1 });
const moved = (classId: string, from: string, to: string, changedAt: string, editId?: string) =>
  row("moved", classId, changedAt, {
    old_starts_at: from, new_starts_at: to, old_duration_hours: 1, new_duration_hours: 1, ...(editId ? { edit_id: editId } : {}),
  });
const removed = (classId: string, from: string, changedAt: string) =>
  row("removed", classId, changedAt, { old_starts_at: from, old_duration_hours: 1 });

const published = () => {
  id = 0;
  return [added("a", one), added("b", two), added("c", three)];
};
const report = (changes: (rows: ScheduleChangeRow[]) => ScheduleChangeRow[]) => {
  const base = published();
  return buildScheduleReport([...base, ...changes(base)], 3);
};

describe("the comparison", () => {
  it("counts nothing for a course that kept its schedule", () => {
    const result = report(() => []);
    expect(result).toMatchObject({ publishedCount: 3, finalCount: 3, addedCount: 0, differentTimeCount: 0, moveEdits: 0, resizes: 0 });
    expect(result.moves.total + result.cancellations.total).toBe(0);
    expect(result.classes.map((lesson) => lesson.number)).toEqual([1, 2, 3]);
  });

  it("splits cancellations at exactly 24 hours before the class", () => {
    const result = report(() => [
      removed("a", one, plus(one, -24 * HOUR)),
      removed("b", two, plus(two, -24 * HOUR + 1)),
      removed("c", three, plus(three, 1)),
    ]);
    expect(result.cancellations).toEqual({ total: 3, early: 1, late: 1, afterStart: 1 });
    expect(result.finalCount).toBe(0);
    expect(result.classes.every((lesson) => lesson.final === null)).toBe(true);
  });

  it("counts every move, even back to the published time", () => {
    const later = plus(two, 24 * HOUR);
    const result = report(() => [
      moved("b", two, later, plus(two, -72 * HOUR)),
      moved("b", later, two, plus(two, -48 * HOUR)),
    ]);
    expect(result.moves).toEqual({ total: 2, early: 2, late: 0, afterStart: 0 });
    expect(result).toMatchObject({ moveEdits: 2, movedClassCount: 1, differentTimeCount: 0 });
  });

  it("counts one bulk shift as one edit of many classes", () => {
    const when = plus(one, -5 * HOUR);
    const result = report(() => [
      moved("a", one, plus(one, HOUR), when, "bulk"),
      moved("b", two, plus(two, HOUR), when, "bulk"),
      moved("c", three, plus(three, HOUR), when, "bulk"),
    ]);
    expect(result).toMatchObject({ moveEdits: 1, movedClassCount: 3, differentTimeCount: 3 });
    expect(result.moves).toEqual({ total: 3, early: 2, late: 1, afterStart: 0 });
  });

  it("goes by the earlier time when a class is brought forward", () => {
    const now = plus(two, -100 * HOUR);
    const result = report(() => [moved("b", two, plus(now, 3 * HOUR), now)]);
    expect(result.moves).toMatchObject({ total: 1, late: 1 });
  });

  it("keeps classes added later apart, including one cancelled again", () => {
    const extra = plus(three, 48 * HOUR);
    const result = report(() => [
      added("d", extra, plus(two, HOUR)),
      added("e", plus(extra, HOUR), plus(two, HOUR)),
      removed("e", plus(extra, HOUR), plus(two, 2 * HOUR)),
    ]);
    expect(result).toMatchObject({ publishedCount: 3, addedCount: 2, finalCount: 4 });
    expect(result.cancellations.total).toBe(1);
    expect(result.classes.slice(3).map((lesson) => [lesson.number, lesson.published])).toEqual([[null, null], [null, null]]);
  });

  it("counts a change of length on its own, not as a move", () => {
    const result = report(() => [row("resized", "a", plus(one, -48 * HOUR), {
      old_starts_at: one, new_starts_at: one, old_duration_hours: "1.00", new_duration_hours: "1.17",
    })]);
    expect(result.resizes).toBe(1);
    expect(result.moves.total).toBe(0);
    expect(result.classes[0].final).toEqual({ startsAt: one, minutes: 70 });
  });

  it("treats changes made while the course was set up as part of what was published", () => {
    const base = published();
    const rows = [...base, moved("a", one, plus(one, HOUR), plus(publishedAt, MINUTE)), removed("c", three, plus(publishedAt, 2 * MINUTE))];
    const result = buildScheduleReport(rows, 5);
    expect(result).toMatchObject({ publishedCount: 2, finalCount: 2 });
    expect(result.moves.total + result.cancellations.total).toBe(0);
    expect(result.classes[0].published?.startsAt).toBe(plus(one, HOUR));
  });
});

const course = (starts: string[], extra = {}) => ({
  created_by_name: "Tutor", course_classes: starts.map((starts_at) => ({ starts_at, duration_hours: 1 })), ...extra,
});

describe("when a course counts as published", () => {
  const settled = Date.parse(publishedAt) + 20 * MINUTE;
  it("waits until the schedule has stayed the same for 20 minutes", () => {
    const rows = published();
    expect(publishedChangeIdFor(course([one, two, three]), rows, settled - 1)).toBeNull();
    expect(publishedChangeIdFor(course([one, two, three]), rows, settled)).toBe(3);
  });
  it.each([
    ["coming soon", { coming_soon: true }], ["without a tutor", { created_by_name: null }], ["in the trash", { deleted_at: publishedAt }],
    ["imported", { is_completed: true }], ["unlisted", { unlisted: true }], ["without classes", { course_classes: [] }],
  ])("leaves out a course %s", (_name, extra) => {
    expect(publishedChangeIdFor(course([one], extra), published(), settled)).toBeNull();
  });
});

describe("when the report is emailed", () => {
  const tracking: ScheduleTrackingRow = {
    course_id: "course", published_change_id: 3, tracked_from: publishedAt, partial: false, recovered: null, report_sent_at: null,
  };
  const end = Date.parse(three) + HOUR;
  const full = course([one, two, three]);

  it("goes once, when the last class has ended", () => {
    const rows = published();
    expect(shouldSendScheduleReport(full, tracking, rows, end - 1)).toBe(false);
    expect(shouldSendScheduleReport(full, tracking, rows, end)).toBe(true);
    expect(shouldSendScheduleReport(full, { ...tracking, report_sent_at: new Date(end).toISOString() }, rows, end + HOUR)).toBe(false);
  });

  it("still goes when the last class was cancelled days after the one before it", () => {
    const cancelledAt = plus(three, -2 * HOUR);
    const rows = [...published(), removed("c", three, cancelledAt)];
    const left = course([one, two]);
    expect(shouldSendScheduleReport(left, tracking, rows, Date.parse(cancelledAt) + 19 * MINUTE)).toBe(false);
    expect(shouldSendScheduleReport(left, tracking, rows, Date.parse(cancelledAt) + 20 * MINUTE)).toBe(true);
  });

  it("goes again only if classes added afterwards end later", () => {
    const sent = { ...tracking, report_sent_at: new Date(end).toISOString() };
    const extra = plus(three, 48 * HOUR);
    const rows = [...published(), added("d", extra, plus(three, 3 * HOUR))];
    expect(shouldSendScheduleReport(course([one, two, three, extra]), sent, rows, end + 5 * HOUR)).toBe(false);
    expect(shouldSendScheduleReport(course([one, two, three, extra]), sent, rows, Date.parse(extra) + HOUR)).toBe(true);
  });

  it("waits for the last scheduled date when every class was cancelled", () => {
    const rows = [...published(), removed("a", one, publishedAt), removed("b", two, publishedAt), removed("c", three, publishedAt)];
    expect(shouldSendScheduleReport(course([]), tracking, rows, end - 1)).toBe(false);
    expect(shouldSendScheduleReport(course([]), tracking, rows, end)).toBe(true);
  });

  it("never goes for a course that was over before tracking began, or for deleted, imported and unlisted ones", () => {
    const rows = published();
    expect(shouldSendScheduleReport(full, { ...tracking, tracked_from: new Date(end).toISOString() }, rows, end + HOUR)).toBe(false);
    for (const extra of [{ deleted_at: three }, { is_completed: true }, { unlisted: true }]) {
      expect(shouldSendScheduleReport({ ...full, ...extra }, tracking, rows, end)).toBe(false);
    }
  });
});

describe("the email", () => {
  const input = {
    title: "Python <Beginner>", tutorNames: ["Sam Sample"], partialSince: null, recovered: null,
    siteUrl: "https://example.test", timeZone: "America/Toronto",
  };
  it("gives the counts, each class and what notice means", () => {
    const result = report(() => [
      moved("a", one, plus(one, 24 * HOUR), plus(one, -48 * HOUR)),
      removed("b", two, plus(two, -2 * HOUR)),
    ]);
    const { subject, html } = scheduleReportEmail({ ...input, report: result });
    expect(subject).toBe("Schedule report: Python <Beginner> (Sam Sample)");
    expect(html).toContain("Python &lt;Beginner&gt;");
    expect(html).toContain("1 class (0 with 24 hours' notice or more, 1 with less than 24 hours' notice)");
    expect(html).toContain("1 move of 1 class, made in 1 edit (1 with 24 hours' notice or more, 0 with less than 24 hours' notice)");
    expect(html).toContain("not from when the tutor asked for it");
    expect(html).not.toContain("not complete");
  });
  it("says so when the counts are partial, and keeps recovered ones apart", () => {
    const recovered = parseRecoveredChanges({
      from: one, to: two, moves: { total: 2, early: 2, late: 0, afterStart: 0 }, moveEdits: 2, movesWithUnknownNotice: 3,
      cancellations: { total: 1, early: 0, late: 1, afterStart: 0 }, addedCount: 0, lines: [{ at: one, text: "Class 1 <moved>" }],
    });
    const { html } = scheduleReportEmail({ ...input, report: report(() => []), partialSince: two, recovered });
    expect(html).toContain("These counts are not complete.");
    expect(html).toContain("at least 1 cancellation (0 with 24 hours' notice or more, 1 with less than 24 hours' notice)");
    expect(html).toContain("and 5 moves in 2 edits (2 with 24 hours' notice or more, 0 with less than 24 hours' notice, 3 with unknown notice).");
    expect(html).toContain("Class 1 &lt;moved&gt;");
    expect(html).toContain("<strong>Moved:</strong> none.");
  });
  it("ignores recovered data it cannot read", () => {
    expect(parseRecoveredChanges(null)).toBeNull();
    expect(parseRecoveredChanges({ from: one })).toBeNull();
  });
});
