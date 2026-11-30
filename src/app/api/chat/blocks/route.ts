import { NextResponse, type NextRequest } from "next/server";
import { getAdminClient, getRequestAuthContext } from "@/lib/authServer";
import { isUuid } from "@/lib/courseAccess";
import { isAllowedRequestOrigin } from "@/lib/requestOrigin";

/**
 * People the signed-in person has blocked in course chats (src/lib/chatPush.ts).
 * GET lists them; POST `{ userId }` blocks; DELETE `{ userId }` unblocks. The app
 * hides their messages, and they cause no push notifications.
 */

export const dynamic = "force-dynamic";

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

const signedIn = async (request: NextRequest) => {
  const { user, isImpersonating } = await getRequestAuthContext(request);
  return { user, isImpersonating };
};

export async function GET(request: NextRequest) {
  const { user } = await signedIn(request);
  if (!user) return fail("Please sign in again.", 401);
  const db = getAdminClient();
  const { data, error } = await db.from("chat_blocks").select("blocked_id").eq("blocker_id", user.id);
  if (error) return fail("Blocked people could not be loaded.", 502);
  const ids = (data ?? []).map((row) => row.blocked_id as string);
  const names = new Map<string, string>();
  if (ids.length) {
    const { data: users } = await db.from("app_users").select("id, full_name").in("id", ids);
    for (const row of users ?? []) names.set(row.id, String(row.full_name ?? "").trim() || "A member");
  }
  return NextResponse.json({ blocked: ids.map((id) => ({ id, name: names.get(id) ?? "Former member" })) });
}

const change = async (request: NextRequest, block: boolean) => {
  if (!isAllowedRequestOrigin(request)) return fail("Invalid request origin.", 403);
  const { user, isImpersonating } = await signedIn(request);
  if (!user) return fail("Please sign in again.", 401);
  if (isImpersonating) return fail("You can't change blocks while signed in as someone else.", 403);
  const body = (await request.json().catch(() => null)) as { userId?: unknown } | null;
  const userId = body?.userId;
  if (!isUuid(userId) || userId === user.id) return fail("That person cannot be blocked.", 400);
  const db = getAdminClient();
  const { error } = block
    ? await db.from("chat_blocks").upsert({ blocker_id: user.id, blocked_id: userId }, { onConflict: "blocker_id,blocked_id" })
    : await db.from("chat_blocks").delete().eq("blocker_id", user.id).eq("blocked_id", userId);
  if (error) return fail("That could not be saved. Try again.", 502);
  return NextResponse.json({ blocked: block });
};

export const POST = (request: NextRequest) => change(request, true);
export const DELETE = (request: NextRequest) => change(request, false);
