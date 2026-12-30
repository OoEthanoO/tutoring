import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { founderEmails } from "@/lib/roles";

/**
 * The server side of the schedule reports (SCHEDULE_REPORTS.md): only
 * management can read them, the email goes to management once, and one save
 * in Manage courses marks every class it changes with the same edit.
 */

const mocks = vi.hoisted(() => ({ context: vi.fn(), user: vi.fn(), client: vi.fn(), bcc: vi.fn(), notify: vi.fn() }));
vi.mock("@/lib/authServer", () => ({
  getRequestAuthContext: mocks.context, getRequestUser: mocks.user, getAdminClient: () => mocks.client(),
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => mocks.client() }));
vi.mock("@/lib/notificationsServer", () => ({ sendBccEmail: mocks.bcc }));
vi.mock("@/lib/courseChangeNotifications", async (original) => ({
  ...(await original<typeof import("@/lib/courseChangeNotifications")>()), notifyCourseTutorsOfChanges: mocks.notify,
}));
vi.stubEnv("SUPABASE_URL", "http://db.test");
vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "key");

const { GET } = await import("./admin/schedule-reports/route");
const { PATCH } = await import("./classes/[classId]/route");
const { runScheduleReports } = await import("@/lib/scheduleReportServer");

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
let updates: { table: string; values: Row }[];
const HOUR = 60 * 60 * 1000, DAY = 24 * HOUR;
const START = Date.parse("2027-01-12T22:00:00.000Z"), PUBLISHED = START - 10 * DAY;
const iso = (ms: number) => new Date(ms).toISOString();
const options = { timeZone: "America/Toronto", emailEnabled: true };

const change = (id: number, courseId: string, classId: string, extra: Row): Row => ({
  id, course_id: courseId, class_id: classId, edit_id: `edit-${id}`, kind: "added", old_starts_at: null, new_starts_at: null,
  old_duration_hours: null, new_duration_hours: 1, changed_at: iso(PUBLISHED), ...extra,
});
const course = (id: string, extra: Row = {}): Row => ({
  id, title: `Course ${id}`, deleted_at: null, is_completed: false, coming_soon: false, unlisted: false, created_by: "tutor",
  created_by_name: "Sam Sample", created_by_email: "sam@example.test", co_tutor_name: null,
  course_classes: [{ starts_at: iso(START), duration_hours: 1 }], ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.bcc.mockImplementation(async (emails: string[]) => ({ sentCount: emails.length, failed: [] }));
  updates = [];
  tables = {
    courses: [course("one")],
    course_classes: [],
    course_schedule_changes: [change(1, "one", "a", { new_starts_at: iso(START) }), change(2, "one", "b", { new_starts_at: iso(START + 7 * DAY) })],
    course_schedule_tracking: [],
  };
  mocks.client.mockReturnValue({ from(table: string) {
    const filters: Array<(row: Row) => boolean> = [];
    let action = "select", values: Row = {}, span: [number, number] | null = null;
    const result = () => {
      let rows = tables[table].filter((row) => filters.every((filter) => filter(row)));
      if (action === "update") { updates.push({ table, values }); rows.forEach((row) => Object.assign(row, values)); }
      if (action === "upsert" && !tables[table].some((row) => row.course_id === values.course_id)) {
        tables[table].push({ tracked_from: iso(PUBLISHED), partial: false, recovered: null, report_sent_at: null, ...values });
      }
      if (span) rows = rows.slice(span[0], span[1] + 1);
      return { data: rows.map((row) => ({ ...row })), error: null };
    };
    const query = {
      select: () => query, order: () => query,
      range: (from: number, to: number) => { span = [from, to]; return query; },
      eq: (key: string, value: unknown) => { filters.push((row) => row[key] === value); return query; },
      is: (key: string, value: unknown) => { filters.push((row) => (row[key] ?? null) === value); return query; },
      in: (key: string, list: unknown[]) => { filters.push((row) => list.includes(row[key])); return query; },
      update: (payload: Row) => { action = "update"; values = payload; return query; },
      upsert: (payload: Row) => { action = "upsert"; values = payload; return query; },
      single: async () => { const r = result(); return { ...r, data: r.data[0] ?? null }; },
      then: (resolve: (value: ReturnType<typeof result>) => unknown) => Promise.resolve(result()).then(resolve),
    };
    return query;
  } });
});

