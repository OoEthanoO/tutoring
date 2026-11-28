import { NextResponse, type NextRequest } from "next/server";
import { getAdminClient, getRequestUser } from "@/lib/authServer";
import { parseChatCursor } from "@/lib/courseChat";
import { ChatError, listChatMessages, postChatMessage } from "@/lib/courseChatServer";
import { isAllowedRequestOrigin } from "@/lib/requestOrigin";
import { chatFailure, noStore } from "../../failure";

/**
 * One course's chat. GET: the newest page, `?before=` for the page older than
 * a message's time, `?after=` (an earlier response's cursor) for what was
 * written, edited or deleted since. POST `{ body, replyToId? }` writes a message.
 */

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ courseId: string }> };

export async function GET(request: NextRequest, context: Context) {
  try {
    const params = request.nextUrl.searchParams;
    const data = await listChatMessages(getAdminClient(), await getRequestUser(request), (await context.params).courseId, {
      before: parseChatCursor(params.get("before")),
      after: parseChatCursor(params.get("after")),
    });
    return NextResponse.json(data, { headers: noStore });
  } catch (error) {
    return chatFailure(error);
  }
}

export async function POST(request: NextRequest, context: Context) {
  try {
    if (!isAllowedRequestOrigin(request)) {
      throw new ChatError("Invalid request origin.", 403);
    }
    const message = await postChatMessage(
      getAdminClient(),
      await getRequestUser(request),
      (await context.params).courseId,
      await request.json().catch(() => null)
    );
    return NextResponse.json({ message }, { status: 201, headers: noStore });
  } catch (error) {
    return chatFailure(error);
  }
}
