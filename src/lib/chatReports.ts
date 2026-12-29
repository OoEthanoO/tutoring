/**
 * Reporting a course chat message (December 2026).
 *
 * Anyone who can read a course's chat may report a message someone else wrote,
 * from the website or the YanLearn app; the App Store requires a way to report
 * content in apps where people message each other. Management hears at once
 * (#management and the contact email) and removes the message from the chat,
 * where tutors and management can already delete any message.
 *
 * Rules only; the database work is in chatReportsServer.ts.
 */

import { escapeDiscordMarkdown } from "@/lib/courseNeeds";

export const reportReasonMaxLength = 500;

export type ReportReasonResult = { ok: true; reason: string } | { ok: false; error: string };

/** The reason someone gives, trimmed; required, at most 500 characters. */
export const validateReportReason = (value: unknown): ReportReasonResult => {
  const reason = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!reason) return { ok: false, error: "Say why you are reporting this message." };
  if (reason.length > reportReasonMaxLength) {
    return { ok: false, error: `Keep the reason under ${reportReasonMaxLength} characters.` };
  }
  return { ok: true, reason };
};

export type ReportableMessage = { kind: string; authorId: string | null; deleted: boolean };

/** Why a message cannot be reported, or null when it can. */
export const reportRefusal = (message: ReportableMessage, reporterId: string): string | null => {
  if (message.kind !== "message" || message.authorId === null) return "Automatic notices cannot be reported.";
  if (message.authorId === reporterId) return "You cannot report your own message.";
  if (message.deleted) return "That message has already been deleted.";
  return null;
};

/** What #management reads: enough to find the message, without repeating all of it. */
export const reportAlert = ({
  courseTitle,
  authorName,
  reason,
  body,
  isPrivate = false,
}: {
  courseTitle: string;
  authorName: string;
  reason: string;
  body: string;
  isPrivate?: boolean;
}): string => {
  const preview = body.length > 300 ? `${body.slice(0, 297)}…` : body;
  // Quoted line by line so a message's own formatting cannot break out of the quote.
  const quoted = preview
    .split("\n")
    .map((line) => `> ${line.replace(/@/g, "@​")}`)
    .join("\n");
  return (
    `**A chat message was reported** in **${escapeDiscordMarkdown(courseTitle)}**.\n` +
    `From ${escapeDiscordMarkdown(authorName)}. Reason: ${escapeDiscordMarkdown(reason)}\n${quoted}\n` +
    (isPrivate
      ? "It was a private message between a member and the course's tutor, so it does not show in the chat for you."
      : "Open the course's chat on the website to delete it if it breaks the rules.")
  );
};
