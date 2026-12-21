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
    await act(async () => root.render(<Stage media={media} board={board} allowScreenFullscreen showScreenDimensions />));
    const button = host.querySelector("button")!;
    const video = host.querySelector("video")!;
    Object.defineProperties(video, { videoWidth: { value: 2560, configurable: true }, videoHeight: { value: 1440, configurable: true } });
    await act(async () => video.dispatchEvent(new Event("loadedmetadata")));
    expect(host.querySelector("output")?.textContent).toBe("Screen received: 2560 × 1440");
    await act(async () => button.click());
    expect(button.textContent).toBe("Back to class view");
    expect(video.parentElement?.parentElement?.className).toContain("fixed inset-0");
    const focus = async (text:string) => act(async()=>[...host.querySelectorAll("button")].find(b=>b.textContent===text)!.click());
    Object.defineProperty(video.parentElement, "scrollWidth", {value:1600});
    await focus("Right window");
    expect(video.parentElement?.scrollLeft).toBe(1600);
    await focus("Left window");
    expect(video.parentElement?.scrollLeft).toBe(0);
    await focus("150%");
    expect(video.className).toContain("w-[150%]");
    await focus("200%");
    expect(video.className).toContain("w-[200%]");
    await focus("Actual size");
    expect(video.style.width).toBe("2560px");
    expect(video.style.height).toBe("1440px");
    Object.defineProperties(video, { videoWidth: { value: 3840 }, videoHeight: { value: 2160 } });
    await act(async () => video.dispatchEvent(new Event("resize")));
    expect(video.style.width).toBe("3840px");
    await focus("Fit");
    expect(video.style.width).toBe("");
    expect(video.className).not.toContain("w-[200%]");
    expect(host.querySelector("video")).toBe(video);
    expect(track.attach).toHaveBeenCalledTimes(1);
    expect(track.detach).not.toHaveBeenCalled();
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(button.textContent).toBe("Enlarge screen share");
    expect(video.parentElement?.parentElement?.className).not.toContain("fixed inset-0");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("distinguishes the presenter's preview from the actual outgoing resolution", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const track = {
    attach: vi.fn(), detach: vi.fn(),
    getRTCStatsReport: vi.fn(async () => new Map([
      ["in", { type: "inbound-rtp", kind: "video", frameWidth: 4096, frameHeight: 2160 }],
      ["out", { type: "outbound-rtp", kind: "video", frameWidth: 1920, frameHeight: 1080 }],
    ])),
  };
  const media: RoomMedia = { audio: [], cameras: [], people: [], screens: [
    { key: "local", name: "Teacher", isLocal: true, track: track as unknown as RoomMedia["screens"][number]["track"] },
  ] };
  try {
    await act(async () => root.render(<Stage media={media} board={{open:false,strokes:[],live:new Map(),liveVersion:0}} showScreenDimensions />));
    const video = host.querySelector("video")!;
    Object.defineProperties(video, { videoWidth: { value: 3840 }, videoHeight: { value: 2160 } });
    await act(async () => video.dispatchEvent(new Event("loadedmetadata")));
    expect(host.querySelector("output")?.textContent).toBe("Captured: 3840 × 2160 · Sent: 1920 × 1080");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
