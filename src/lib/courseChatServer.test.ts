import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SessionUser } from "./authServer";

const nudge = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/lib/meetNudge", () => ({ nudgeCourseRooms: nudge }));

import {
  ChatError,
  deleteChatMessage,
  editChatMessage,
  listChatChannels,
  listChatMessages,
  markChatRead,
  postChatMessage,
} from "./courseChatServer";
import { reportChatMessage } from "./chatReportsServer";

/** A small in-memory stand-in for the PostgREST client: only what the chat uses. */
type Row = Record<string, unknown>;
type Check = (row: Row) => boolean;
let tables: Record<string, Row[]>;
let nextId: number;

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const time = (value: unknown) => Date.parse(String(value));

const condition = (text: string): Check => {
  const [column, op, ...rest] = text.split(".");
  const value = rest.join(".").replace(/^"|"$/g, "");
  if (op === "eq") return (row) => row[column] === value;
  if (op === "gt") return (row) => row[column] != null && time(row[column]) > time(value);
  throw new Error(`Unsupported filter ${text}`);
};

const from = (table: string) => {
  const checks: Check[] = [];
  let order: { column: string; ascending: boolean } | null = null;
  let limit = Infinity;
  let range: [number, number] | null = null;
  let columns = "*";
  let head = false;
  let write: { kind: "insert" | "update" | "upsert"; values: Row; conflict?: string[] } | null = null;

  const run = () => {
    const all = (tables[table] ??= []);
    if (write?.kind === "insert") {
      const row: Row = {
        id: uuid(nextId++),
        created_at: new Date().toISOString(),
        edited_at: null,
        deleted_at: null,
        deleted_by: null,
        reply_to_id: null,
        ...write.values,
      };
      all.push(row);
      return [row];
    }
    if (write?.kind === "upsert") {
      const values = write.values;
      const existing = all.find((row) => write!.conflict!.every((key) => row[key] === values[key]));
      if (existing) Object.assign(existing, values);
      else all.push({ ...values });
      return [values];
    }
    let rows = all.filter((row) => checks.every((check) => check(row)));
    if (write?.kind === "update") {
      for (const row of rows) Object.assign(row, write.values);
    }
    if (order) {
      const { column, ascending } = order;
      rows = [...rows].sort((a, b) => (String(a[column]) < String(b[column]) ? -1 : 1) * (ascending ? 1 : -1));
    }
    if (range) rows = rows.slice(range[0], range[1] + 1);
    rows = rows.slice(0, limit);
    if (columns.startsWith("course:courses")) {
      rows = rows.map((row) => ({ course: tables.courses.find((course) => course.id === row.course_id) ?? null }));
    }
    return rows.map((row) => ({ ...row }));
  };

  const builder = {
    select: (value = "*", options?: { head?: boolean }) => {
      columns = value;
      head = Boolean(options?.head);
      return builder;
    },
    insert: (values: Row) => ((write = { kind: "insert", values }), builder),
    update: (values: Row) => ((write = { kind: "update", values }), builder),
    upsert: (values: Row, options: { onConflict: string }) => (
      (write = { kind: "upsert", values, conflict: options.onConflict.split(",") }), builder
    ),
    eq: (column: string, value: unknown) => (checks.push((row) => row[column] === value), builder),
    in: (column: string, values: unknown[]) => (checks.push((row) => values.includes(row[column])), builder),
    is: (column: string, value: null) => (checks.push((row) => (row[column] ?? null) === value), builder),
    lt: (column: string, value: string) => (checks.push((row) => time(row[column]) < time(value)), builder),
    gte: (column: string, value: string) => (checks.push((row) => time(row[column]) >= time(value)), builder),
    or: (text: string) => {
      const any = text.split(",").map(condition);
      checks.push((row) => any.some((check) => check(row)));
      return builder;
    },
    order: (column: string, options?: { ascending?: boolean }) => (
      (order = { column, ascending: options?.ascending !== false }), builder
    ),
    limit: (count: number) => ((limit = count), builder),
    range: (start: number, end: number) => ((range = [start, end]), builder),
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    single: async () => ({ data: run()[0] ?? null, error: null }),
    then: (resolve: (value: unknown) => unknown) => {
      const rows = run();
      return Promise.resolve(head ? { data: null, count: rows.length, error: null } : { data: rows, error: null }).then(resolve);
    },
  };
  return builder;
};

