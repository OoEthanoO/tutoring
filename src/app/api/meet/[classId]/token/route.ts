import { NextResponse, type NextRequest } from "next/server";
import { getRequestUser } from "@/lib/authServer";
import { isAllowedRequestOrigin } from "@/lib/requestOrigin";
import { readDeviceId } from "@/lib/meetRules";
import { getMeetAccess, issueJoinToken, MeetError } from "@/lib/meetServer";
import { meetFailure, type MeetContext } from "@/lib/meetRoute";

/** A pass into the class room this person belongs in right now. */
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, context: MeetContext) {
  try {
    if (!isAllowedRequestOrigin(request)) throw new MeetError("Invalid request origin.", 403);
    const access = await getMeetAccess(await getRequestUser(request), (await context.params).classId);
    const body = (await request.json().catch(() => null)) as { device?: unknown; room?: unknown; discreet?: unknown } | null;
    return NextResponse.json(
      await issueJoinToken(access, {
        deviceId: readDeviceId(body?.device),
        requestedRoom: body?.room,
        discreet: body?.discreet === true,
      })
    );
  } catch (error) {
    return meetFailure(error);
  }
}
