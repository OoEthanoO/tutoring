import { NextResponse, type NextRequest } from "next/server";
import { getAdminClient, getRequestAuthContext } from "@/lib/authServer";
import { readDeviceToken, readPushEnvironment } from "@/lib/chatPush";
import { isAllowedRequestOrigin } from "@/lib/requestOrigin";

/**
 * The YanLearn app's address for chat push notifications (src/lib/chatPush.ts).
 * POST `{ token, environment }` after signing in; DELETE `{ token }` on signing out.
 */

export const dynamic = "force-dynamic";

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function POST(request: NextRequest) {
  if (!isAllowedRequestOrigin(request)) return fail("Invalid request origin.", 403);
  const { user, isImpersonating } = await getRequestAuthContext(request);
  if (!user) return fail("Please sign in again.", 401);
  // Management looking through someone's account must not take over their notifications.
  if (isImpersonating) return NextResponse.json({ registered: false });
  const body = (await request.json().catch(() => null)) as { token?: unknown; environment?: unknown } | null;
  const token = readDeviceToken(body?.token);
  if (!token) return fail("That device token is not valid.", 400);
  // A token belongs to one install; whoever signed in there last receives its notifications.
  const { error } = await getAdminClient()
    .from("push_devices")
    .upsert(
      { token, user_id: user.id, environment: readPushEnvironment(body?.environment), updated_at: new Date().toISOString() },
      { onConflict: "token" }
    );
  if (error) return fail("Notifications could not be turned on. Try again.", 502);
  return NextResponse.json({ registered: true });
}

export async function DELETE(request: NextRequest) {
  if (!isAllowedRequestOrigin(request)) return fail("Invalid request origin.", 403);
  const { user } = await getRequestAuthContext(request);
  if (!user) return NextResponse.json({ removed: false });
  const body = (await request.json().catch(() => null)) as { token?: unknown } | null;
  const token = readDeviceToken(body?.token);
  if (!token) return fail("That device token is not valid.", 400);
  await getAdminClient().from("push_devices").delete().eq("token", token).eq("user_id", user.id);
  return NextResponse.json({ removed: true });
}
