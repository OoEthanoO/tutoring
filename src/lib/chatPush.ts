/**
 * Push notifications for course chat messages (December 2026).
 *
 * Every message in a course's chat, YanBot's included, notifies the course's
 * tutor, co-tutor and enrolled students on each device where they signed in
 * to the YanLearn app and allowed notifications, except the person who wrote
 * it and anyone who blocked them. Management is not notified for every course
 * it can read. The app hides the banner while that chat is open.
 *
 * Rules and the notification's content only; sending is in chatPushServer.ts
 * and apns.ts.
 */

export const pushPreviewLength = 180;

/** Who hears about a message: the course's members, minus its author and anyone who blocked the author. */
export const chatPushRecipients = ({
  memberIds,
  authorId,
  blockedAuthorBy,
}: {
  memberIds: (string | null | undefined)[];
  authorId: string | null;
  /** People who have blocked this message's author. */
  blockedAuthorBy: Set<string>;
}): string[] => {
  const recipients = new Set<string>();
  for (const id of memberIds) {
    if (!id || id === authorId || blockedAuthorBy.has(id)) continue;
    recipients.add(id);
  }
  return [...recipients];
};

/** One line of the message, cut at a word near the limit. */
export const pushPreview = (body: string, length = pushPreviewLength): string => {
  const text = body.replace(/\s+/g, " ").trim();
  if (text.length <= length) return text;
  const cut = text.slice(0, length - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > length * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
};

export type ChatPushMessage = {
  courseId: string;
  courseTitle: string;
  messageId: string | null;
  /** Null for an automatic notice, which is sent with no name. */
  authorName: string | null;
  body: string;
};

/** The APNs payload: course as the title, "Name: text" as the body (just the text for a notice), grouped per course. */
export const chatPushPayload = (message: ChatPushMessage) => ({
  aps: {
    alert: {
      title: message.courseTitle.trim() || "YanLearn",
      body:
        message.authorName === null
          ? pushPreview(message.body)
          : `${message.authorName.trim() || "Someone"}: ${pushPreview(message.body)}`,
    },
    sound: "default",
    "thread-id": `chat-${message.courseId}`,
  },
  courseId: message.courseId,
  ...(message.messageId ? { messageId: message.messageId } : {}),
});

/** Device tokens look like 64 hex characters today; Apple may make them longer. */
export const readDeviceToken = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const token = value.trim().toLowerCase();
  return /^[0-9a-f]{32,200}$/.test(token) ? token : null;
};

export const readPushEnvironment = (value: unknown): "sandbox" | "production" =>
  value === "sandbox" ? "sandbox" : "production";

/** APNs answers that mean a token will never work again, so it is forgotten. */
export const isDeadTokenResponse = (status: number, reason: string | undefined): boolean =>
  status === 410 || (status === 400 && (reason === "BadDeviceToken" || reason === "DeviceTokenNotForTopic"));
