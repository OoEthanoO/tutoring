import type { SupabaseClient } from "@supabase/supabase-js";
import { isApnsConfigured, sendApns, type ApnsEnvironment } from "@/lib/apns";
import { chatPushPayload, chatPushRecipients, isDeadTokenResponse } from "@/lib/chatPush";
import { chunks, idChunkSize } from "@/lib/supabasePaging";
import { hiddenFromStaffInApp } from "@/lib/unlistedCourses";

/**
 * Sends a course chat message to its members' phones (src/lib/chatPush.ts).
 * Fire and forget: a failure here never affects the message itself.
 */
export const notifyChatMessage = async (
  db: SupabaseClient,
  message: { courseId: string; messageId: string | null; authorId: string | null; body: string; privateWith?: string | null }
): Promise<void> => {
  if (!isApnsConfigured()) return;
  try {
    const { data: course } = await db
      .from("courses")
      .select("id, title, created_by, co_tutor_id, deleted_at, unlisted")
      .eq("id", message.courseId)
      .maybeSingle();
    if (!course || course.deleted_at) return;

    // A private message reaches the tutors and the one member it is with, never the class.
    const { data: enrollments } = message.privateWith
      ? { data: [{ student_id: message.privateWith }] }
      : await db.from("course_enrollments").select("student_id").eq("course_id", message.courseId);
    // An unlisted course notifies only its students (src/lib/unlistedCourses.ts); push exists only in the app.
    const staffIds = hiddenFromStaffInApp(course) ? [] : [course.created_by, course.co_tutor_id];
    const memberIds = [...staffIds, ...(enrollments ?? []).map((row) => row.student_id)];

    const blockedAuthorBy = new Set<string>();
    let authorName: string | null = null;
    if (message.authorId) {
      const [{ data: blocks }, { data: author }] = await Promise.all([
        db.from("chat_blocks").select("blocker_id").eq("blocked_id", message.authorId),
        db.from("app_users").select("full_name").eq("id", message.authorId).maybeSingle(),
      ]);
      for (const row of blocks ?? []) blockedAuthorBy.add(row.blocker_id);
      authorName = (String(author?.full_name ?? "").trim() || "Someone") + (message.privateWith ? " (private)" : "");
    }

    const recipients = chatPushRecipients({ memberIds, authorId: message.authorId, blockedAuthorBy });
    if (recipients.length === 0) return;

    const devices: { token: string; environment: ApnsEnvironment }[] = [];
    for (const batch of chunks(recipients, idChunkSize)) {
      const { data } = await db.from("push_devices").select("token, environment").in("user_id", batch);
      devices.push(...((data ?? []) as typeof devices));
    }
    if (devices.length === 0) return;

    const payload = chatPushPayload({
      courseId: course.id,
      courseTitle: String(course.title ?? ""),
      messageId: message.messageId,
      authorName,
      body: message.body,
    });
    const dead: string[] = [];
    for (const environment of ["production", "sandbox"] as const) {
      const tokens = devices.filter((device) => device.environment === environment).map((device) => device.token);
      for (const result of await sendApns(environment, tokens, payload)) {
        if (isDeadTokenResponse(result.status, result.reason)) dead.push(result.token);
        else if (result.status !== 200) console.warn(`APNs ${result.status} ${result.reason ?? ""}`.trim());
      }
    }
    if (dead.length) await db.from("push_devices").delete().in("token", dead);
  } catch (error) {
    console.error("Chat push failed:", error instanceof Error ? error.message : error);
  }
};
