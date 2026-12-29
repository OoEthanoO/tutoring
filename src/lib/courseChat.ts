import type { CourseRole } from "@/lib/courseAccess";
import type { ChatSchedule } from "@/lib/courseChatOrdering";

/**
 * Course chat rules shared by the server and the page. Pure: no database, no
 * React. Each course has one channel; a message with kind "system" is YanBot's.
 */

export const chatMaxLength = 2000;
/** Messages per page: the newest page, and each older page. */
export const chatPageSize = 50;
/** A poll for changes re-reads this far behind its cursor, so a row committed late is never missed. */
export const chatPollOverlapMs = 5000;
/** At most this many posts by one person within the window. */
export const chatRateLimit = { messages: 10, windowMs: 10_000 };
/** Unread counts stop here; the page shows "99+" above it. */
export const chatUnreadCap = 100;
export const chatPreviewLength = 120;
/** Dispatched on `window` (a CustomEvent with detail `{ courseId }`) to make an open chat refresh at once. */
export const chatRefreshEvent = "yl-chat-refresh";
/** Dispatched on `window` after the viewer reads or posts, so unread badges elsewhere refetch. */
export const chatUnreadEvent = "yl-chat-unread";

export type ChatBadge = "Tutor" | "Management";

/**
 * The author the API gives automatic notices. The YanLearn app shows it, but
 * the website shows a notice with no name (see shownAuthorName).
 */
export const systemAuthorName = "YanLearn";
/** The name the website shows for an author: none for an automatic notice. */
export const shownAuthorName = (name: string): string | null => (name === systemAuthorName ? null : name);

export type ChatAuthor = {
  id: string | null;
  name: string;
  badge: ChatBadge | null;
};

export type ChatReplyPreview = {
  id: string;
  authorName: string;
  preview: string;
  deleted: boolean;
};

export type ChatMessage = {
  id: string;
  kind: "message" | "system";
  /** Empty when the message was deleted. */
  body: string;
  author: ChatAuthor;
  replyTo: ChatReplyPreview | null;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
  /** Set on a private message: who it is between, besides the tutor and co-tutor. */
  privateWith?: { id: string; name: string } | null;
};

export type ChatViewer = { id: string; role: CourseRole };

export type ChatChannel = {
  courseId: string;
  title: string;
  role: CourseRole;
  unread: number;
  // Optional on the website’s organized channel list; not required by mobile clients.
  schedule?: ChatSchedule;
  courseCompleted?: boolean;
  hasUnreadHumanMessage?: boolean;
  hasUnreadScheduleUpdate?: boolean;
  tutorChatPolicy?: { showInstall: boolean; policyActive: boolean; startsAt?: string | null; chatStrikes: number | null };
  lastMessage: { authorName: string; preview: string; createdAt: string } | null;
};

export type ChatMessagesResponse = {
  course: { id: string; title: string };
  viewer: ChatViewer;
  messages: ChatMessage[];
  /** Whether older messages exist before the first one returned. Only meaningful without `after`. */
  hasMore: boolean;
  /** Pass back as `after` to ask for what changed since this response. */
  cursor: string;
  lastReadAt: string | null;
};

/**
 * A private message is between one member and the course's tutor and co-tutor.
 * Its row's kind names that member, so the tutor's answer reaches the same person.
 */
const privatePrefix = "private:";
export const privateKind = (memberId: string): string => privatePrefix + memberId;
/** The member a private message is with, or null for any other message. */
export const privateMemberOf = (kind: string): string | null =>
  kind.startsWith(privatePrefix) ? kind.slice(privatePrefix.length) : null;
/** The kinds someone may read in a course, or null for all of them (its tutors). */
export const readableKinds = (viewer: ChatViewer): string[] | null =>
  viewer.role === "tutor" ? null : ["message", "system", privateKind(viewer.id)];
export const canReadKind = (kind: string, viewer: ChatViewer): boolean =>
  readableKinds(viewer)?.includes(kind) ?? true;

export const privateCommand = "/private";
/** Takes the command off the front of a message, if it is there. */
export const readPrivateCommand = (text: string): { isPrivate: boolean; body: string } => {
  const match = /^\s*\/private(?:\s+|$)/i.exec(text);
  return match ? { isPrivate: true, body: text.slice(match[0].length) } : { isPrivate: false, body: text };
};
/** Whether the text so far is the start of a command. */
export const startsCommand = (text: string): boolean =>
  text.length > 0 && privateCommand.startsWith(text.toLowerCase());