const db = { from } as unknown as SupabaseClient;

const course = uuid(1), otherCourse = uuid(2), oldCourse = uuid(3);
const person = (n: number, name: string, role = "student") =>
  ({ id: uuid(n), email: `${name.toLowerCase()}@example.test`, full_name: name, role, custom_role: null }) as SessionUser;
const tutor = person(10, "Tara", "executive");
const student = person(11, "Sam");
const classmate = person(12, "Cleo");
const outsider = person(13, "Otto");
const manager = person(14, "Mona", "CEO");

const add = (authorId: string | null, body: string, minutesAgo: number, extra: Row = {}) => {
  const row = {
    id: uuid(nextId++),
    course_id: course,
    author_id: authorId,
    kind: authorId ? "message" : "system",
    body,
    reply_to_id: null,
    created_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    edited_at: null,
    deleted_at: null,
    deleted_by: null,
    ...extra,
  };
  tables.course_chat_messages.push(row);
  return row;
};

beforeEach(() => {
  nudge.mockClear();
  nextId = 100;
  const soon = new Date(Date.now() + 86_400_000).toISOString();
  const longAgo = new Date(Date.now() - 90 * 86_400_000).toISOString();
  tables = {
    courses: [
      { id: course, title: "Python", created_by: tutor.id, co_tutor_id: null, deleted_at: null },
      { id: otherCourse, title: "Algebra", created_by: uuid(20), co_tutor_id: null, deleted_at: null },
      { id: oldCourse, title: "Finished", created_by: uuid(20), co_tutor_id: null, deleted_at: null },
    ],
    course_enrollments: [
      { id: "e1", course_id: course, student_id: student.id },
      { id: "e2", course_id: course, student_id: classmate.id },
      { id: "e3", course_id: oldCourse, student_id: student.id },
    ],
    course_classes: [
      { id: "c1", course_id: course, starts_at: soon, duration_hours: 1 },
      { id: "c2", course_id: otherCourse, starts_at: soon, duration_hours: 1 },
      { id: "c3", course_id: oldCourse, starts_at: longAgo, duration_hours: 1 },
    ],
    app_users: [tutor, student, classmate, outsider, manager].map((user) => ({ ...user })),
    course_chat_messages: [],
    course_chat_reads: [],
  };
});

const status = async (work: Promise<unknown>) =>
  work.then(
    () => 200,
    (error) => (error instanceof ChatError ? error.status : -1)
  );

describe("access", () => {
  it("lets tutors, enrolled students and management in, and nobody else", async () => {
    for (const user of [tutor, student, manager]) {
      expect((await listChatMessages(db, user, course)).viewer.id).toBe(user.id);
    }
    expect((await listChatMessages(db, manager, course)).viewer.role).toBe("management");
    expect(await status(listChatMessages(db, outsider, course))).toBe(403);
    expect(await status(listChatMessages(db, null, course))).toBe(401);
    expect(await status(listChatMessages(db, student, "not-a-course"))).toBe(404);
    expect(await status(postChatMessage(db, outsider, course, { body: "hi" }))).toBe(403);
    expect(await status(markChatRead(db, outsider, course))).toBe(403);
    expect(tables.course_chat_messages).toHaveLength(0);
  });
});

describe("organized website channel metadata", () => {
  it("returns only accessible schedules and distinguishes unread conversation from bot notices", async () => {
    add(null, "Recording is ready", 1);
    add(null, "Schedule update for Python (times are America/Toronto):\nClass cancelled.", 2);
    add(tutor.id, "Welcome", 3);
    add(student.id, "My own message", 0);
    const result = await listChatChannels(db, student, { includeSchedule: true });
    const current = result.find((c) => c.courseId === course);
    expect(current).toMatchObject({
      schedule: { liveStart: null, nextStart: tables.course_classes[0].starts_at, lastEnd: null },
      hasUnreadHumanMessage: true,
      hasUnreadScheduleUpdate: true,
      unread: 3,
    });
    expect(result.map((c) => c.courseId)).not.toContain(otherCourse);
    const app = await listChatChannels(db, student, { app: true, includeSchedule: true });
    expect(app.find((c) => c.courseId === course)).not.toHaveProperty("schedule");
    await markChatRead(db, student, course);
    expect((await listChatChannels(db, student, { includeSchedule: true })).find((c) => c.courseId === course))
      .toMatchObject({ hasUnreadHumanMessage: false, hasUnreadScheduleUpdate: false });
  });
});

