import { NextResponse, type NextRequest } from "next/server";
import { getRequestUser } from "@/lib/authServer";
import { isAllowedRequestOrigin } from "@/lib/requestOrigin";
import { readDeviceId } from "@/lib/meetRules";
import { issuePracticeToken, MeetError } from "@/lib/meetServer";
import { meetFailure } from "@/lib/meetRoute";

/** A pass into the signed-in account's own practice room (/meet/test). */
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    if (!isAllowedRequestOrigin(request)) throw new MeetError("Invalid request origin.", 403);
    const body = (await request.json().catch(() => null)) as { device?: unknown; companion?: unknown } | null;
    return NextResponse.json(
      await issuePracticeToken(await getRequestUser(request), readDeviceId(body?.device), body?.companion === true)
    );
  } catch (error) {
    return meetFailure(error);
  }
}
