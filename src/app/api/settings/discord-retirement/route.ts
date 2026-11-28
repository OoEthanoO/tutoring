import { NextResponse, type NextRequest } from "next/server";
import { getAdminClient, getRequestUser } from "@/lib/authServer";
import { isAllowedRequestOrigin } from "@/lib/requestOrigin";
import { isFounder, resolveAccountRole } from "@/lib/roles";

/**
 * The switch that allows Discord to be retired for students. Off by default:
 * with it off, students are never removed from the server and Connect Discord
 * stays, however many courses meet on the website. Management only.
 */
export const dynamic = "force-dynamic";

const management = async (request: NextRequest) => {
  const user = await getRequestUser(request);
  if (!user) return { error: NextResponse.json({ error: "Unauthorized." }, { status: 401 }) };
  if (!isFounder(resolveAccountRole(user))) {
    return { error: NextResponse.json({ error: "Only YanLearn management can change this." }, { status: 403 }) };
  }
  return { user };
};

export async function GET(request: NextRequest) {
  const access = await management(request);
  if (access.error) return access.error;
  const { data, error } = await getAdminClient()
    .from("site_settings")
    .select("discord_retirement_allowed, discord_retired_at")
    .eq("id", true)
    .maybeSingle();
  if (error) return NextResponse.json({ error: "Could not load the setting." }, { status: 503 });
  return NextResponse.json({
    allowed: data?.discord_retirement_allowed === true,
    retiredAt: data?.discord_retired_at ?? null,
  });
}

export async function PUT(request: NextRequest) {
  if (!isAllowedRequestOrigin(request)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  const access = await management(request);
  if (access.error) return access.error;
  const body = (await request.json().catch(() => null)) as { allowed?: unknown } | null;
  if (typeof body?.allowed !== "boolean") {
    return NextResponse.json({ error: "Choose whether retirement is allowed." }, { status: 400 });
  }
  const { error } = await getAdminClient()
    .from("site_settings")
    // Turning it off also clears the date, so students can connect Discord again at once.
    .update({ discord_retirement_allowed: body.allowed, ...(body.allowed ? {} : { discord_retired_at: null }) })
    .eq("id", true);
  if (error) return NextResponse.json({ error: "Could not save the setting." }, { status: 503 });
  return NextResponse.json({ allowed: body.allowed });
}
