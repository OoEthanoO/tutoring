import { NextResponse, type NextRequest } from "next/server";
import { getAdminClient, getRequestAuthContext } from "@/lib/authServer";
import { isFounder, resolveUserRole } from "@/lib/roles";
import { loadManagementScheduleReports } from "@/lib/scheduleReportServer";

/**
 * How each published course's classes compare with its published schedule
 * (SCHEDULE_REPORTS.md). Management only.
 */
export async function GET(request: NextRequest) {
  const { user } = await getRequestAuthContext(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!isFounder(resolveUserRole(user.email, user.role ?? null))) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }
  try {
    const courses = await loadManagementScheduleReports(getAdminClient(), Date.now());
    return NextResponse.json({ courses });
  } catch {
    return NextResponse.json({ error: "Could not load the schedule reports." }, { status: 503 });
  }
}
