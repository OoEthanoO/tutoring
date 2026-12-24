import { describe, expect, it } from "vitest";
import {
  chatPushPayload,
  chatPushRecipients,
  isDeadTokenResponse,
  pushPreview,
  readDeviceToken,
  readPushEnvironment,
} from "@/lib/chatPush";

describe("chatPushRecipients", () => {
  it("is every member once, minus the author and whoever blocked them", () => {
    expect(
      chatPushRecipients({ memberIds: ["tutor", null, "a", "b", "a", "author"], authorId: "author", blockedAuthorBy: new Set(["b"]) })
    ).toEqual(["tutor", "a"]);
  });
  it("sends YanBot's messages to everyone", () => {
    expect(chatPushRecipients({ memberIds: ["tutor", "a"], authorId: null, blockedAuthorBy: new Set() })).toEqual(["tutor", "a"]);
  });
});

describe("pushPreview", () => {
  it("keeps short text and folds whitespace", () => {
    expect(pushPreview("hi\n\n there")).toBe("hi there");
  });
  it("cuts long text at a word", () => {
    const text = pushPreview("word ".repeat(100));
    expect(text.length).toBeLessThanOrEqual(180);
    expect(text.endsWith("word…")).toBe(true);
  });
});

describe("chatPushPayload", () => {
  it("titles with the course, groups by course and carries the ids", () => {
    expect(
      chatPushPayload({ courseId: "c1", courseTitle: "Grade 9 Math", messageId: "m1", authorName: "Sam", body: "See you" })
    ).toEqual({
      aps: { alert: { title: "Grade 9 Math", body: "Sam: See you" }, sound: "default", "thread-id": "chat-c1" },
      courseId: "c1",
      messageId: "m1",
    });
  });
  it("sends an automatic notice without a name", () => {
    const payload = chatPushPayload({ courseId: "c1", courseTitle: "Grade 9 Math", messageId: "m1", authorName: null, body: "Class starts soon" });
    expect(payload.aps.alert.body).toBe("Class starts soon");
  });
});

describe("device tokens", () => {
  it("accepts hex tokens and lowercases them", () => {
    expect(readDeviceToken(" AB".padEnd(65, "c"))).toBe("ab".padEnd(64, "c"));
    expect(readDeviceToken("not-a-token")).toBeNull();
    expect(readDeviceToken(42)).toBeNull();
  });
  it("defaults to the production service", () => {
    expect(readPushEnvironment("sandbox")).toBe("sandbox");
    expect(readPushEnvironment("anything")).toBe("production");
  });
  it("forgets tokens Apple says are gone", () => {
    expect(isDeadTokenResponse(410, "Unregistered")).toBe(true);
    expect(isDeadTokenResponse(400, "BadDeviceToken")).toBe(true);
    expect(isDeadTokenResponse(400, "PayloadTooLarge")).toBe(false);
    expect(isDeadTokenResponse(429, "TooManyRequests")).toBe(false);
  });
});