describe("messages", () => {
  it("returns names and course badges, never emails", async () => {
    add(tutor.id, "welcome", 5);
    add(manager.id, "hello from management", 4);
    add(student.id, "hi", 3);
    add(null, "Class starts in 10 minutes", 2);
    const data = await listChatMessages(db, student, course);
    expect(data.messages.map((item) => [item.author.name, item.author.badge, item.kind])).toEqual([
      ["Tara", "Tutor", "message"],
      ["Mona", "Management", "message"],
      ["Sam", null, "message"],
      ["YanLearn", null, "system"],
    ]);
    expect(JSON.stringify(data)).not.toContain("@example.test");
  });

  it("pages 50 at a time, newest first, with `before` for older ones", async () => {
    for (let index = 0; index < 60; index += 1) add(student.id, `m${index}`, 100 - index);
    const newest = await listChatMessages(db, student, course);
    expect(newest.messages).toHaveLength(50);
    expect(newest.hasMore).toBe(true);
    expect(newest.messages[0].body).toBe("m10");
    expect(newest.messages[49].body).toBe("m59");
    const older = await listChatMessages(db, student, course, { before: newest.messages[0].createdAt });
    expect(older.messages.map((item) => item.body)).toEqual(Array.from({ length: 10 }, (_, index) => `m${index}`));
    expect(older.hasMore).toBe(false);
  });

  it("polls with `after` for new, edited and deleted messages", async () => {
    const old = add(student.id, "old", 60);
    const edited = add(student.id, "typo", 50);
    const removed = add(classmate.id, "oops", 40);
    const first = await listChatMessages(db, student, course);
    expect((await listChatMessages(db, student, course, { after: first.cursor })).messages).toEqual([]);

    const later = new Date(Date.now() + 1000).toISOString();
    Object.assign(tables.course_chat_messages.find((row) => row.id === edited.id)!, { body: "fixed", edited_at: later });
    Object.assign(tables.course_chat_messages.find((row) => row.id === removed.id)!, { deleted_at: later });
    add(tutor.id, "new", -0.02);
    const poll = await listChatMessages(db, student, course, { after: first.cursor });
    expect(poll.messages.map((item) => [item.body, item.deleted, Boolean(item.editedAt)])).toEqual([
      ["fixed", false, true],
      ["", true, false],
      ["new", false, false],
    ]);
    expect(poll.messages.some((item) => item.id === old.id)).toBe(false);
    expect(JSON.stringify(poll)).not.toContain("oops");
  });

  it("quotes the message a reply answers, and blanks the quote once it is deleted", async () => {
    const target = add(tutor.id, "What is a loop?", 10);
    const reply = await postChatMessage(db, student, course, { body: "Repeating code", replyToId: target.id });
    expect(reply.replyTo).toEqual({ id: target.id, authorName: "Tara", preview: "What is a loop?", deleted: false });
    await deleteChatMessage(db, tutor, course, String(target.id));
    const data = await listChatMessages(db, student, course);
    expect(data.messages.find((item) => item.id === reply.id)?.replyTo).toMatchObject({ deleted: true, preview: "" });
    expect(await status(postChatMessage(db, student, course, { body: "late", replyToId: target.id }))).toBe(409);
  });
});

describe("posting", () => {
  it("saves a trimmed message, nudges live rooms and marks the channel read", async () => {
    const message = await postChatMessage(db, student, course, { body: "  hello  " });
    expect(message).toMatchObject({ body: "hello", kind: "message", author: { id: student.id, name: "Sam" } });
    expect(nudge).toHaveBeenCalledWith(course, "chat");
    expect(tables.course_chat_reads).toHaveLength(1);
  });

  it("refuses empty and oversized bodies and replies into another course", async () => {
    expect(await status(postChatMessage(db, student, course, { body: "   " }))).toBe(400);
    expect(await status(postChatMessage(db, student, course, { body: "x".repeat(2001) }))).toBe(400);
    expect(await status(postChatMessage(db, student, course, null))).toBe(400);
    const elsewhere = add(tutor.id, "other", 1, { course_id: otherCourse });
    expect(await status(postChatMessage(db, student, course, { body: "hi", replyToId: elsewhere.id }))).toBe(409);
    expect(await status(postChatMessage(db, student, course, { body: "hi", replyToId: "nope" }))).toBe(400);
  });

  it("refuses the eleventh message in ten seconds, per person", async () => {
    for (let index = 0; index < 10; index += 1) {
      await postChatMessage(db, student, course, { body: `m${index}` });
    }
    expect(await status(postChatMessage(db, student, course, { body: "one more" }))).toBe(429);
    expect(await status(postChatMessage(db, classmate, course, { body: "mine is fine" }))).toBe(200);
    for (const row of tables.course_chat_messages) {
      row.created_at = new Date(Date.now() - 11_000).toISOString();
    }
    expect(await status(postChatMessage(db, student, course, { body: "after waiting" }))).toBe(200);
  });
});

