import { NextResponse, type NextRequest } from "next/server";
import { getAdminClient, getRequestUser } from "@/lib/authServer";
import { listChatChannels } from "@/lib/courseChatServer";
import { chatFailure, noStore } from "./failure";

/** The course chat channels the signed-in person can open, each with its last message and unread count. */

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const channels = await listChatChannels(getAdminClient(), await getRequestUser(request));
    return NextResponse.json({ channels }, { headers: noStore });
  } catch (error) {
    return chatFailure(error);
  }
}
