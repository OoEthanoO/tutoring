import type { SupabaseClient } from "@supabase/supabase-js";
import type { SessionUser } from "@/lib/authServer";
import { classEndMs } from "@/lib/classTiming";
import { chatSchedules, type ChatClassRow } from "@/lib/courseChatOrdering";
import { tutorChatPolicyStart, websiteTutorPolicyNotice } from "@/lib/tutorChatPolicy";
import { hiddenFromStaffInApp } from "@/lib/unlistedCourses";
import {
  accessCourseColumns,
  courseRoleOf,
  getCourseAccess,
  isUuid,
  type AccessCourse,
  type CourseAccess,
  type CourseRole,
} from "@/lib/courseAccess";
import {
  canDeleteChatMessage,
  canEditChatMessage,
  canReadKind,
  chatMaxLength,
  chatPageSize,
  chatPreview,
  chatRateLimit,
  countUnread,
  pollSince,
  privateKind,
  privateMemberOf,
  readableKinds,
  readPrivateCommand,
  systemAuthorName,
  validateChatBody,
  type ChatAuthor,
  type ChatChannel,
  type ChatMessage,
  type ChatMessagesResponse,
  type ChatViewer,
} from "@/lib/courseChat";
import { nudgeCourseRooms } from "@/lib/meetNudge";
import { notifyChatMessage } from "@/lib/chatPushServer";
import { isFounder, resolveAccountRole, type AccountRole } from "@/lib/roles";
import { chunks, fetchAllRows, idChunkSize } from "@/lib/supabasePaging";

/**
 * Course chat, server side. Each course has one channel
 * (course_chat_messages); a message with no author is YanBot's. Who may read
 * and post is getCourseAccess; what they may change is in courseChat.ts.
 * A private message is read only by its member and the course's tutors:
 * every query here that returns messages must go through canReadKind or readableKinds.
 */

export const maxChatMessageLength = chatMaxLength;

/** A YanBot message in a course's chat (reminders, recordings, notices). Returns false when it could not be saved. */
export const postSystemChatMessage = async (
  db: SupabaseClient,
  courseId: string,
  body: string
): Promise<boolean> => {
  const text = String(body ?? "").trim().slice(0, maxChatMessageLength);
  if (!text) return false;
  const { data, error } = await db
    .from("course_chat_messages")
    .insert({ course_id: courseId, author_id: null, kind: "system", body: text })
    .select("id")
    .maybeSingle();
  if (error) {
    console.error("Course chat system message failed:", error.message);
    return false;
  }
  void nudgeCourseRooms(courseId, "chat");
  void notifyChatMessage(db, { courseId, messageId: data?.id ?? null, authorId: null, body: text });
  return true;
};

export class ChatError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "ChatError";
    this.status = status;
  }
}

type MessageRow = {
  id: string;
  course_id: string;
  author_id: string | null;
  kind: string;
  body: string;
  reply_to_id: string | null;
  created_at: string;
  edited_at: string | null;
  deleted_at: string | null;
};

const messageColumns = "id, course_id, author_id, kind, body, reply_to_id, created_at, edited_at, deleted_at";

/** How far back a class may have ended for management to still see its course's channel. */
const managementChannelWindowMs = 30 * 24 * 60 * 60 * 1000;
/** Rows read across all of someone's channels to work out previews and unread counts. */
const channelScanLimit = 1000;
/** Changed messages one poll returns at most. */
const pollLimit = 200;

const noticeAuthor: ChatAuthor = { id: null, name: systemAuthorName, badge: null };
const formerMember: ChatAuthor = { id: null, name: "Former member", badge: null };

const fail = (error: { message: string } | null, what: string) => {
  if (error) {
    console.error(`${what}:`, error.message);
    throw new ChatError("The chat could not be reached. Try again.", 502);
  }
};

/** The access someone has to a course's chat, or a ChatError saying why not. */
export const requireChatAccess = async (
  db: SupabaseClient,
  user: SessionUser | null,
  courseId: string
): Promise<{ user: SessionUser; access: CourseAccess }> => {
  if (!user) throw new ChatError("Sign in to use the chat.", 401);
  if (!isUuid(courseId)) throw new ChatError("Course not found.", 404);
  const access = await getCourseAccess(db, user, courseId);
  if (!access) throw new ChatError("You do not have access to this course's chat.", 403);
  return { user, access };
};

type AuthorRow = AccountRole & { id: string; full_name: string | null };

