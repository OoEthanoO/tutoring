import { NextResponse, type NextRequest } from "next/server";
import { getRequestUser } from "@/lib/authServer";
import { isAllowedRequestOrigin } from "@/lib/requestOrigin";
import { getMeetAccess, MeetError, readBreakoutAction, readMeetState, runBreakoutAction } from "@/lib/meetServer";
import { meetFailure, type MeetContext } from "@/lib/meetRoute";

/** Breakout rooms of a website class: open, split the class, move one student, close. Staff only. */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: NextRequest, context: MeetContext) {
  try {
    if (!isAllowedRequestOrigin(request)) throw new MeetError("Invalid request origin.", 403);
    const access = await getMeetAccess(await getRequestUser(request), (await context.params).classId);
    const body = await request.json().catch(() => null);
    await runBreakoutAction(access, readBreakoutAction(body));
    return NextResponse.json(await readMeetState(access, (body as { room?: unknown } | null)?.room));
  } catch (error) {
    return meetFailure(error);
  }
}
