import { NextResponse, type NextRequest } from "next/server";
import { getAdminClient, getRequestUser } from "@/lib/authServer";
import { ChatError, markChatRead } from "@/lib/courseChatServer";
import { isAllowedRequestOrigin } from "@/lib/requestOrigin";
import { chatFailure, noStore } from "../../failure";

/** POST: the signed-in person has read this course's chat up to now. */

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ courseId: string }> };

export async function POST(request: NextRequest, context: Context) {
  try {
    if (!isAllowedRequestOrigin(request)) {
      throw new ChatError("Invalid request origin.", 403);
    }
    const payload = await request.json().catch(() => null) as { throughMessageId?: unknown } | null;
    const result = await markChatRead(getAdminClient(), await getRequestUser(request), (await context.params).courseId, payload?.throughMessageId);
    return NextResponse.json(result, { headers: noStore });
  } catch (error) {
    return chatFailure(error);
  }
}