const authorColumns = "id, full_name, email, role, custom_role, custom_roles(role_level)";

/** Names and course badges for a set of authors. Emails are read to resolve roles and never leave here. */
const loadAuthors = async (
  db: SupabaseClient,
  authorIds: string[],
  course: Pick<AccessCourse, "created_by" | "co_tutor_id"> | null
): Promise<Map<string, ChatAuthor>> => {
  const authors = new Map<string, ChatAuthor>();
  const ids = [...new Set(authorIds)];
  for (const batch of chunks(ids, idChunkSize)) {
    const { data, error } = await db.from("app_users").select(authorColumns).in("id", batch);
    fail(error, "Chat authors failed");
    for (const row of (data ?? []) as unknown as AuthorRow[]) {
      const isTutor = Boolean(course) && (course?.created_by === row.id || course?.co_tutor_id === row.id);
      authors.set(row.id, {
        id: row.id,
        name: row.full_name?.trim() || "Member",
        badge: isTutor ? "Tutor" : isFounder(resolveAccountRole(row)) ? "Management" : null,
      });
    }
  }
  return authors;
};

const authorOf = (row: Pick<MessageRow, "author_id" | "kind">, authors: Map<string, ChatAuthor>): ChatAuthor => {
  if (row.kind === "system") return noticeAuthor;
  return (row.author_id ? authors.get(row.author_id) : null) ?? formerMember;
};

/** Rows as the page receives them, oldest first: names, badges, quoted replies, and no body once deleted. */
const presentMessages = async (
  db: SupabaseClient,
  course: AccessCourse,
  rows: MessageRow[],
  viewer: ChatViewer
): Promise<ChatMessage[]> => {
  const known = new Map(rows.map((row) => [row.id, row]));
  const missing = [...new Set(rows.map((row) => row.reply_to_id).filter((id): id is string => Boolean(id) && !known.has(id as string)))];
  for (const batch of chunks(missing, idChunkSize)) {
    const { data, error } = await db
      .from("course_chat_messages")
      .select(messageColumns)
      .eq("course_id", course.id)
      .in("id", batch);
    fail(error, "Chat replies failed");
    for (const row of (data ?? []) as MessageRow[]) known.set(row.id, row);
  }
  const authors = await loadAuthors(
    db,
    [...known.values()].flatMap((row) => [row.author_id, privateMemberOf(row.kind)]).filter((id): id is string => Boolean(id)),
    course
  );
  return [...rows]
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || (a.id < b.id ? -1 : 1))
    .map((row) => {
      const quoted = row.reply_to_id ? known.get(row.reply_to_id) : null;
      const target = quoted && canReadKind(quoted.kind, viewer) ? quoted : null;
      const memberId = privateMemberOf(row.kind);
      const deleted = Boolean(row.deleted_at);
      return {
        id: row.id,
        kind: row.kind === "system" ? "system" : "message",
        body: deleted ? "" : row.body,
        author: authorOf(row, authors),
        replyTo: target
          ? {
              id: target.id,
              authorName: authorOf(target, authors).name,
              preview: target.deleted_at ? "" : chatPreview(target.body),
              deleted: Boolean(target.deleted_at),
            }
          : null,
        createdAt: row.created_at,
        editedAt: deleted ? null : row.edited_at,
        deleted,
        ...(memberId ? { privateWith: { id: memberId, name: (authors.get(memberId) ?? formerMember).name } } : {}),
      };
    });
};

const readLastReadAt = async (db: SupabaseClient, courseId: string, userId: string): Promise<string | null> => {
  const { data } = await db
    .from("course_chat_reads")
    .select("last_read_at")
    .eq("course_id", courseId)
    .eq("user_id", userId)
    .maybeSingle();
  return (data as { last_read_at: string } | null)?.last_read_at ?? null;
};

/**
 * A course's messages. With nothing else, the newest page; with `before`
 * (a message's created time), the page older than it; with `after` (the
 * cursor of an earlier response), every message written, edited or deleted
 * since, which is how an edit or a delete reaches the other readers.
 */
