import { NextResponse, type NextRequest } from "next/server";
import { getAdminClient, getRequestUser } from "@/lib/authServer";
import { ChatError, deleteChatMessage, editChatMessage } from "@/lib/courseChatServer";
import { isAllowedRequestOrigin } from "@/lib/requestOrigin";
import { chatFailure, noStore } from "../../../failure";

/** One chat message: PATCH `{ body }` edits it (its author only), DELETE removes it (its author, or the course's tutors and management). */

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ courseId: string; messageId: string }> };

export async function PATCH(request: NextRequest, context: Context) {
  try {
    if (!isAllowedRequestOrigin(request)) {
      throw new ChatError("Invalid request origin.", 403);
    }
    const { courseId, messageId } = await context.params;
    const message = await editChatMessage(
      getAdminClient(),
      await getRequestUser(request),
      courseId,
      messageId,
      await request.json().catch(() => null)
    );
    return NextResponse.json({ message }, { headers: noStore });
  } catch (error) {
    return chatFailure(error);
  }
}

export async function DELETE(request: NextRequest, context: Context) {
  try {
    if (!isAllowedRequestOrigin(request)) {
      throw new ChatError("Invalid request origin.", 403);
    }
    const { courseId, messageId } = await context.params;
    const message = await deleteChatMessage(getAdminClient(), await getRequestUser(request), courseId, messageId);
    return NextResponse.json({ message }, { headers: noStore });
  } catch (error) {
    return chatFailure(error);
  }
}
