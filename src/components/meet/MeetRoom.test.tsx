// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MeetRoom from "./MeetRoom";

vi.mock("@/components/MeetingExercises", () => ({ default: () => <textarea aria-label="Exercise editor" /> }));
vi.mock("@/components/chat/CourseChat", () => ({ default: () => <textarea aria-label="Chat editor" /> }));
vi.mock("@/components/meet/roomMedia", () => ({
  useRoomMedia: () => ({ people: [], screens: [], cameras: [], audio: [] }),
  RoomAudio: () => null,
  Stage: () => null,
}));
vi.mock("@/components/meet/useBoard", () => ({
  useBoard: () => ({ state: { isOpen: false }, pageStrokes: [], liveStrokes: new Map() }),
}));
const pause = vi.hoisted(() => ({ paused: false, changing: false, toggle: vi.fn(async () => undefined) }));
vi.mock("@/components/meet/sharePause", () => ({ useSharePause: () => pause }));
const live = vi.hoisted(() => ({ refresh: null as null | (() => Promise<void>) }));
vi.mock("@/lib/useLiveRefresh", () => ({
  useLiveRefresh: (refresh: () => Promise<void>) => { live.refresh = refresh; },
}));
const sharing = vi.hoisted(() => ({
  isScreenShareEnabled: false,
  permissions: undefined as undefined | { canPublish: boolean },
}));
vi.mock("livekit-client", () => ({
  Room: class {
    localParticipant = sharing;
    on() {}
    connect = async () => undefined;
    disconnect = async () => undefined;
  },
  RoomEvent: { DataReceived: "data", Disconnected: "disconnect" },
}));

let chat: { messages: { id: string; kind: string; author: { id: string }; createdAt: string; deleted: boolean }[]; lastReadAt: string };
let container: HTMLDivElement, root: Root;
let fixture: { staff: boolean; currentExerciseId: string | null; recording?: boolean; recordingStartsAt?: string | null; classroomCode?: string | null };
const buttons = () => Array.from(container.querySelectorAll("button"));
const button = (name: string) => buttons().find((el) => (el.getAttribute("aria-label") || el.textContent?.trim()) === name);
const click = (name: string) => act(async () => {
  const found = button(name);
  expect(found, name).toBeDefined();
  found!.click();
});
const refresh = () => act(async () => { await live.refresh?.(); });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture = { staff: true, currentExerciseId: null };
  chat = { messages: [], lastReadAt: "2026-12-20T20:00:00Z" };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url.startsWith("/api/chat/")
    ? { viewer: { id: "me" }, cursor: "2026-12-20T20:00:00Z", ...chat }
    : url.includes("/token")
    ? { url: "wss://rooms.example.test", token: "mock", roomKey: "main" }
    : { window: "open", courseId: "python", courseTitle: "Intermediate Python", classTitle: "Tuples",
        startsAt: "2026-12-20T20:00:00Z", roomKey: "main", ...fixture })));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  sharing.isScreenShareEnabled = false;
  sharing.permissions = undefined;
  pause.paused = false;
  vi.useRealTimers();
});
async function join(isWide: boolean) {
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: isWide, media: query })));
  await act(async () => root.render(<MeetRoom classId="class-1" />));
  const joinButton = buttons().find((el) => /join/i.test(el.textContent ?? ""));
  expect(joinButton).toBeDefined();
  await act(async () => { joinButton!.click(); });
}

it("keeps narrow-screen chat in flow without covering call controls", async () => {
  await join(false);
  expect(container.querySelector("aside")).toBeNull();
  const footer = container.querySelector("footer")!;
  const controls = [...footer.querySelectorAll("button")].map((el) => el.textContent);
  await click("Chat");
  const aside = container.querySelector("aside")!;
  expect(aside.parentElement?.nextElementSibling).toBe(footer);
  expect(aside.className).not.toMatch(/(^|[: ])absolute(\s|$)/);
  expect(aside.parentElement?.className).toContain("flex-col");
  expect(footer.className).toContain("shrink-0");
  expect([...footer.querySelectorAll("button")].map((el) => el.textContent)).toEqual(controls);
});

it("tells staff when recording will start, then whether it has", async () => {
  fixture.recordingStartsAt = "2026-12-20T19:55:00Z";
  await join(false);
  const header = () => container.querySelector("header")!.textContent;
  expect(header()).toContain("Recording starts at");
  expect(header()).toContain(":55");
  expect(header()).not.toContain("Not recording yet");
  fixture.recordingStartsAt = null;
  await refresh();
  expect(header()).toContain("Not recording yet");
  fixture.recording = true;
  await refresh();
  expect(header()).toContain("● Recording");
  expect(header()).not.toContain("Recording starts at");
});

it("keeps asking from a hidden staff tab only until the class is recording", async () => {
  vi.useFakeTimers();
  await join(false);
  const asked = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes("/state")).length;
  const wait = () => act(async () => { await vi.advanceTimersByTimeAsync(15000); });
  let before = asked();
  await wait();
  expect(asked()).toBe(before); // On screen, useLiveRefresh does it.
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  await wait();
  expect(asked()).toBe(before + 1);
  fixture.recording = true;
  await wait();
  before = asked();
  await wait();
  await wait();
  expect(asked()).toBe(before);
});

it("does not keep asking from a student's hidden tab", async () => {
  vi.useFakeTimers();
  fixture.staff = false;
  await join(false);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  const asked = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes("/state")).length;
  const before = asked();
  await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
  expect(asked()).toBe(before);
});