export const listChatMessages = async (
  db: SupabaseClient,
  sessionUser: SessionUser | null,
  courseId: string,
  options: { before?: string | null; after?: string | null } = {}
): Promise<ChatMessagesResponse> => {
  const { user, access } = await requireChatAccess(db, sessionUser, courseId);
  const viewer: ChatViewer = { id: user.id, role: access.role };
  const kinds = readableKinds(viewer);
  // Taken before reading, so nothing written while this runs falls between two polls.
  const cursor = new Date().toISOString();
  let rows: MessageRow[] = [];
  let hasMore = false;

  if (options.after) {
    const since = pollSince(options.after);
    let query = db.from("course_chat_messages").select(messageColumns).eq("course_id", courseId);
    if (kinds) query = query.in("kind", kinds);
    const { data, error } = await query
      .or(`created_at.gt."${since}",edited_at.gt."${since}",deleted_at.gt."${since}"`)
      .order("created_at", { ascending: false })
      .limit(pollLimit);
    fail(error, "Chat poll failed");
    rows = (data ?? []) as MessageRow[];
  } else {
    let query = db.from("course_chat_messages").select(messageColumns).eq("course_id", courseId);
    if (kinds) query = query.in("kind", kinds);
    if (options.before) query = query.lt("created_at", options.before);
    const { data, error } = await query.order("created_at", { ascending: false }).limit(chatPageSize + 1);
    fail(error, "Chat messages failed");
    const page = (data ?? []) as MessageRow[];
    hasMore = page.length > chatPageSize;
    rows = page.slice(0, chatPageSize);
  }

  const [messages, lastReadAt] = await Promise.all([
    presentMessages(db, access.course, rows, viewer),
    readLastReadAt(db, courseId, user.id),
  ]);
  return {
    course: { id: access.course.id, title: access.course.title },
    viewer,
    messages,
    hasMore,
    cursor,
    lastReadAt,
  };
};

/** Records that someone has seen a course's chat up to now. */
export const markChatRead = async (
  db: SupabaseClient,
  sessionUser: SessionUser | null,
  courseId: string,
  throughMessageId?: unknown
): Promise<{ lastReadAt: string }> => {
  const { user, access } = await requireChatAccess(db, sessionUser, courseId);
  if (access.role !== "tutor" || access.course.meeting_method !== "web" || access.course.unlisted || !tutorChatPolicyStart()) {
    return writeRead(db, courseId, user.id);
  }
  if (throughMessageId != null && !isUuid(throughMessageId)) throw new ChatError("Invalid read marker.", 400);
  const { data, error } = await db.rpc("record_tutor_chat_read", {
    p_course_id: courseId, p_user_id: user.id, p_through_message_id: throughMessageId ?? null,
  });
  fail(error, "Tutor chat read marker failed");
  return { lastReadAt: String(data) };
};

const writeRead = async (db: SupabaseClient, courseId: string, userId: string) => {
  const lastReadAt = new Date().toISOString();
  const { error } = await db
    .from("course_chat_reads")
    .upsert({ course_id: courseId, user_id: userId, last_read_at: lastReadAt }, { onConflict: "course_id,user_id" });
  fail(error, "Chat read marker failed");
  return { lastReadAt };
};