describe("editing and deleting", () => {
  it("lets only the author edit, and marks the message edited", async () => {
    const row = add(student.id, "frist", 5);
    expect(await status(editChatMessage(db, classmate, course, String(row.id), { body: "hacked" }))).toBe(403);
    expect(await status(editChatMessage(db, tutor, course, String(row.id), { body: "hacked" }))).toBe(403);
    expect(await status(editChatMessage(db, student, course, String(row.id), { body: " " }))).toBe(400);
    const edited = await editChatMessage(db, student, course, String(row.id), { body: "first" });
    expect(edited.body).toBe("first");
    expect(edited.editedAt).not.toBeNull();
    expect(nudge).toHaveBeenCalledTimes(1);
  });

  it("never edits YanBot's notices or a message in another course", async () => {
    const notice = add(null, "Reminder", 5);
    expect(await status(editChatMessage(db, tutor, course, String(notice.id), { body: "x" }))).toBe(403);
    const elsewhere = add(student.id, "other", 1, { course_id: otherCourse });
    expect(await status(editChatMessage(db, student, course, String(elsewhere.id), { body: "x" }))).toBe(404);
    expect(await status(deleteChatMessage(db, tutor, course, String(elsewhere.id)))).toBe(404);
  });

  it("soft-deletes: the author, tutors and management may, classmates may not", async () => {
    const mine = add(student.id, "secret one", 5);
    const second = add(student.id, "secret two", 4);
    const third = add(student.id, "secret three", 3);
    expect(await status(deleteChatMessage(db, classmate, course, String(mine.id)))).toBe(403);
    const gone = await deleteChatMessage(db, student, course, String(mine.id));
    expect(gone).toMatchObject({ deleted: true, body: "" });
    await deleteChatMessage(db, tutor, course, String(second.id));
    await deleteChatMessage(db, manager, course, String(third.id));
    const stored = tables.course_chat_messages;
    expect(stored.map((row) => row.deleted_by)).toEqual([student.id, tutor.id, manager.id]);
    expect(stored).toHaveLength(3);
    expect(JSON.stringify(await listChatMessages(db, classmate, course))).not.toContain("secret");
    expect(await status(editChatMessage(db, student, course, String(mine.id), { body: "back" }))).toBe(403);
  });
});

describe("channels", () => {
  it("lists a student's enrolled courses with previews and unread counts", async () => {
    add(tutor.id, "welcome", 30);
    add(student.id, "thanks", 20);
    add(classmate.id, "deleted", 10, { deleted_at: new Date().toISOString() });
    add(null, "Class in 10 minutes", 5);
    const channels = await listChatChannels(db, student);
    expect(channels.map((channel) => channel.title)).toEqual(["Python", "Finished"]);
    expect(channels[0]).toMatchObject({
      role: "student",
      unread: 2,
      lastMessage: { authorName: "YanLearn", preview: "Class in 10 minutes" },
    });
    expect(channels[1]).toMatchObject({ unread: 0, lastMessage: null });

    await markChatRead(db, student, course);
    expect((await listChatChannels(db, student))[0].unread).toBe(0);
    expect(JSON.stringify(channels)).not.toContain("@example.test");
  });

  it("gives a tutor their courses and nobody else's", async () => {
    expect((await listChatChannels(db, tutor)).map((channel) => [channel.title, channel.role])).toEqual([["Python", "tutor"]]);
    expect(await listChatChannels(db, outsider)).toEqual([]);
    expect(await status(listChatChannels(db, null))).toBe(401);
  });

  it("leaves an unlisted course to its students in the app, and shows it to staff on the website", async () => {
    tables.courses.find((row) => row.id === course)!.unlisted = true;
    expect((await listChatChannels(db, tutor, { app: true })).map((channel) => channel.title)).toEqual([]);
    expect((await listChatChannels(db, manager, { app: true })).map((channel) => channel.title)).toEqual(["Algebra"]);
    expect((await listChatChannels(db, student, { app: true })).map((channel) => channel.title)).toContain("Python");
    expect((await listChatChannels(db, tutor)).map((channel) => channel.title)).toEqual(["Python"]);
  });

  it("gives management every course with a recent or coming class, not finished ones", async () => {
    tables.courses.push({ id: uuid(4), title: "Deleted", created_by: uuid(20), co_tutor_id: null, deleted_at: "2026-11-01T00:00:00Z" });
    tables.course_classes.push({ id: "c4", course_id: uuid(4), starts_at: new Date().toISOString(), duration_hours: 1 });
    const channels = await listChatChannels(db, manager);
    expect(channels.map((channel) => [channel.title, channel.role])).toEqual([
      ["Algebra", "management"],
      ["Python", "management"],
    ]);
  });
});