it("retains unsent code and the same editor node when switching panels", async () => {
  await join(true);
  expect(container.querySelector("[aria-label='Chat editor']")).not.toBeNull();
  expect(container.querySelector("[aria-label='Exercise editor']")).toBeNull();
  await click("Class exercises");
  const editor = container.querySelector<HTMLTextAreaElement>("[aria-label='Exercise editor']")!;
  editor.value = "print('a tuple')";
  await click("Expand editor");
  expect(container.querySelector("main")?.classList.contains("hidden")).toBe(true);
  expect(container.querySelector("footer")?.classList.contains("hidden")).toBe(false);
  await click("Show class");
  await click("Chat");
  expect(editor.closest("aside")?.classList.contains("hidden")).toBe(true);
  await click("Class exercises");
  expect(container.querySelector("[aria-label='Exercise editor']")).toBe(editor);
  expect(editor.value).toBe("print('a tuple')");
});

it("opens a new student exercise once and notifies without replacing another panel", async () => {
  fixture.staff = false;
  await join(false);
  fixture.currentExerciseId = "exercise-1";
  await refresh();
  expect(button("Class exercises")?.getAttribute("aria-expanded")).toBe("true");
  const panel = container.querySelector("#meeting-exercises-panel")!;
  expect(panel.classList.contains("lg:w-[70%]")).toBe(true);
  await click("Expand editor");
  expect(panel.classList.contains("w-full")).toBe(true);
  expect(container.querySelector("footer")?.classList.contains("hidden")).toBe(false);
  await click("Show class");
  expect(container.querySelector("main")?.classList.contains("hidden")).toBe(false);
  await click("Close panel");
  await refresh();
  expect(button("Class exercises")?.getAttribute("aria-expanded")).toBe("false");
  await click("Chat");
  fixture.currentExerciseId = "exercise-2";
  await refresh();
  expect(button("Chat")?.getAttribute("aria-expanded")).toBe("true");
  expect(button("Class exercises")?.textContent).toContain("New exercise");
  await click("Class exercises");
  expect(button("Class exercises")?.textContent).not.toContain("New exercise");
});

it("counts new chat messages on the Chat button while another panel is open", async () => {
  await join(false);
  await click("Class exercises");
  const badge = () => button("Chat")?.textContent;
  const said = (id: string, author: string, minute: string, kind = "message") =>
    ({ id, kind, author: { id: author }, createdAt: `2026-12-20T20:${minute}:00Z`, deleted: false });
  const nudge = () => act(async () => { window.dispatchEvent(new CustomEvent("yl-chat-refresh", { detail: { courseId: "python" } })); });
  expect(badge()).toBe("Chat");
  chat.messages = [said("a", "ann", "01"), said("b", "me", "02"), said("c", "bot", "03", "system"), said("d", "bo", "04")];
  await nudge();
  expect(badge()).toBe("Chat2");
  expect(button("Class exercises")?.getAttribute("aria-expanded")).toBe("true");
  await click("Chat");
  expect(badge()).toBe("Chat");
  chat.lastReadAt = "2026-12-20T20:05:00Z";
  await act(async () => { window.dispatchEvent(new CustomEvent("yl-chat-unread")); });
  await click("Class exercises");
  expect(badge()).toBe("Chat");
});

it("offers staff a pause only while they share, and says when it is paused", async () => {
  await join(true);
  expect(button("Pause sharing")).toBeUndefined();
  sharing.isScreenShareEnabled = true;
  await refresh();
  await click("Pause sharing");
  expect(pause.toggle).toHaveBeenCalledTimes(1);
  pause.paused = true;
  await click("People (0)");
  expect(button("Resume sharing")).toBeDefined();
  expect(button("Stop sharing")).toBeDefined();
  expect(container.querySelector("header")?.textContent).toContain("Sharing paused");
});

it("shows a microphone level only to people who may speak", async () => {
  fixture.staff = false;
  await join(false);
  const meter = () => container.querySelector("footer [role='meter']");
  expect(meter()?.getAttribute("aria-valuenow")).toBe("0");
  sharing.permissions = { canPublish: false };
  await refresh();
  expect(meter()).toBeNull();
});

it("shows students the Google Classroom code, and nothing while there is none", async () => {
  fixture.staff = false;
  await join(false);
  const header = () => container.querySelector("header")!.textContent;
  expect(header()).not.toContain("Google Classroom");
  fixture.classroomCode = "abc123x";
  await refresh();
  expect(header()).toContain("Google Classroom code: abc123x");
  expect(button("Copy code")).toBeDefined();
  expect(button("Edit code")).toBeUndefined();
});

it("lets staff set the Google Classroom code during class", async () => {
  await join(false);
  await click("Add Google Classroom code");
  const input = container.querySelector<HTMLInputElement>("[aria-label='Google Classroom code']")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "abc123x");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const answer = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation(async (url, init) =>
    String(url).endsWith("/classroom-code") ? Response.json(JSON.parse(String(init?.body))) : answer(url, init));
  await click("Save");
  expect(vi.mocked(fetch)).toHaveBeenCalledWith("/api/courses/python/classroom-code", expect.objectContaining({ body: '{"code":"abc123x"}' }));
  expect(container.querySelector("header")!.textContent).toContain("Google Classroom code: abc123x");
  expect(button("Edit code")).toBeDefined();
});