export const postChatMessage = async (
  db: SupabaseClient,
  sessionUser: SessionUser | null,
  courseId: string,
  payload: unknown
): Promise<ChatMessage> => {
  const { user, access } = await requireChatAccess(db, sessionUser, courseId);
  const viewer: ChatViewer = { id: user.id, role: access.role };
  const input = (payload && typeof payload === "object" ? payload : {}) as { body?: unknown; replyToId?: unknown; private?: unknown };
  // Read here and not only on the page, so the app can never post one to the whole class.
  const command = readPrivateCommand(typeof input.body === "string" ? input.body : "");
  const checked = validateChatBody(command.body);
  if (!checked.ok) throw new ChatError(checked.error, 400);

  let replyToId: string | null = null;
  let privateWith: string | null = null;
  if (input.replyToId !== undefined && input.replyToId !== null) {
    if (!isUuid(input.replyToId)) throw new ChatError("That message cannot be replied to.", 400);
    const { data, error } = await db
      .from("course_chat_messages")
      .select("id, kind, deleted_at")
      .eq("course_id", courseId)
      .eq("id", input.replyToId)
      .maybeSingle();
    fail(error, "Chat reply target failed");
    const target = data as { id: string; kind: string; deleted_at: string | null } | null;
    if (!target || target.deleted_at || !canReadKind(target.kind, viewer)) throw new ChatError("The message you are replying to is gone.", 409);
    replyToId = target.id;
    // An answer to a private message is always private, so it can never be quoted to the class.
    privateWith = privateMemberOf(target.kind);
  }
  if (!privateWith && (command.isPrivate || input.private === true)) {
    if (access.role === "tutor") throw new ChatError("Reply to a student's private message to answer it privately.", 400);
    if (!access.course.created_by && !access.course.co_tutor_id) throw new ChatError("This course has no tutor yet.", 409);
    privateWith = user.id;
  }

  // The limit lives in the database's own rows, so it holds across server processes.
  const windowStart = new Date(Date.now() - chatRateLimit.windowMs).toISOString();
  const { count, error: countError } = await db
    .from("course_chat_messages")
    .select("id", { count: "exact", head: true })
    .eq("author_id", user.id)
    .gte("created_at", windowStart);
  fail(countError, "Chat rate check failed");
  if ((count ?? 0) >= chatRateLimit.messages) {
    throw new ChatError("You are sending messages too quickly. Wait a few seconds.", 429);
  }

  const trackTutorRead = access.role === "student" && access.course.meeting_method === "web" && !access.course.unlisted && Boolean(tutorChatPolicyStart());
  const { data, error } = await db
    .from("course_chat_messages")
    .insert({ course_id: courseId, author_id: user.id, kind: privateWith ? privateKind(privateWith) : "message", body: checked.body, reply_to_id: replyToId,
      ...(trackTutorRead ? { tutor_read_policy: true } : {}),
    })
    .select(messageColumns)
    .single();
  fail(error, "Chat post failed");
  void nudgeCourseRooms(courseId, "chat");
  void notifyChatMessage(db, { courseId, messageId: (data as MessageRow).id, authorId: user.id, body: checked.body, privateWith });
  // Whoever writes has seen the channel. Losing this only leaves a badge.
  await writeRead(db, courseId, user.id).catch(() => null);
  const [message] = await presentMessages(db, access.course, [data as MessageRow], viewer);
  return message;
};

const loadMessage = async (db: SupabaseClient, courseId: string, messageId: string, viewer: ChatViewer): Promise<MessageRow> => {
  if (!isUuid(messageId)) throw new ChatError("Message not found.", 404);
  const { data, error } = await db
    .from("course_chat_messages")
    .select(messageColumns)
    .eq("course_id", courseId)
    .eq("id", messageId)
    .maybeSingle();
  fail(error, "Chat message lookup failed");
  if (!data || !canReadKind((data as MessageRow).kind, viewer)) throw new ChatError("Message not found.", 404);
  return data as MessageRow;
};

const ruleRow = (row: MessageRow) => ({ kind: row.kind === "system" ? "system" : "message", authorId: row.author_id, deleted: Boolean(row.deleted_at) });

export const editChatMessage = async (
  db: SupabaseClient,
  sessionUser: SessionUser | null,
  courseId: string,
  messageId: string,
  payload: unknown
): Promise<ChatMessage> => {
  const { user, access } = await requireChatAccess(db, sessionUser, courseId);
  const viewer: ChatViewer = { id: user.id, role: access.role };
  const row = await loadMessage(db, courseId, messageId, viewer);
  if (!canEditChatMessage(ruleRow(row), user.id)) {
    throw new ChatError("Only the author can edit a message.", 403);
  }
  const checked = validateChatBody((payload as { body?: unknown } | null)?.body);
  if (!checked.ok) throw new ChatError(checked.error, 400);
  if (checked.body === row.body) {
    return (await presentMessages(db, access.course, [row], viewer))[0];
  }
  const { data, error } = await db
    .from("course_chat_messages")
    .update({ body: checked.body, edited_at: new Date().toISOString() })
    .eq("id", row.id)
    .eq("course_id", courseId)
    .is("deleted_at", null)
    .select(messageColumns)
    .maybeSingle();
  fail(error, "Chat edit failed");
  if (!data) throw new ChatError("That message was deleted.", 409);
  void nudgeCourseRooms(courseId, "chat");
  return (await presentMessages(db, access.course, [data as MessageRow], viewer))[0];
};

/** A soft delete: the row stays (replies still point at it) and its text is never sent again. */
export const deleteChatMessage = async (
  db: SupabaseClient,
  sessionUser: SessionUser | null,
  courseId: string,
  messageId: string
): Promise<ChatMessage> => {
  const { user, access } = await requireChatAccess(db, sessionUser, courseId);
  const viewer: ChatViewer = { id: user.id, role: access.role };
  const row = await loadMessage(db, courseId, messageId, viewer);
  if (row.deleted_at) {
    return (await presentMessages(db, access.course, [row], viewer))[0];
  }
  if (!canDeleteChatMessage(ruleRow(row), viewer)) {
    throw new ChatError("You cannot delete this message.", 403);
  }
  const { data, error } = await db
    .from("course_chat_messages")
    .update({ deleted_at: new Date().toISOString(), deleted_by: user.id })
    .eq("id", row.id)
    .eq("course_id", courseId)
    .select(messageColumns)
    .maybeSingle();
  fail(error, "Chat delete failed");
  if (!data) throw new ChatError("Message not found.", 404);
  void nudgeCourseRooms(courseId, "chat");
  return (await presentMessages(db, access.course, [data as MessageRow], viewer))[0];
};

