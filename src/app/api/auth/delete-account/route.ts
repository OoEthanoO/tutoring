import { NextResponse, type NextRequest } from "next/server";
import bcrypt from "bcryptjs";
import { getAdminClient, getRequestAuthContext, IMPERSONATE_COOKIE } from "@/lib/authServer";
import { deletionNotice, deletionRefusal } from "@/lib/accountDeletion";
import { classEndMs } from "@/lib/classTiming";
import { managementChannelName, sendDiscordMessageByChannelName } from "@/lib/notificationsServer";
import { isAllowedRequestOrigin } from "@/lib/requestOrigin";
import { isFounder, resolveAccountRole } from "@/lib/roles";

/**
 * POST `{ password }`: the signed-in person deletes their own account, after
 * typing their password again. The rules are in src/lib/accountDeletion.ts.
 */

export const dynamic = "force-dynamic";

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function POST(request: NextRequest) {
  if (!isAllowedRequestOrigin(request)) return fail("Invalid request origin.", 403);
  const { user, isImpersonating } = await getRequestAuthContext(request);
  if (!user) return fail("Please sign in again.", 401);

  const body = (await request.json().catch(() => null)) as { password?: unknown } | null;
  const password = typeof body?.password === "string" ? body.password : "";
  if (!password) return fail("Type your password to delete your account.", 400);

  const db = getAdminClient();
  const { data: account, error } = await db
    .from("app_users")
    .select("id, full_name, email, password_hash, role, custom_role, custom_roles(role_level)")
    .eq("id", user.id)
    .maybeSingle();
  if (error || !account) return fail("Your account could not be found.", 404);
  if (!account.password_hash || !(await bcrypt.compare(password, account.password_hash))) {
    return fail("That password is not right.", 401);
  }

  // Courses this person teaches that still have a class to come.
  const { data: courses, error: courseError } = await db
    .from("courses")
    .select("id, title, course_classes(starts_at, duration_hours)")
    .is("deleted_at", null)
    .or(`created_by.eq.${account.id},co_tutor_id.eq.${account.id}`);
  if (courseError) return fail("Your account could not be checked. Try again.", 502);
  const now = Date.now();
  const teachingTitles = (courses ?? [])
    .filter((course) =>
      (course.course_classes ?? []).some(
        (lesson: { starts_at: string; duration_hours: number | string | null }) =>
          classEndMs(Date.parse(lesson.starts_at), lesson.duration_hours) > now
      )
    )
    .map((course) => String(course.title ?? "a course"));

  const role = resolveAccountRole(account);
  const refusal = deletionRefusal({ isManagement: isFounder(role), isImpersonating, teachingTitles });
  if (refusal) return fail(refusal, 409);

  // As when management deletes an account: the courses stay, without this tutor.
  await db.from("courses").update({ created_by: null, created_by_name: null, created_by_email: null }).eq("created_by", account.id);
  await db.from("courses").update({ co_tutor_id: null }).eq("co_tutor_id", account.id);
  const { error: deleteError } = await db.from("app_users").delete().eq("id", account.id);
  if (deleteError) {
    console.error("Self-service account deletion failed:", deleteError.message);
    return fail("Your account could not be deleted. Contact YanLearn and we will delete it.", 500);
  }

  const name = String(account.full_name ?? "").trim() || "Someone";
  await sendDiscordMessageByChannelName(managementChannelName(), deletionNotice(name, String(role ?? "student"))).catch(
    () => false
  );

  const response = NextResponse.json({ deleted: true });
  for (const name of ["session", IMPERSONATE_COOKIE]) {
    response.cookies.set({ name, value: "", httpOnly: true, sameSite: "lax", path: "/", maxAge: 0 });
  }
  return response;
}