export type ChatBodyResult = { ok: true; body: string } | { ok: false; error: string };

/** Trims a message and checks its length (1 to 2000 characters). */
export const validateChatBody = (value: unknown): ChatBodyResult => {
  if (typeof value !== "string") {
    return { ok: false, error: "Write a message first." };
  }
  const body = value.replace(/\r\n?/g, "\n").trim();
  if (!body) {
    return { ok: false, error: "Write a message first." };
  }
  if (body.length > chatMaxLength) {
    return { ok: false, error: `Messages can be at most ${chatMaxLength} characters.` };
  }
  return { ok: true, body };
};

type RuleMessage = { kind: string; authorId: string | null; deleted: boolean };

/** Only the author edits, only an ordinary message, and never a deleted one. */
export const canEditChatMessage = (message: RuleMessage, viewerId: string): boolean =>
  message.kind === "message" && !message.deleted && message.authorId !== null && message.authorId === viewerId;

/** The author deletes their own message; the course's tutors and management delete any, YanBot's included. */
export const canDeleteChatMessage = (message: RuleMessage, viewer: ChatViewer): boolean => {
  if (message.deleted) return false;
  if (viewer.role === "tutor" || viewer.role === "management") return true;
  return message.kind === "message" && message.authorId !== null && message.authorId === viewer.id;
};

export const ruleMessageOf = (message: ChatMessage): RuleMessage => ({
  kind: message.kind,
  authorId: message.author.id,
  deleted: message.deleted,
});

const timeOf = (value: string | null | undefined): number => {
  const ms = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(ms) ? ms : Number.NaN;
};

type UnreadRow = { author_id: string | null; created_at: string; deleted_at?: string | null };

/**
 * Messages someone has not read: written by anyone else after their last
 * visit, and not deleted. With no visit on record every such message counts.
 */
export const countUnread = (
  rows: UnreadRow[],
  lastReadAt: string | null,
  userId: string,
  cap = chatUnreadCap
): number => {
  const readMs = timeOf(lastReadAt);
  let count = 0;
  for (const row of rows) {
    if (row.deleted_at || row.author_id === userId) continue;
    if (Number.isFinite(readMs) && !(timeOf(row.created_at) > readMs)) continue;
    count += 1;
    if (count >= cap) return cap;
  }
  return count;
};

export const unreadLabel = (count: number): string => (count >= chatUnreadCap ? `${chatUnreadCap - 1}+` : String(count));

/** One line of a message for a channel list or a quoted reply. */
export const chatPreview = (body: string, length = chatPreviewLength): string => {
  const line = body.replace(/\s+/g, " ").trim();
  return line.length > length ? `${line.slice(0, length - 1).trimEnd()}…` : line;
};

/** A cursor from the query string: a timestamp, or null when missing or not one. */
export const parseChatCursor = (value: unknown): string | null => {
  if (typeof value !== "string" || value.length > 40) return null;
  if (!/^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}(:?\d{2})?)$/.test(value)) return null;
  return Number.isFinite(Date.parse(value)) ? value : null;
};

/** Where a poll starts reading: a little before its cursor (see chatPollOverlapMs). */
export const pollSince = (cursor: string, overlapMs = chatPollOverlapMs): string =>
  new Date(Date.parse(cursor) - overlapMs).toISOString();

/** The cursor for the page before these messages: the oldest one's time. */
export const olderCursor = (messages: Pick<ChatMessage, "createdAt">[]): string | null =>
  messages.length > 0 ? messages[0].createdAt : null;

const sameMessage = (a: ChatMessage, b: ChatMessage): boolean =>
  a.body === b.body &&
  a.editedAt === b.editedAt &&
  a.deleted === b.deleted &&
  a.author.name === b.author.name &&
  a.author.badge === b.author.badge &&
  (a.replyTo?.preview ?? null) === (b.replyTo?.preview ?? null) &&
  (a.replyTo?.deleted ?? null) === (b.replyTo?.deleted ?? null);