type ScanRow = Pick<MessageRow, "id" | "course_id" | "author_id" | "kind" | "body" | "created_at" | "deleted_at">;
const scanColumns = "id, course_id, author_id, kind, body, created_at, deleted_at";

/**
 * The channels someone can open: every course they tutor or are enrolled in,
 * and for management every course with a class that ended in the last 30
 * days or is still to come. Each has its last message and an unread count.
 * Busiest first for legacy clients. The web sidebar can request schedule and priority metadata.
 */
export const listChatChannels = async (
  db: SupabaseClient,
  sessionUser: SessionUser | null,
  options: { app?: boolean; includeSchedule?: boolean } = {}
): Promise<ChatChannel[]> => {
  if (!sessionUser) throw new ChatError("Sign in to use the chat.", 401);
  const user = sessionUser;
  const organize = options.includeSchedule && !options.app;
  type ChannelCourse = AccessCourse & { is_completed?: boolean | null };
  const columns = organize ? `${accessCourseColumns}, is_completed` : accessCourseColumns;
  const courses = new Map<string, { course: ChannelCourse; role: CourseRole }>();
  const add = (course: ChannelCourse | null, enrolled: boolean) => {
    if (!course || course.deleted_at) return;
    const role = courseRoleOf(user, course, enrolled);
    // In the app an unlisted course is its students' alone (src/lib/unlistedCourses.ts).
    if (options.app && role !== "student" && hiddenFromStaffInApp(course)) return;
    const existing = courses.get(course.id);
    // Teaching a course outranks being enrolled in it.
    if (role && (!existing || existing.role === "student")) courses.set(course.id, { course, role });
  };

  const [taught, enrolled] = await Promise.all([
    db
      .from("courses")
      .select(columns)
      .is("deleted_at", null)
      .or(`created_by.eq.${user.id},co_tutor_id.eq.${user.id}`),
    db.from("course_enrollments").select(`course:courses(${columns})`).eq("student_id", user.id),
  ]);
  fail(taught.error, "Chat taught courses failed");
  fail(enrolled.error, "Chat enrolled courses failed");
  for (const course of (taught.data ?? []) as unknown as ChannelCourse[]) add(course, false);
  for (const row of (enrolled.data ?? []) as unknown as { course: ChannelCourse | null }[]) add(row.course, true);

  if (isFounder(resolveAccountRole(user))) {
    const now = Date.now();
    // A class is at most a few hours long, so a day's margin catches every one that ended inside the window.
    const earliestStart = new Date(now - managementChannelWindowMs - 24 * 60 * 60 * 1000).toISOString();
    const classes = await fetchAllRows<{ id: string; course_id: string; starts_at: string; duration_hours: unknown }>(
      (from, to) =>
        db
          .from("course_classes")
          .select("id, course_id, starts_at, duration_hours")
          .gte("starts_at", earliestStart)
          .order("id")
          .range(from, to)
    ).catch((error: Error) => fail(error, "Chat class list failed"));
    const active = new Set<string>();
    for (const row of classes ?? []) {
      if (classEndMs(Date.parse(row.starts_at), row.duration_hours) >= now - managementChannelWindowMs) {
        active.add(row.course_id);
      }
    }
    const wanted = [...active].filter((id) => !courses.has(id) || courses.get(id)?.role === "student");
    for (const batch of chunks(wanted, idChunkSize)) {
      const { data, error } = await db.from("courses").select(columns).is("deleted_at", null).in("id", batch);
      fail(error, "Chat management courses failed");
      for (const course of (data ?? []) as unknown as ChannelCourse[]) add(course, false);
    }
  }

  const courseIds = [...courses.keys()];
  if (courseIds.length === 0) return [];

  // Scope date-only metadata to courses the viewer can already open. If dates
  // cannot load, retain access to the chats and fall back to unscheduled rows.
  const schedulePromise = organize
    ? Promise.all(
        chunks(courseIds, idChunkSize).map((batch) =>
          fetchAllRows<ChatClassRow>((from, to) =>
            db
              .from("course_classes")
              .select("course_id, starts_at, duration_hours")
              .in("course_id", batch)
              .order("id")
              .range(from, to)
          )
        )
      ).then((pages) => chatSchedules(pages.flat(), Date.now())).catch(() => null)
    : Promise.resolve(null);

  const viewerOf = (courseId: string): ChatViewer => ({ id: user.id, role: courses.get(courseId)?.role ?? "student" });
  const scanned = new Map<string, ScanRow[]>();
  let windowFull = false;
  for (const batch of chunks(courseIds, idChunkSize)) {
    const { data, error } = await db
      .from("course_chat_messages")
      .select(scanColumns)
      .in("course_id", batch)
      .order("created_at", { ascending: false })
      .limit(channelScanLimit);
    fail(error, "Chat channel scan failed");
    const rows = (data ?? []) as ScanRow[];
    if (rows.length >= channelScanLimit) windowFull = true;
    for (const row of rows) {
      if (!canReadKind(row.kind, viewerOf(row.course_id))) continue;
      const list = scanned.get(row.course_id);
      if (list) list.push(row);
      else scanned.set(row.course_id, [row]);
    }
  }
  // Only when busier channels filled the scan can a quiet one have been left out of it.
  if (windowFull) {
    await Promise.all(
      courseIds
        .filter((id) => !scanned.has(id))
        .map(async (id) => {
          const kinds = readableKinds(viewerOf(id));
          let query = db.from("course_chat_messages").select(scanColumns).eq("course_id", id);
          if (kinds) query = query.in("kind", kinds);
          const { data } = await query
            .order("created_at", { ascending: false })
            .limit(20);
          if (data && data.length > 0) scanned.set(id, data as ScanRow[]);
        })
    );
  }

  const reads = new Map<string, string>();
  const { data: readRows, error: readError } = await db
    .from("course_chat_reads")
    .select("course_id, last_read_at")
    .eq("user_id", user.id);
  fail(readError, "Chat read markers failed");
  for (const row of (readRows ?? []) as { course_id: string; last_read_at: string }[]) {
    reads.set(row.course_id, row.last_read_at);
  }

  const latest = new Map<string, ScanRow>();
  for (const [courseId, rows] of scanned) {
    const row = rows.find((candidate) => !candidate.deleted_at);
    if (row) latest.set(courseId, row);
  }
  const authors = await loadAuthors(
    db,
    [...latest.values()].map((row) => row.author_id).filter((id): id is string => Boolean(id)),
    null
  );

  const websiteTutor = [...courses.values()].some(({ course, role }) => role === "tutor" && course.meeting_method === "web" && !course.unlisted);
  const tutorChatPolicy = websiteTutor && !options.app ? await websiteTutorPolicyNotice(db, user.id) : null;
  const schedules = await schedulePromise;
  const channels: ChatChannel[] = [...courses.entries()].map(([courseId, { course, role }]) => {
    const last = latest.get(courseId);
    const rows = scanned.get(courseId) ?? [];
    const readAt = reads.get(courseId) ?? null;
    const schedule = schedules?.get(courseId);
    return {
      courseId,
      title: course.title,
      role,
      ...(role === "tutor" && course.meeting_method === "web" && !course.unlisted && tutorChatPolicy
        ? { tutorChatPolicy } : {}),
      unread: countUnread(rows, readAt, user.id),
      ...(organize
        ? {
            schedule,
            courseCompleted: course.is_completed === true,
            hasUnreadHumanMessage: countUnread(
              rows.filter((row) => row.kind !== "system" && row.author_id !== null), readAt, user.id, 1
            ) > 0,
            // Matches the schedule digest posted by YanBot, not ordinary class/recording reminders.
            hasUnreadScheduleUpdate: countUnread(
              rows.filter((row) => row.kind === "system" && row.body.startsWith("Schedule update for ")), readAt, user.id, 1
            ) > 0,
          }
        : {}),
      lastMessage: last
        ? { authorName: authorOf(last, authors).name, preview: chatPreview(last.body), createdAt: last.created_at }
        : null,
    };
  });
  const lastMs = (channel: ChatChannel) => (channel.lastMessage ? Date.parse(channel.lastMessage.createdAt) : 0);
  return channels.sort((a, b) => lastMs(b) - lastMs(a) || a.title.localeCompare(b.title));
};
