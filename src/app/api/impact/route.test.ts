import { describe, expect, it, vi } from "vitest";
import { GET as getAnalytics } from "../analytics/route";
import { dynamic, GET as getImpact } from "./route";
import { loadCoreRows, type CoreRows } from "@/lib/impactStats";

vi.mock("@/lib/authServer", () => ({ getAdminClient: vi.fn() }));
vi.mock("@/lib/teamRoster", () => ({ fetchTeamCount: vi.fn().mockResolvedValue(12) }));
vi.mock("@/lib/impactStats", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/impactStats")>(),
  loadCoreRows: vi.fn(),
}));

const emptyRows: CoreRows = {
  users: [],
  courses: [],
  classes: [],
  enrollments: [],
  attendance: [],
  withdrawals: [],
  donations: [],
};

describe("Home and Impact figure freshness", () => {
  it("matches Analytics' shared HTTP cache policy without static route regeneration", async () => {
    vi.mocked(loadCoreRows).mockResolvedValue(emptyRows);
    const [impact, analytics] = await Promise.all([getImpact(), getAnalytics()]);
    expect(impact.status).toBe(200);
    expect(analytics.status).toBe(200);
    expect(dynamic).toBe("force-dynamic");
    expect(impact.headers.get("Cache-Control")).toBe("public, s-maxage=300, stale-while-revalidate=600");
    expect(impact.headers.get("Cache-Control")).toBe(analytics.headers.get("Cache-Control"));
  });

  it("publishes changed totals on the next origin response", async () => {
    vi.mocked(loadCoreRows)
      .mockResolvedValueOnce({ ...emptyRows, donations: [{ date: "2026-12-01", amount: 100 }] })
      .mockResolvedValueOnce({ ...emptyRows, donations: [{ date: "2026-12-01", amount: 125 }] });

    const before = await (await getImpact()).json();
    const after = await (await getImpact()).json();
    expect(before.raised).toBe(100);
    expect(after.raised).toBe(125);
    expect(after.tutors).toBe(12);
  });
});
