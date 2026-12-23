// @vitest-environment jsdom
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Room } from "livekit-client";
import { useSharePause } from "./sharePause";

class FakeTrack extends EventTarget {
  readyState = "live";
  contentHint = "text";
  constructor(public name: string) { super(); }
  stop() { this.readyState = "ended"; }
}

let root: Root, screen: FakeTrack, stills: FakeTrack[], handlers: Record<string, (publication: unknown) => void>;
let share: { mediaStreamTrack: FakeTrack; attachedElements: HTMLVideoElement[]; replaceTrack: ReturnType<typeof vi.fn> };
let sound: { isMuted: boolean; mute: ReturnType<typeof vi.fn>; unmute: ReturnType<typeof vi.fn> };
let shared: boolean, room: Room;
const seen: { view: ReturnType<typeof useSharePause> | null } = { view: null };
const stopSharing = vi.fn(async () => { unpublish(); });
/** What the library does when a share ends: stop its current track, then say so. */
const unpublish = () => {
  shared = false;
  share.mediaStreamTrack.stop();
  handlers.localTrackUnpublished({ source: "screen_share", track: share });
};
const Probe = ({ room: value }: { room: Room | null }) => {
  const pause = useSharePause(value, "Paused");
  useEffect(() => { seen.view = pause; });
  return null;
};
const render = (value: Room | null) => act(async () => root.render(createElement(Probe, { room: value })));
const toggle = () => act(async () => { await seen.view!.toggle(); });

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const context = { drawImage: vi.fn(), fillRect: vi.fn(), fillText: vi.fn(), measureText: () => ({ width: 50 }) };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
  stills = [];
  HTMLCanvasElement.prototype.captureStream = () => {
    const still = new FakeTrack("still");
    stills.push(still);
    return { getVideoTracks: () => [still] } as never;
  };
  const video = document.createElement("video");
  Object.defineProperties(video, { videoWidth: { value: 1920 }, videoHeight: { value: 1080 }, readyState: { value: 4 } });
  screen = new FakeTrack("screen");
  share = {
    mediaStreamTrack: screen, attachedElements: [video],
    replaceTrack: vi.fn(async (track: FakeTrack) => { share.mediaStreamTrack = track; }),
  };
  sound = { isMuted: false, mute: vi.fn(async () => { sound.isMuted = true; }), unmute: vi.fn(async () => { sound.isMuted = false; }) };
  shared = true;
  handlers = {};
  stopSharing.mockClear();
  room = {
    on: (name: string, handler: (publication: unknown) => void) => { handlers[name] = handler; },
    off: () => undefined,
    localParticipant: {
      getTrackPublication: (source: string) => !shared ? undefined : source === "screen_share" ? { videoTrack: share } : { audioTrack: sound },
      setScreenShareEnabled: stopSharing,
    },
  } as unknown as Room;
  root = createRoot(document.createElement("div"));
  await render(room);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("sends a still and no sound while paused, then the same live screen again", async () => {
  await toggle();
  expect(seen.view?.paused).toBe(true);
  expect(share.mediaStreamTrack).toBe(stills[0]);
  expect(share.replaceTrack).toHaveBeenLastCalledWith(stills[0], true);
  expect(screen.readyState).toBe("live");
  expect(sound.isMuted).toBe(true);
  await toggle();
  expect(seen.view?.paused).toBe(false);
  expect(share.replaceTrack).toHaveBeenLastCalledWith(screen, false);
  expect(stills[0].readyState).toBe("ended");
  expect(sound.isMuted).toBe(false);
});

it("releases the screen when sharing stops or the tutor leaves while paused", async () => {
  await toggle();
  await act(async () => unpublish());
  expect(seen.view?.paused).toBe(false);
  expect(screen.readyState).toBe("ended");

  screen = share.mediaStreamTrack = new FakeTrack("second screen");
  shared = true;
  await toggle();
  await render(null);
  expect(seen.view?.paused).toBe(false);
  expect(screen.readyState).toBe("ended");
});

it("stays paused when a reconnection publishes the still again", async () => {
  await toggle();
  await act(async () => handlers.localTrackUnpublished({ source: "screen_share", track: share }));
  expect(seen.view?.paused).toBe(true);
  expect(share.mediaStreamTrack).toBe(stills[0]);
  expect(screen.readyState).toBe("live");
});

it("ends the share when the browser's own stop button is used while paused", async () => {
  await toggle();
  await act(async () => { screen.stop(); screen.dispatchEvent(new Event("ended")); });
  expect(stopSharing).toHaveBeenCalledWith(false);
  expect(seen.view?.paused).toBe(false);
});

it("reports a pause that failed instead of claiming it worked", async () => {
  share.replaceTrack.mockRejectedValueOnce(new Error("no sender"));
  await act(async () => { await expect(seen.view!.toggle()).rejects.toThrow("no sender"); });
  expect(seen.view?.paused).toBe(false);
  expect(stills[0].readyState).toBe("ended");
  expect(sound.isMuted).toBe(false);
});