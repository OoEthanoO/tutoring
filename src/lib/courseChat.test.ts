import { describe, expect, it } from "vitest";
import {
  canDeleteChatMessage,
  canEditChatMessage,
  chatMaxLength,
  chatPreview,
  chatTextParts,
  chatUnreadCap,
  countUnread,
  groupChatMessages,
  mergeChatMessages,
  olderCursor,
  parseChatCursor,
  pollSince,
  unreadLabel,
  validateChatBody,
  type ChatMessage,
} from "./courseChat";

const message = (id: string, createdAt: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  kind: "message",
  body: `body ${id}`,
  author: { id: "ann", name: "Ann", badge: null },
  replyTo: null,
  createdAt,
  editedAt: null,
  deleted: false,
  ...extra,
});

describe("validateChatBody", () => {
  it("trims and accepts 1 to 2000 characters", () => {
    expect(validateChatBody("  hi \r\n there  ")).toEqual({ ok: true, body: "hi \n there" });
    expect(validateChatBody("x".repeat(chatMaxLength))).toMatchObject({ ok: true });
    expect(validateChatBody(` ${"x".repeat(chatMaxLength)} `)).toMatchObject({ ok: true });
  });
  it("refuses empty, too long and non-text bodies", () => {
    expect(validateChatBody("   \n ").ok).toBe(false);
    expect(validateChatBody("x".repeat(chatMaxLength + 1)).ok).toBe(false);
    expect(validateChatBody(undefined).ok).toBe(false);
    expect(validateChatBody({ body: "hi" }).ok).toBe(false);
  });
});

describe("who may change a message", () => {
  const own = { kind: "message", authorId: "ann", deleted: false };
  it("lets only the author edit an ordinary, undeleted message", () => {
    expect(canEditChatMessage(own, "ann")).toBe(true);
    expect(canEditChatMessage(own, "ben")).toBe(false);
    expect(canEditChatMessage({ ...own, deleted: true }, "ann")).toBe(false);
    expect(canEditChatMessage({ ...own, kind: "system" }, "ann")).toBe(false);
    expect(canEditChatMessage({ kind: "message", authorId: null, deleted: false }, "")).toBe(false);
  });
  it("lets the author, tutors and management delete", () => {
    expect(canDeleteChatMessage(own, { id: "ann", role: "student" })).toBe(true);
    expect(canDeleteChatMessage(own, { id: "ben", role: "student" })).toBe(false);
    expect(canDeleteChatMessage(own, { id: "ben", role: "tutor" })).toBe(true);
    expect(canDeleteChatMessage(own, { id: "ben", role: "management" })).toBe(true);
    expect(canDeleteChatMessage({ ...own, deleted: true }, { id: "ben", role: "tutor" })).toBe(false);
  });
  it("keeps YanBot's notices out of students' reach", () => {
    const notice = { kind: "system", authorId: null, deleted: false };
    expect(canDeleteChatMessage(notice, { id: "ann", role: "student" })).toBe(false);
    expect(canDeleteChatMessage(notice, { id: "ann", role: "tutor" })).toBe(true);
  });
});

describe("countUnread", () => {
  const rows = [
    { author_id: "ben", created_at: "2026-11-28T10:00:00Z" },
    { author_id: "ann", created_at: "2026-11-28T10:01:00Z" },
    { author_id: null, created_at: "2026-11-28T10:02:00Z" },
    { author_id: "ben", created_at: "2026-11-28T10:03:00Z", deleted_at: "2026-11-28T10:04:00Z" },
  ];
  it("counts other people's undeleted messages after the last visit", () => {
    expect(countUnread(rows, "2026-11-28T09:00:00Z", "ann")).toBe(2);
    expect(countUnread(rows, "2026-11-28T10:00:00Z", "ann")).toBe(1);
    expect(countUnread(rows, "2026-11-28T10:02:00+00:00", "ann")).toBe(0);
  });
  it("counts everything from others when there was never a visit", () => {
    expect(countUnread(rows, null, "ann")).toBe(2);
    expect(countUnread(rows, null, "cat")).toBe(3);
  });
  it("stops at the cap", () => {
    const many = Array.from({ length: 300 }, () => ({ author_id: "ben", created_at: "2026-11-28T10:00:00Z" }));
    expect(countUnread(many, null, "ann")).toBe(chatUnreadCap);
    expect(unreadLabel(chatUnreadCap)).toBe("99+");
    expect(unreadLabel(3)).toBe("3");
  });
});

describe("cursors", () => {
  it("accepts timestamps as the database and the server write them", () => {
    expect(parseChatCursor("2026-11-28T10:00:00.123456+00:00")).toBe("2026-11-28T10:00:00.123456+00:00");
    expect(parseChatCursor("2026-11-28T10:00:00.123Z")).toBe("2026-11-28T10:00:00.123Z");
  });
  it("refuses anything else", () => {
    for (const bad of [null, "", "yesterday", "2026-11-28", '2026-11-28T10:00:00Z",id.neq."', "2026-13-45T99:00:00Z"]) {
      expect(parseChatCursor(bad)).toBeNull();
    }
  });
  it("re-reads a little before the poll cursor", () => {
    expect(pollSince("2026-11-28T10:00:10.000Z", 5000)).toBe("2026-11-28T10:00:05.000Z");
  });
  it("pages older from the oldest message on screen", () => {
    expect(olderCursor([])).toBeNull();
    expect(olderCursor([message("a", "2026-11-28T10:00:00Z"), message("b", "2026-11-28T10:01:00Z")])).toBe("2026-11-28T10:00:00Z");
  });
});

