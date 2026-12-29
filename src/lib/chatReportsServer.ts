import type { SupabaseClient } from "@supabase/supabase-js";
import type { SessionUser } from "@/lib/authServer";
import { reportAlert, reportRefusal, validateReportReason } from "@/lib/chatReports";
import { canReadKind } from "@/lib/courseChat";
import { ChatError, requireChatAccess } from "@/lib/courseChatServer";
import { managementChannelName, sendDiscordMessageByChannelName, sendEmail } from "@/lib/notificationsServer";

const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

/** The organization's contact inbox, as the Help page and footer show it. */
const contactEmail = async (db: SupabaseClient): Promise<string> => {
  const { data } = await db.from("site_settings").select("contact_email").eq("id", true).maybeSingle();
  const address = String(data?.contact_email ?? "").trim();
  return address && address.toLowerCase() !== "ethanxucoder@gmail.com" ? address : "yanlearnorg@gmail.com";
};

/**
 * Records a report and tells management. Reporting the same message again
 * updates the reason and does not alert management a second time.
 */
export const reportChatMessage = async (
  db: SupabaseClient,
  sessionUser: SessionUser | null,
  courseId: string,
  messageId: string,
  body: unknown
): Promise<{ reported: true }> => {
  const { user, access } = await requireChatAccess(db, sessionUser, courseId);
  if (!isUuid(messageId)) throw new ChatError("Message not found.", 404);
  const reason = validateReportReason((body as { reason?: unknown } | null)?.reason);
  if (!reason.ok) throw new ChatError(reason.error, 400);

  const { data: message, error } = await db
    .from("course_chat_messages")
    .select("id, author_id, kind, body, deleted_at")
    .eq("course_id", courseId)
    .eq("id", messageId)
    .maybeSingle();
  if (error) throw new ChatError("The chat could not be reached. Try again.", 502);
  if (!message || !canReadKind(message.kind, { id: user.id, role: access.role })) throw new ChatError("Message not found.", 404);

  const refusal = reportRefusal(
    { kind: message.kind === "system" ? "system" : "message", authorId: message.author_id, deleted: Boolean(message.deleted_at) },
    user.id
  );
  if (refusal) throw new ChatError(refusal, 400);

  const { data: existing } = await db
    .from("course_chat_reports")
    .select("id")
    .eq("message_id", messageId)
    .eq("reporter_id", user.id)
    .maybeSingle();

  const { error: saveError } = await db.from("course_chat_reports").upsert(
    {
      course_id: courseId,
      message_id: messageId,
      reporter_id: user.id,
      author_id: message.author_id,
      reason: reason.reason,
      message_body: String(message.body).slice(0, 2000),
    },
    { onConflict: "message_id,reporter_id" }
  );
  if (saveError) {
    console.error("Chat report failed:", saveError.message);
    throw new ChatError("The report could not be sent. Try again.", 502);
  }
  if (existing) return { reported: true };

  const { data: author } = await db.from("app_users").select("full_name").eq("id", message.author_id).maybeSingle();
  // Management cannot open a private message, so the alerts must not send them looking for it.
  const isPrivate = message.kind !== "message";
  const authorName = String(author?.full_name ?? "").trim() || "A member";
  const courseTitle = String(access.course.title ?? "a course").trim();
  // Who reported stays out of both alerts: management can look it up in the table if needed.
  await Promise.allSettled([
    sendDiscordMessageByChannelName(
      managementChannelName(),
      reportAlert({ courseTitle, authorName, reason: reason.reason, body: String(message.body), isPrivate })
    ),
    contactEmail(db).then((to) =>
      sendEmail(
        to,
        `Reported chat message in ${courseTitle}`,
        `<p>A message in <strong>${escapeHtml(courseTitle)}</strong>'s chat was reported.</p>
<p>From: ${escapeHtml(authorName)}<br>Reason: ${escapeHtml(reason.reason)}</p>
<blockquote style="border-left:3px solid #ccc;margin:0;padding-left:10px">${escapeHtml(String(message.body)).replace(/\n/g, "<br>")}</blockquote>
<p>${isPrivate ? "It was a private message between a member and the course's tutor, so it does not show in the chat for you." : "Open the course's chat on the website to delete it if it breaks the rules."}</p>`
      )
    ),
  ]);
  return { reported: true };
};