describe("private messages", () => {
  const secret = "private words";
  const send = () => postChatMessage(db, student, course, { body: secret, private: true });

  it("reach the tutor and their sender, and nobody else by any route", async () => {
    const sent = await send();
    expect(sent.privateWith).toEqual({ id: student.id, name: "Sam" });
    const cursor = new Date(Date.now() - 60_000).toISOString();
    for (const user of [student, tutor]) {
      expect(JSON.stringify(await listChatMessages(db, user, course))).toContain(secret);
      expect(JSON.stringify(await listChatChannels(db, user))).toContain(secret);
    }
    expect((await listChatChannels(db, tutor))[0].unread).toBe(1);
    for (const user of [classmate, manager]) {
      expect((await listChatMessages(db, user, course)).messages).toEqual([]);
      expect((await listChatMessages(db, user, course, { after: cursor })).messages).toEqual([]);
      const channel = (await listChatChannels(db, user, { includeSchedule: true })).find((item) => item.courseId === course);
      expect(channel).toMatchObject({ unread: 0, lastMessage: null, hasUnreadHumanMessage: false });
      expect(await status(postChatMessage(db, user, course, { body: "hm", replyToId: sent.id }))).toBe(409);
      expect(await status(editChatMessage(db, user, course, sent.id, { body: "x" }))).toBe(404);
      expect(await status(deleteChatMessage(db, user, course, sent.id))).toBe(404);
      expect(await status(reportChatMessage(db, user, course, sent.id, { reason: "x" }))).toBe(404);
    }
  });

  it("are answered privately, to the same student", async () => {
    const sent = await send();
    const answer = await postChatMessage(db, tutor, course, { body: "only for Sam", replyToId: sent.id });
    expect(answer.privateWith?.id).toBe(student.id);
    expect(JSON.stringify(await listChatMessages(db, student, course))).toContain("only for Sam");
    expect(JSON.stringify(await listChatMessages(db, classmate, course))).not.toContain("only for Sam");
    expect(await status(postChatMessage(db, tutor, course, { body: "to whom?", private: true }))).toBe(400);
  });

  it("stay private when edited, and can be deleted by their author", async () => {
    const sent = await send();
    expect((await editChatMessage(db, student, course, sent.id, { body: "fixed" })).privateWith?.id).toBe(student.id);
    expect((await listChatMessages(db, classmate, course)).messages).toEqual([]);
    expect((await deleteChatMessage(db, student, course, sent.id)).deleted).toBe(true);
  });

  it("can be written with the command, which is never posted to the class", async () => {
    const sent = await postChatMessage(db, student, course, { body: " /Private  can I retake it?" });
    expect(sent).toMatchObject({ body: "can I retake it?", privateWith: { id: student.id } });
    expect(await status(postChatMessage(db, student, course, { body: "/private" }))).toBe(400);
    expect(await status(postChatMessage(db, tutor, course, { body: "/private hello" }))).toBe(400);
    expect((await listChatMessages(db, classmate, course)).messages).toEqual([]);
    expect((await postChatMessage(db, student, course, { body: "see src/private now" })).privateWith).toBeUndefined();
  });
});
