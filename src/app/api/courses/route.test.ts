import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  process.env.SUPABASE_URL = "http://database.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
  return { user: vi.fn(), rows: {} as Record<string, unknown[]> };
});

vi.mock("@/lib/authServer", () => ({ getRequestUser: mocks.user }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (table: string) => {
      const query: Record<string, unknown> = {
        then: (resolve: (value: unknown) => unknown) => resolve({ data: mocks.rows[table] ?? [], error: null }),
      };
      for (const step of ["select", "eq", "in", "is", "not", "order"]) query[step] = () => query;
      return query;
    },
  }),
}));

import { GET } from "./route";

const get = (query = "") => GET(new NextRequest(`https://learn.test/api/courses${query}`));

beforeEach(() => {
  mocks.user.mockResolvedValue(null);
  mocks.rows = {
    courses: [{
      id: "one", title: "Science", created_by: "t1", created_by_name: "Tutor One", created_by_email: "one@example.com",
      co_tutor_name: "Tutor Two", co_tutor_email: "two@example.com", course_classes: [], course_enrollments: [{ count: 3 }],
    }],
  };
});

describe("GET /api/courses privacy", () => {
  it.each([
    ["a signed-out visitor", null],
    ["a student", { id: "s", email: "student@example.com", role: "student" }],
    ["an executive", { id: "e", email: "exec@example.com", role: "Executive" }],
  ])("sends %s names but no email addresses", async (_who, user) => {
    mocks.user.mockResolvedValue(user);
    const response = await get();
    const text = await response.text();
    expect(response.status).toBe(200);
    expect(text).toContain("Tutor One");
    expect(text).not.toContain("@example.com");
  });

  it("sends management the email addresses and the deleted courses", async () => {
    mocks.user.mockResolvedValue({ id: "f", email: "chief@example.com", role: "COO" });
    expect(await (await get()).text()).toContain("one@example.com");
    expect((await get("?trash=true")).status).toBe(200);
  });

  it("refuses the deleted courses to everyone else", async () => {
    expect((await get("?trash=true")).status).toBe(401);
    mocks.user.mockResolvedValue({ id: "e", email: "exec@example.com", role: "Executive" });
    expect((await get("?trash=true")).status).toBe(403);
  });
});
