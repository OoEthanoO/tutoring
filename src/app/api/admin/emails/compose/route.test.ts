import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "./route";

const mocks = vi.hoisted(() => ({
  user: vi.fn(), admin: vi.fn(), send: vi.fn(), configured: vi.fn(),
}));
vi.mock("@/lib/authServer", () => ({ getRequestUser: mocks.user, getAdminClient: mocks.admin }));
vi.mock("@/lib/notificationsServer", () => ({ sendBccEmail: mocks.send }));
vi.mock("@/lib/mailer", () => ({ isEmailConfigured: mocks.configured }));

const url = "https://example.test/api/admin/emails/compose";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const draft = { accountIds: [id(1), id(2)], subject: "Update", message: "Hi" };
const post = (body: unknown = draft) => POST(new NextRequest(url, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
}));

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
let batches: number[];
// Deliberately cap pages below the request size, as PostgREST can.
function fakeDb() {
  return { from(table: string) {
    let rows = tables[table];
    if (!rows) throw new Error("Unexpected table");
    const query = {
      select: () => query,
      order: () => query,
      is(key: string, value: unknown) {
        rows = rows.filter(row => row[key] === value);
        return query;
      },
      in(key: string, ids: string[]) {
        batches.push(ids.length);
        rows = rows.filter(row => ids.includes(String(row[key])));
        return query;
      },
      range: async (from: number, to: number) =>
        ({ data: rows.slice(from, Math.min(to + 1, from + 2)), error: null }),
    };
    return query;
  } };
}

beforeEach(() => {
  vi.resetAllMocks();
  batches = [];
  tables = {
    app_users: [
      { id: id(1), email: " One@example.test ", full_name: "One" },
      { id: id(2), email: "two@example.test", full_name: "Two" },
      { id: id(3), email: "one@EXAMPLE.test", full_name: "Also One" },
      { id: id(4), email: "a@example.test,b@example.test" },
    ],
    courses: [
      { id: "math", title: "Math", deleted_at: null },
      { id: "science", title: "Science", deleted_at: null, is_completed: true },
      { id: "deleted", title: "Gone", deleted_at: "yesterday" },
    ],
    course_enrollments: [
      { course_id: "math", student_id: id(1), student_email: "stale@example.test" },
      { course_id: "science", student_id: id(2) },
      { course_id: "math", student_id: id(2) },
    ],
  };
  mocks.user.mockResolvedValue({ role: "CEO" });
  mocks.admin.mockImplementation(fakeDb);
  mocks.configured.mockReturnValue(true);
  mocks.send.mockResolvedValue({ sentCount: 2, failed: [] });
});

describe("management email", () => {
  it.each([[null, 401], [{ role: "student" }, 403], [{ role: "Executive" }, 403]] as const)(
    "protects both the directory and delivery for %j", async (user, status) => {
      mocks.user.mockResolvedValue(user);
      expect((await GET(new NextRequest(url))).status).toBe(status);
      expect((await post()).status).toBe(status);
      expect(mocks.admin).not.toHaveBeenCalled();
      expect(mocks.send).not.toHaveBeenCalled();
    }
  );

  it("loads every enrollment page for management and excludes deleted courses", async () => {
    mocks.user.mockResolvedValue({ role: "student", custom_roles: [{ role_level: "COO Shadow" }] });
    const result = await GET(new NextRequest(url));
    expect(result.status).toBe(200);
    const { accounts, courses } = await result.json();
    expect(accounts).toHaveLength(3);
    expect(accounts[0]).toEqual({ id: id(1), name: "One", email: "one@example.test" });
    expect(courses).toMatchObject([
      { title: "Math", studentIds: [id(1), id(2)] },
      { title: "Science", completed: true, studentIds: [id(2)] },
    ]);
  });

  it("gives only students a grade, however the grade was typed", async () => {
    tables.app_users = [
      { grade: "8" }, { grade: "G5" }, { grade: " Grade 6 " }, { grade: "" }, { grade: null }, { grade: "University" },
      { grade: "11", role: "executive" }, { grade: "12", role: "student", custom_role: "COO Shadow" },
      { grade: "10", role: "student", custom_roles: { role_level: "Executive" } },
    ].map((row, i) => ({ id: id(i), email: `u${i}@example.test`, ...row }));
    const { accounts } = await (await GET(new NextRequest(url))).json();
    expect(accounts.map((account: Row) => account.grade)).toEqual([8, 5, 6, ...Array(6).fill(undefined)]);
  });

  it("resolves IDs to unique current addresses, escapes text and reports only failed IDs", async () => {
    mocks.send.mockResolvedValue({ sentCount: 1, failed: [{ email: "two@example.test", reason: "refused" }] });
    const response = await post({
      ...draft, accountIds: [id(1), id(2), id(3), id(1)], emails: ["external@example.test"],
      message: "Class <b>today</b> & tomorrow\r\nRoom 1",
    });
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith(
      ["one@example.test", "two@example.test"], "Update",
      "<div>Class &lt;b&gt;today&lt;/b&gt; &amp; tomorrow<br>Room 1</div>"
    );
    expect(await response.json()).toEqual({ sentCount: 1, failedIds: [id(2)] });
  });

  it("splits large ID queries and does not lose recipients to a server row cap", async () => {
    const users = Array.from({ length: 155 }, (_, i) => ({ id: id(i), email: `u${i}@example.test` }));
    tables.app_users = users;
    const result = await post({ ...draft, accountIds: users.map(user => user.id) });
    expect(result.status).toBe(200);
    expect(Math.max(...batches)).toBeLessThanOrEqual(150);
    expect(mocks.send.mock.calls[0][0]).toEqual(users.map(user => user.email));
  });

  it.each([
    { subject: "Hello\nBcc: someone@example.test" }, { subject: " " }, { message: "" },
    { accountIds: [] }, { accountIds: ["outside@example.test"] }, { message: "a".repeat(20001) },
  ])("rejects invalid drafts before delivery", async change => {
    expect((await post({ ...draft, ...change })).status).toBe(400);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("sends nothing on a missing account, malformed mailbox or lookup failure", async () => {
    for (const bad of [id(4), id(99)]) {
      expect((await post({ ...draft, accountIds: [id(1), bad] })).status).toBe(409);
    }
    mocks.admin.mockImplementation(() => { throw new Error("offline"); });
    expect((await post()).status).toBe(503);
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