describe("the cron pass", () => {
  const run = (nowMs: number, extra = {}) =>
    runScheduleReports(mocks.client() as never, nowMs, { ...options, ...extra });

  it("fixes the published schedule once, then emails management once when the course ends", async () => {
    expect((await run(PUBLISHED + 5 * 60 * 1000)).publishedCourseIds).toEqual([]);
    expect((await run(PUBLISHED + HOUR)).publishedCourseIds).toEqual(["one"]);
    expect(tables.course_schedule_tracking).toMatchObject([{ course_id: "one", published_change_id: 2 }]);
    expect((await run(PUBLISHED + 2 * HOUR)).publishedCourseIds).toEqual([]);

    // The second class is cancelled three hours before it starts.
    const cancelledAt = START + 7 * DAY - 3 * HOUR;
    tables.course_schedule_changes.push(change(3, "one", "b", {
      kind: "removed", old_starts_at: iso(START + 7 * DAY), old_duration_hours: 1, new_duration_hours: null, changed_at: iso(cancelledAt),
    }));
    expect((await run(cancelledAt + 60 * 1000)).reportedCourseIds).toEqual([]);
    const result = await run(cancelledAt + HOUR);
    expect(result).toMatchObject({ reportedCourseIds: ["one"], errors: [] });
    await run(cancelledAt + 2 * HOUR);

    expect(mocks.bcc).toHaveBeenCalledTimes(1);
    const [to, subject, html] = mocks.bcc.mock.calls[0];
    expect(to).toEqual(founderEmails);
    expect(subject).toBe("Schedule report: Course one (Sam Sample)");
    expect(html).toContain("0 with 24 hours' notice or more, 1 with less than 24 hours' notice");
  });

  it("sends nothing for unlisted or deleted courses, or while email is off", async () => {
    tables.course_schedule_tracking = [{
      course_id: "one", published_change_id: 2, tracked_from: iso(PUBLISHED), partial: false, recovered: null, report_sent_at: null,
    }];
    const ended = START + HOUR;
    await run(ended, { emailEnabled: false });
    tables.courses = [course("one", { unlisted: true })];
    await run(ended);
    tables.courses = [course("one", { deleted_at: iso(START) })];
    await run(ended);
    expect(mocks.bcc).not.toHaveBeenCalled();
    tables.courses = [course("one")];
    await run(ended);
    expect(mocks.bcc).toHaveBeenCalledTimes(1);
  });

  it("reports a failed send without sending again", async () => {
    tables.course_schedule_tracking = [{
      course_id: "one", published_change_id: 2, tracked_from: iso(PUBLISHED), partial: false, recovered: null, report_sent_at: null,
    }];
    mocks.bcc.mockResolvedValue({ sentCount: 0, failed: [{ email: "boss@example.test", reason: "quota" }] });
    expect((await run(START + HOUR)).errors).toEqual(["Schedule report to boss@example.test failed: quota"]);
    await run(START + 2 * HOUR);
    expect(mocks.bcc).toHaveBeenCalledTimes(1);
  });
});

describe("the management page", () => {
  const request = () => new NextRequest("https://example.test/api/admin/schedule-reports");
  const signIn = (role: string | null) =>
    mocks.context.mockResolvedValue({ user: role ? { id: "u", email: "u@example.test", role } : null });

  it("is refused to visitors, students and tutors", async () => {
    for (const [role, status] of [[null, 401], ["student", 403], ["executive", 403]] as const) {
      signIn(role);
      expect((await GET(request())).status).toBe(status);
    }
  });

  it("shows management each tracked course's comparison", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: START });
    try {
      signIn("CEO");
      tables.courses.push(course("untracked"));
      tables.course_schedule_tracking = [{
        course_id: "one", published_change_id: 2, tracked_from: iso(PUBLISHED), partial: true, recovered: null, report_sent_at: null,
      }];
      const response = await GET(request());
      expect(response.status).toBe(200);
      const { courses } = await response.json();
      expect(courses).toHaveLength(1);
      expect(courses[0]).toMatchObject({
        courseId: "one", tutorNames: ["Sam Sample"], ended: false, partialSince: iso(PUBLISHED), report: { publishedCount: 2 },
      });
    } finally { vi.useRealTimers(); }
  });
});

describe("saving a class", () => {
  it("marks the class and every class shifted with it as one edit", async () => {
    mocks.user.mockResolvedValue({ id: "boss", email: "boss@example.test", role: "CEO", full_name: "Boss" });
    tables.course_classes = ["a", "b"].map((id, index) => ({
      id, course_id: "one", title: `Class ${index + 1}`, starts_at: iso(START + index * 7 * DAY), duration_hours: 1,
    }));
    const response = await PATCH(new NextRequest("https://example.test/api/classes/a", {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ startsAt: iso(START + HOUR), bulkClassUpdates: [{ classId: "b", startsAt: iso(START + 7 * DAY + HOUR) }] }),
    }), { params: { classId: "a" } });
    expect(response.status).toBe(200);
    const edits = updates.filter((item) => item.table === "course_classes" && "schedule_edit_id" in item.values);
    expect(edits).toHaveLength(2);
    expect(edits[0].values.schedule_edit_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(edits[1].values.schedule_edit_id).toBe(edits[0].values.schedule_edit_id);
    expect(await response.json()).not.toHaveProperty("schedule_edit_id");
  });
});
