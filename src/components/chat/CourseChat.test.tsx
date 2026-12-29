// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChatMessage, ChatViewer } from "@/lib/courseChat";
import CourseChat from "./CourseChat";

const courseId = "11111111-1111-4111-8111-111111111111";
let root: Root, container: HTMLDivElement;
let viewer: ChatViewer;
let store: ChatMessage[];
let calls: { method: string; url: string; body: unknown }[];
let activity: number;

const at = (minute: number) => new Date(2026, 10, 28, 9, minute).toISOString();
const message = (id: string, minute: number, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  kind: "message",
  body: `body ${id}`,
  author: { id: "tutor", name: "Tara Tutor", badge: "Tutor" },
  replyTo: null,
  createdAt: at(minute),
  editedAt: null,
  deleted: false,
  ...extra,
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  viewer = { id: "me", role: "student" };
  activity = 0;
  calls = [];
  store = [
    message("m1", 0),
    message("m2", 1, { body: "see https://example.com/page <b>bold</b>" }),
    message("m3", 2, { author: { id: "me", name: "Sam Student", badge: null }, body: "my own" }),
    message("bot", 3, { kind: "system", author: { id: null, name: "YanLearn", badge: null }, body: "Class starts soon" }),
  ];
  vi.stubGlobal("confirm", vi.fn(() => true));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ method, url, body });
      const reply = { course: { id: courseId, title: "Python" }, viewer, hasMore: false, cursor: new Date().toISOString(), lastReadAt: null };
      if (method === "GET") {
        const after = new URL(url, "https://learn.example").searchParams.get("after");
        return Response.json({ ...reply, messages: after ? store.filter((item) => item.id.startsWith("late")) : store });
      }
      if (url.endsWith("/read")) return Response.json({ lastReadAt: new Date().toISOString() });
      if (method === "POST") {
        if (body.body === "fail") return Response.json({ error: "You are sending messages too quickly." }, { status: 429 });
        const sent = message(`sent${calls.length}`, 10, { author: { id: "me", name: "Sam Student", badge: null }, body: body.body });
        store = [...store, sent];
        return Response.json({ message: sent }, { status: 201 });
      }
      const id = url.split("/").pop()!;
      const target = store.find((item) => item.id === id)!;
      const changed = method === "DELETE" ? { ...target, body: "", deleted: true } : { ...target, body: body.body, editedAt: at(20) };
      return Response.json({ message: changed });
    })
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const mount = (variant: "page" | "panel" = "page") =>
  act(async () => root.render(<CourseChat courseId={courseId} variant={variant} onActivity={() => (activity += 1)} />));
const row = (id: string) => container.querySelector<HTMLElement>(`[data-message-id="${id}"]`)!;
const button = (scope: ParentNode, label: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent?.trim() === label);
const composer = () => container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')!;
const type = (field: HTMLTextAreaElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const press = (field: HTMLTextAreaElement, key: string, shiftKey = false) =>
  act(async () => {
    field.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true }));
  });

it("shows messages grouped by author, with badges, links as links and markup as text", async () => {
  await mount();
  expect(container.textContent).toContain("Tara Tutor");
  // m1 and m2 share one header.
  expect(container.textContent!.split("Tara Tutor")).toHaveLength(2);
  const link = row("m2").querySelector("a")!;
  expect(link.getAttribute("href")).toBe("https://example.com/page");
  expect(link.getAttribute("rel")).toContain("noopener");
  expect(row("m2").querySelector("b")).toBeNull();
  expect(row("m2").textContent).toContain("<b>bold</b>");
  // An automatic notice shows its text and time, never the bot's name.
  expect(row("bot").textContent).toContain("Class starts soon");
  expect(container.textContent).not.toMatch(/YanBot|YanLearn/);
  expect(calls.some((call) => call.url.endsWith("/read"))).toBe(true);
});

it("leaves the bot's name out of a reply to a notice", async () => {
  store.push(message("m4", 4, { replyTo: { id: "bot", authorName: "YanLearn", preview: "Class starts soon", deleted: false } }));
  await mount();
  expect(row("m4").textContent).toContain("Class starts soon");
  await act(async () => button(row("bot"), "Reply")!.click());
  expect(container.textContent).toContain("Replying to: Class starts soon");
  expect(container.textContent).not.toMatch(/YanBot|YanLearn/);
});

it("offers edit and delete only where the rules allow", async () => {
  await mount();
  expect(button(row("m3"), "Edit")).toBeDefined();
  expect(button(row("m3"), "Delete")).toBeDefined();
  expect(button(row("m1"), "Reply")).toBeDefined();
  expect(button(row("m1"), "Edit")).toBeUndefined();
  expect(button(row("m1"), "Delete")).toBeUndefined();
  expect(button(row("bot"), "Delete")).toBeUndefined();
});

