// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PracticeRoom from "./PracticeRoom";

vi.mock("@/components/PracticeExercises", () => ({ default: () => <textarea aria-label="Mock exercise editor" /> }));
vi.mock("@/components/meet/roomMedia", () => ({
  useRoomMedia: () => ({ people: [], screens: [], cameras: [], audio: [] }),
  RoomAudio: ({ silent }: { silent?: boolean }) => <div data-silent={String(Boolean(silent))} />,
  Stage: ({ ink, showScreenDimensions }: { ink?: object; showScreenDimensions?: boolean }) =>
    <div data-ink={String(Boolean(ink))} data-resolution={String(Boolean(showScreenDimensions))} />,
}));
vi.mock("@/components/meet/useScreenShareInk", () => ({ useScreenShareInk: () => ({}) }));
const audio = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("livekit-client", () => ({
  Room: class {
    localParticipant = { getTrackPublication: () => undefined };
    remoteParticipants = new Map();
    on() {}
    removeAllListeners() {}
    disconnect = async () => undefined;
    connect = async () => undefined;
    startAudio = audio;
  },
  RoomEvent: { Disconnected: "disconnect" },
  Track: { Source: { Microphone: "microphone" } },
}));

let container: HTMLDivElement, root: Root;
const fetchMock = vi.fn<typeof fetch>(async () => Response.json({ url: "wss://test.example.test", token: "fake" }));
const click = (name: string) => act(async () => {
  const target = [...container.querySelectorAll("button")].find((button) => button.textContent?.trim() === name);
  expect(target, name).toBeDefined();
  target!.click();
});

beforeEach(async () => {
  audio.mockClear();
  fetchMock.mockClear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false })));
  vi.stubGlobal("fetch", fetchMock);
  container = document.createElement("div");
  root = createRoot(container);
  await act(async () => { root.render(<PracticeRoom />); });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("opens local exercises without a media connection and retains drafts through join and panel changes", async () => {
  await click("Class exercises");
  const editor = container.querySelector<HTMLTextAreaElement>('[aria-label="Mock exercise editor"]')!;
  editor.value = "print(42)";
  expect(fetchMock).not.toHaveBeenCalled();
  await click("Start the test");
  expect(container.querySelector('[aria-label="Mock exercise editor"]')).toBe(editor);
  expect(container.querySelector("aside")?.parentElement?.nextElementSibling?.tagName).toBe("FOOTER");
  await click("Checklist");
  expect(editor.closest("aside")?.classList.contains("hidden")).toBe(true);
  await click("Class exercises");
  expect(editor.value).toBe("print(42)");
  expect(container.querySelector("footer")?.classList.contains("shrink-0")).toBe(true);
});

it("joins a silent companion with annotation enabled and no audio or media buttons", async () => {
  await act(async () => { container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(); });
  await click("Start the test");
  expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({ companion: true });
  expect(audio).not.toHaveBeenCalled();
  expect(container.querySelector('[data-silent="true"]')).not.toBeNull();
  expect(container.querySelector('[data-ink="true"][data-resolution="true"]')).not.toBeNull();
  expect(container.querySelector("footer")?.textContent).not.toMatch(/Unmute|Record 5 seconds|Camera|Share screen/);
});
