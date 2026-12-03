import { NextResponse } from "next/server";
import { getAdminClient } from "@/lib/authServer";
import { computeCoreTotals, loadCoreRows } from "@/lib/impactStats";
import { fetchTeamCount } from "@/lib/teamRoster";
import { PUBLIC_STATS_CACHE_CONTROL } from "@/lib/publicStatsCache";

// Match Analytics: compute on origin requests; let shared HTTP caches handle
// reuse. Next route regeneration would serve a stale snapshot before updating.
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const adminClient = getAdminClient();
    // Tutors come from the public team roster so the number matches the
    // home page's team count; everything else is shared with the founder
    // analytics dashboard so the numbers never drift.
    const [rows, teamCount] = await Promise.all([
      loadCoreRows(adminClient),
      fetchTeamCount(adminClient),
    ]);
    const { totals } = computeCoreTotals(rows);

    return NextResponse.json({
      generatedAt: new Date().toISOString(),
      hoursTaught: totals.hours.taught,
      classesTaught: totals.hours.classesTaught,
      courses: { total: totals.courses.total, completed: totals.courses.completed },
      enrollments: totals.enrollments.total,
      students: totals.verifiedUsers.students,
      tutors: teamCount,
      raised: totals.raised,
    }, { headers: { "Cache-Control": PUBLIC_STATS_CACHE_CONTROL } });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load impact stats." },
      { status: 500 }
    );
  }
}
