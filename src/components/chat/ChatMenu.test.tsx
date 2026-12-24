// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { ChatChannel } from "@/lib/courseChat";
import ChatMenu from "./ChatMenu";

const next = vi.hoisted(() => ({ push: vi.fn(), params: new URLSearchParams("menu=chat") }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: next.push }),
  usePathname: () => "/",
  useSearchParams: () => next.params,
}));
vi.mock("./CourseChat", () => ({ default: () => null }));
vi.mock("./TutorChatPolicyNotice", () => ({ default: () => null }));

it("shows tonight's Python class first and searches hidden past courses without changing the chat URL format", async () => {
  const pythonId = "0bf2fec3-ed7e-4f50-8fba-e9e087d02686";
  const pastId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(new Date("2026-12-19T16:00:00Z"));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const channels: ChatChannel[] = [
    { courseId: pastId, title: "Python Intermediate (previous session)", role: "tutor",
      unread: 1, lastMessage: { authorName: "YanLearn", preview: "Recording is ready", createdAt: "2026-12-19T15:00:00Z" },
      schedule: { liveStart: null, nextStart: null, lastEnd: "2026-12-01T01:00:00Z" } },
    { courseId: pythonId, title: "Python - Intermediate (Level 2)", role: "tutor", unread: 0,
      lastMessage: null, schedule: { liveStart: null, nextStart: "2026-12-20T01:00:00Z", lastEnd: null } },
  ];
  const fetch = vi.fn(async () => Response.json({ channels }));
  vi.stubGlobal("fetch", fetch);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<ChatMenu />));
    expect(fetch).toHaveBeenCalledWith("/api/chat?view=organized", { cache: "no-store" });
    expect(container.querySelector("nav h3")?.textContent).toBe("Live and up next");
    expect(container.querySelector("nav button")?.textContent).toContain("Python - Intermediate (Level 2)");
    expect(container.textContent).toContain("Next class:");
    expect(container.textContent).not.toContain("previous session");
    const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "intermediate python");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.textContent).toContain("previous session");
    expect(container.textContent).toContain("Recording is ready");
    expect(container.textContent).not.toMatch(/YanBot|YanLearn:/);
    await act(async () => container.querySelector<HTMLButtonElement>("nav button")!.click());
    expect(next.push).toHaveBeenCalledWith(`/?menu=chat&course=${pythonId}`, { scroll: false });
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