it("lets a tutor delete anyone's message, YanBot's included", async () => {
  viewer = { id: "tutor", role: "tutor" };
  await mount();
  expect(button(row("m3"), "Edit")).toBeUndefined();
  await act(async () => button(row("m3"), "Delete")!.click());
  expect(calls.at(-1)).toMatchObject({ method: "DELETE", url: `/api/chat/${courseId}/messages/m3` });
  expect(container.querySelector('[data-message-id="m3"]')).toBeNull();
  expect(button(row("bot"), "Delete")).toBeDefined();
});

it("sends on Enter, keeps Shift+Enter for a new line, and quotes a reply", async () => {
  await mount();
  await act(async () => button(row("m1"), "Reply")!.click());
  expect(container.textContent).toContain("Replying to Tara Tutor");
  await type(composer(), "hello there");
  await press(composer(), "Enter", true);
  expect(calls.filter((call) => call.method === "POST" && call.url.endsWith("/messages"))).toHaveLength(0);
  await press(composer(), "Enter");
  const post = calls.find((call) => call.method === "POST" && call.url.endsWith("/messages"))!;
  expect(post.body).toEqual({ body: "hello there", replyToId: "m1" });
  expect(composer().value).toBe("");
  expect(container.textContent).toContain("hello there");
  expect(container.textContent).not.toContain("Replying to");
});

it("keeps the draft and says why when a message is refused", async () => {
  await mount();
  await type(composer(), "fail");
  await press(composer(), "Enter");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("too quickly");
  expect(composer().value).toBe("fail");
});

it("counts down near the limit and blocks sending past it", async () => {
  await mount();
  await type(composer(), "x".repeat(1990));
  expect(container.textContent).toContain("10 left");
  await type(composer(), "x".repeat(2003));
  expect(container.textContent).toContain("3 over the limit");
  expect(button(container, "Send")!.disabled).toBe(true);
});

it("edits an own message in place and marks it edited", async () => {
  await mount();
  await act(async () => button(row("m3"), "Edit")!.click());
  const field = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit message"]')!;
  await type(field, "my own, fixed");
  await press(field, "Enter");
  expect(calls.at(-1)).toMatchObject({ method: "PATCH", body: { body: "my own, fixed" } });
  expect(row("m3").textContent).toContain("my own, fixed");
  expect(row("m3").textContent).toContain("(edited)");
});

it("picks up new messages on the poll and on the refresh event", async () => {
  await mount();
  store = [...store, message("late1", 30, { body: "polled in" })];
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3100);
  });
  expect(container.textContent).toContain("polled in");
  expect(activity).toBe(1);

  store = [...store, message("late2", 31, { body: "pushed in" })];
  await act(async () => {
    window.dispatchEvent(new CustomEvent("yl-chat-refresh", { detail: { courseId: "another-course" } }));
    await Promise.resolve();
  });
  expect(container.textContent).not.toContain("pushed in");
  await act(async () => {
    window.dispatchEvent(new CustomEvent("yl-chat-refresh", { detail: { courseId } }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(container.textContent).toContain("pushed in");
});

it("renders the narrow panel for the class room", async () => {
  await mount("panel");
  expect(container.querySelector("section")!.className).toContain("w-80");
});

it("says so when the viewer has no access", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "You do not have access to this course's chat." }, { status: 403 })));
  await mount();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("do not have access");
  expect(container.querySelector("textarea")).toBeNull();
});

const posts = () => calls.filter((call) => call.method === "POST" && call.url.endsWith("/messages")).map((call) => call.body);

it("sends to the tutor alone when the student switches to it", async () => {
  await mount();
  expect(button(container, "Everyone")!.getAttribute("aria-pressed")).toBe("true");
  await act(async () => button(container, "Tutor only")!.click());
  expect(container.textContent).toContain("only you and the course's tutor");
  await type(composer(), "a question");
  await press(composer(), "Enter");
  expect(posts()).toEqual([{ body: "a question", replyToId: null, private: true }]);
});

it("offers the command only once / is typed, and sends what follows it privately", async () => {
  await mount();
  expect(container.innerHTML).not.toContain("/private");
  await type(composer(), "/");
  expect(container.textContent).toContain("/private");
  await press(composer(), "Enter");
  expect(posts()).toEqual([]);
  expect(composer().value).toBe("/private ");
  await press(composer(), "Enter");
  expect(posts()).toEqual([]);
  await type(composer(), "/private am I late?");
  await press(composer(), "Enter");
  expect(posts()).toEqual([{ body: "am I late?", replyToId: null, private: true }]);
});

it("marks a private message, and has the tutor answer it privately", async () => {
  viewer = { id: "tutor", role: "tutor" };
  store.push(message("p1", 4, { author: { id: "sam", name: "Sam", badge: null }, privateWith: { id: "sam", name: "Sam" } }));
  await mount();
  expect(container.textContent).toContain("Private with Sam");
  expect(button(container, "Tutor only")).toBeUndefined();
  await type(composer(), "/");
  expect(container.textContent).not.toContain("/private");
  await act(async () => button(row("p1"), "Reply")!.click());
  expect(container.textContent).toContain("only Sam and the course's tutor");
  await type(composer(), "of course");
  await press(composer(), "Enter");
  expect(posts()).toEqual([{ body: "of course", replyToId: "p1", private: true }]);
});