/**
 * Folds messages from the server into the ones on screen, oldest first.
 * A changed message replaces its old copy; a new one is added in time order.
 * While older pages are still unloaded (`hasMore`), a change to a message
 * older than everything on screen is left for that page to bring.
 * Returns the same array when nothing changed, so React can skip the render.
 */
export const mergeChatMessages = (
  current: ChatMessage[],
  incoming: ChatMessage[],
  hasMore = false
): ChatMessage[] => {
  if (incoming.length === 0) return current;
  const byId = new Map(current.map((message) => [message.id, message]));
  const oldestMs = current.length > 0 ? timeOf(current[0].createdAt) : Number.NaN;
  let changed = false;
  for (const message of incoming) {
    const existing = byId.get(message.id);
    if (existing) {
      if (!sameMessage(existing, message)) {
        byId.set(message.id, message);
        changed = true;
      }
      continue;
    }
    if (hasMore && Number.isFinite(oldestMs) && timeOf(message.createdAt) < oldestMs) continue;
    byId.set(message.id, message);
    changed = true;
  }
  if (!changed) return current;
  // A deleted or edited message also changes the quote on every reply to it.
  const merged = [...byId.values()].map((message) => {
    const target = message.replyTo ? byId.get(message.replyTo.id) : null;
    if (!message.replyTo || !target) return message;
    const preview = target.deleted ? "" : chatPreview(target.body);
    if (message.replyTo.deleted === target.deleted && message.replyTo.preview === preview) return message;
    return { ...message, replyTo: { ...message.replyTo, deleted: target.deleted, preview } };
  });
  return merged.sort(
    (a, b) => timeOf(a.createdAt) - timeOf(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
};

/** Consecutive messages by one author within this long share a header. */
export const chatGroupGapMs = 7 * 60 * 1000;

export type ChatDayGroup = {
  /** Local calendar day, yyyy-mm-dd. */
  day: string;
  runs: { key: string; messages: ChatMessage[] }[];
};

const localDay = (value: string): string => {
  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

/**
 * The Discord layout: messages split by day, then into runs by one author.
 * A system notice, a reply, or a pause of seven minutes starts a new run.
 */
export const groupChatMessages = (messages: ChatMessage[]): ChatDayGroup[] => {
  const days: ChatDayGroup[] = [];
  let previous: ChatMessage | null = null;
  for (const message of messages) {
    const day = localDay(message.createdAt);
    let group = days[days.length - 1];
    if (!group || group.day !== day) {
      group = { day, runs: [] };
      days.push(group);
      previous = null;
    }
    const joins =
      previous !== null &&
      previous.kind === "message" &&
      message.kind === "message" &&
      !message.replyTo &&
      (previous.privateWith?.id ?? null) === (message.privateWith?.id ?? null) &&
      previous.author.id !== null &&
      previous.author.id === message.author.id &&
      timeOf(message.createdAt) - timeOf(previous.createdAt) < chatGroupGapMs;
    if (joins) {
      group.runs[group.runs.length - 1].messages.push(message);
    } else {
      group.runs.push({ key: message.id, messages: [message] });
    }
    previous = message;
  }
  return days;
};

export type ChatTextPart = { type: "text"; text: string } | { type: "link"; text: string; href: string };

/**
 * A message body as plain text with its http(s) addresses marked as links.
 * Nothing else is interpreted, so a body can never produce markup.
 */
export const chatTextParts = (body: string): ChatTextPart[] => {
  const parts: ChatTextPart[] = [];
  const pattern = /https?:\/\/[^\s<>"']+/gi;
  let last = 0;
  for (let match = pattern.exec(body); match !== null; match = pattern.exec(body)) {
    // Punctuation that ends a sentence is not part of the address.
    const address = match[0].replace(/[.,!?;:)\]}]+$/, "");
    let valid = false;
    try {
      const url = new URL(address);
      valid = (url.protocol === "http:" || url.protocol === "https:") && Boolean(url.hostname);
    } catch {
      valid = false;
    }
    if (!valid) continue;
    if (match.index > last) parts.push({ type: "text", text: body.slice(last, match.index) });
    parts.push({ type: "link", text: address, href: address });
    last = match.index + address.length;
  }
  if (last < body.length) parts.push({ type: "text", text: body.slice(last) });
  return parts;
};