describe("mergeChatMessages", () => {
  const a = message("a", "2026-11-28T10:00:00Z");
  const b = message("b", "2026-11-28T10:01:00Z");
  it("returns the same list when nothing changed", () => {
    const current = [a, b];
    expect(mergeChatMessages(current, [])).toBe(current);
    expect(mergeChatMessages(current, [{ ...b }])).toBe(current);
  });
  it("adds new messages in time order and replaces edited ones", () => {
    const c = message("c", "2026-11-28T10:00:30Z");
    const edited = { ...a, body: "changed", editedAt: "2026-11-28T10:05:00Z" };
    expect(mergeChatMessages([a, b], [c, edited]).map((item) => [item.id, item.body])).toEqual([
      ["a", "changed"],
      ["c", "body c"],
      ["b", "body b"],
    ]);
  });
  it("leaves changes above the loaded window to the older page", () => {
    const old = message("old", "2026-11-28T09:00:00Z", { deleted: true, body: "" });
    expect(mergeChatMessages([a, b], [old], true)).toEqual([a, b]);
    expect(mergeChatMessages([a, b], [old], false).map((item) => item.id)).toEqual(["old", "a", "b"]);
  });
  it("updates the quote on replies when their target is deleted or edited", () => {
    const reply = message("r", "2026-11-28T10:02:00Z", {
      replyTo: { id: "a", authorName: "Ann", preview: "body a", deleted: false },
    });
    const gone = mergeChatMessages([a, reply], [{ ...a, body: "", deleted: true }]);
    expect(gone[1].replyTo).toMatchObject({ deleted: true, preview: "" });
    const edited = mergeChatMessages([a, reply], [{ ...a, body: "new text", editedAt: "2026-11-28T10:03:00Z" }]);
    expect(edited[1].replyTo).toMatchObject({ deleted: false, preview: "new text" });
  });
});

describe("groupChatMessages", () => {
  // Local-time strings, so the day split does not depend on the machine's time zone.
  const at = (day: number, hour: number, minute: number) => new Date(2026, 10, day, hour, minute).toISOString();
  it("groups by day, then by consecutive author", () => {
    const ben = { id: "ben", name: "Ben", badge: null };
    const groups = groupChatMessages([
      message("1", at(27, 9, 0)),
      message("2", at(27, 9, 1)),
      message("3", at(27, 9, 2), { author: ben }),
      message("4", at(27, 9, 3)),
      message("5", at(28, 9, 0)),
    ]);
    expect(groups.map((group) => group.runs.map((run) => run.messages.map((item) => item.id)))).toEqual([
      [["1", "2"], ["3"], ["4"]],
      [["5"]],
    ]);
    expect(groups[0].day).toBe("2026-11-27");
  });
  it("starts a new run after a pause, for a reply and for a system notice", () => {
    const bot = { id: null, name: "YanBot", badge: "YanBot" as const };
    const groups = groupChatMessages([
      message("1", at(27, 9, 0)),
      message("2", at(27, 9, 10)),
      message("3", at(27, 9, 11), { replyTo: { id: "1", authorName: "Ann", preview: "x", deleted: false } }),
      message("4", at(27, 9, 12), { kind: "system", author: bot }),
      message("5", at(27, 9, 13), { kind: "system", author: bot }),
      message("6", at(27, 9, 14)),
    ]);
    expect(groups[0].runs.map((run) => run.messages.length)).toEqual([1, 1, 1, 1, 1, 1]);
  });
});

describe("message text", () => {
  it("marks http and https addresses as links and leaves the rest as text", () => {
    expect(chatTextParts("see https://example.com/a_b?x=1, then (http://example.org).")).toEqual([
      { type: "text", text: "see " },
      { type: "link", text: "https://example.com/a_b?x=1", href: "https://example.com/a_b?x=1" },
      { type: "text", text: ", then (" },
      { type: "link", text: "http://example.org", href: "http://example.org" },
      { type: "text", text: ")." },
    ]);
  });
  it("never links other schemes or markup", () => {
    const body = '<img src=x onerror=alert(1)> javascript:alert(1) [x](javascript:alert(1)) my_var_name';
    expect(chatTextParts(body)).toEqual([{ type: "text", text: body }]);
  });
  it("shortens a preview to one line", () => {
    expect(chatPreview("a\n\n  b")).toBe("a b");
    expect(chatPreview("x".repeat(200)).length).toBe(120);
    expect(chatPreview("x".repeat(200)).endsWith("…")).toBe(true);
  });
});
