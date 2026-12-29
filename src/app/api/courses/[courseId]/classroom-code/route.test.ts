import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ user: vi.fn(), access: vi.fn(), load: vi.fn(), save: vi.fn() }));
vi.mock("@/lib/authServer", () => ({ getRequestUser: mocks.user, getAdminClient: () => "db" }));
vi.mock("@/lib/courseAccess", async (original) => ({ ...(await original<object>()), getCourseAccess: mocks.access }));
vi.mock("@/lib/classroomCodeServer", () => ({ loadClassroomCode: mocks.load, saveClassroomCode: mocks.save }));
import { GET, POST } from "./route";

const context = { params: Promise.resolve({ courseId: "course" }) };
const request = (code?: unknown, origin = "https://example.test") =>
  new NextRequest("https://example.test/api/courses/course/classroom-code", {
    method: "POST", body: JSON.stringify({ code }), headers: { origin, "Content-Type": "application/json" },
  });
const as = (role: string) => mocks.access.mockResolvedValue({ course: { id: "course" }, role });

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.user.mockResolvedValue({ id: "someone" });
  as("tutor");
});

describe("Google Classroom code API", () => {
  it.each(["tutor", "management"])("lets %s set, read and remove it", async (role) => {
    as(role);
    expect(await (await POST(request(" abc123x "), context)).json()).toEqual({ code: "abc123x" });
    expect(mocks.save).toHaveBeenLastCalledWith("db", "course", "abc123x");
    expect(await (await POST(request(""), context)).json()).toEqual({ code: null });
    expect(mocks.save).toHaveBeenLastCalledWith("db", "course", null);
    mocks.load.mockResolvedValue("abc123x");
    expect(await (await GET(request(), context)).json()).toEqual({ code: "abc123x" });
  });
  it("refuses students, strangers and signed-out callers", async () => {
    as("student");
    expect((await GET(request(), context)).status).toBe(403);
    expect((await POST(request("abc123x"), context)).status).toBe(403);
    mocks.access.mockResolvedValue(null);
    expect((await POST(request("abc123x"), context)).status).toBe(404);
    mocks.user.mockResolvedValue(null);
    expect((await POST(request("abc123x"), context)).status).toBe(401);
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("refuses other sites and things that are not codes", async () => {
    expect((await POST(request("abc123x", "https://unrelated.test"), context)).status).toBe(403);
    expect((await POST(request("not a code!"), context)).status).toBe(400);
    expect((await POST(request(undefined), context)).status).toBe(400);
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("says so when the database refuses", async () => {
    mocks.save.mockRejectedValue(new Error("no table"));
    expect((await POST(request("abc123x"), context)).status).toBe(503);
  });
});
