import { NextResponse, type NextRequest } from "next/server";
import { getAdminClient, getRequestUser } from "@/lib/authServer";
import { reportChatMessage } from "@/lib/chatReportsServer";
import { ChatError } from "@/lib/courseChatServer";
import { isAllowedRequestOrigin } from "@/lib/requestOrigin";
import { chatFailure, noStore } from "../../../../failure";

/** POST `{ reason }`: report someone else's message to management (src/lib/chatReports.ts). */

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ courseId: string; messageId: string }> };

export async function POST(request: NextRequest, context: Context) {
  try {
    if (!isAllowedRequestOrigin(request)) {
      throw new ChatError("Invalid request origin.", 403);
    }
    const { courseId, messageId } = await context.params;
    const result = await reportChatMessage(
      getAdminClient(),
      await getRequestUser(request),
      courseId,
      messageId,
      await request.json().catch(() => null)
    );
    return NextResponse.json(result, { status: 201, headers: noStore });
  } catch (error) {
    return chatFailure(error);
  }
}
