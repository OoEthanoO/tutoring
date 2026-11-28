import { NextResponse, type NextRequest } from "next/server";
import { getAdminClient, getRequestAuthContext } from "@/lib/authServer";
import { discordClosedToAccount } from "@/lib/discordRetirement";
import { resolveAccountRole } from "@/lib/roles";

export async function GET(request: NextRequest) {
  const auth = await getRequestAuthContext(request);
  if (!auth.user) {
    return NextResponse.json(
      {
        user: null,
        actor: null,
        isImpersonating: false,
        impersonatedUserId: null,
        discordRetired: false,
      },
      { status: 200 }
    );
  }

  // Once no upcoming class uses Discord, students are no longer offered
  // "Connect Discord" (executives are). A failed read leaves it offered.
  let discordRetired = false;
  try {
    discordRetired = await discordClosedToAccount(getAdminClient(), resolveAccountRole(auth.user));
  } catch {
    discordRetired = false;
  }

  return NextResponse.json({
    user: auth.user,
    discordRetired,
    actor: auth.actor,
    isImpersonating: auth.isImpersonating,
    impersonatedUserId: auth.impersonatedUserId,
  });
}
