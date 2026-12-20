// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Stage, type RoomMedia, type StageBoard } from "./roomMedia";

it("enlarges the same attached stream and restores the stage on Escape", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const track = { attach: vi.fn(), detach: vi.fn() };
  const media: RoomMedia = { audio: [], cameras: [], people: [], screens: [
    { key: "video-1", name: "Teacher", isLocal: false, track: track as unknown as RoomMedia["screens"][number]["track"] },
  ] };
  const board: StageBoard = { open: false, strokes: [], live: new Map(), liveVersion: 0 };
  try {
    await act(async () => root.render(<Stage media={media} board={board} allowScreenFullscreen />));
    const button = host.querySelector("button")!;
    const video = host.querySelector("video")!;
    await act(async () => button.click());
    expect(button.textContent).toBe("Back to class view");
    expect(video.parentElement?.className).toContain("fixed inset-0");
    expect(host.querySelector("video")).toBe(video);
    expect(track.attach).toHaveBeenCalledTimes(1);
    expect(track.detach).not.toHaveBeenCalled();
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(button.textContent).toBe("Enlarge screen share");
    expect(video.parentElement?.className).not.toContain("fixed inset-0");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
