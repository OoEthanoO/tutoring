// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LocalParticipant } from "livekit-client";
import MicLevel from "./MicLevel";
import { microphoneName } from "./microphoneName";

vi.mock("livekit-client", () => ({
  Track: { Source: { Microphone: "microphone" } },
  TrackEvent: { Restarted: "restarted" },
}));

const device = (label: string, deviceId = "abc") =>
  ({ label, getSettings: () => ({ deviceId }) }) as unknown as MediaStreamTrack;

it("tidies the names browsers give", () => {
  expect(microphoneName(device("Default - MacBook Pro Microphone (Built-in)", "default"))).toBe("MacBook Pro Microphone (Built-in)");
  expect(microphoneName(device("默认 - Blue Yeti (046d:0ab7)", "default"))).toBe("Blue Yeti");
  expect(microphoneName(device("Studio - Desk Mic"))).toBe("Studio - Desk Mic");
  expect(microphoneName(device("AirPods", "default"))).toBe("AirPods");
  expect(microphoneName(device(""))).toBeNull();
});

let container: HTMLDivElement, root: Root;
const listeners = new Set<() => void>();
const mic = {
  mediaStreamTrack: device("Blue Yeti"),
  on: (_: string, listener: () => void) => listeners.add(listener),
  off: (_: string, listener: () => void) => listeners.delete(listener),
};
const person = (enabled: boolean, published = true) => ({
  isMicrophoneEnabled: enabled,
  getTrackPublication: () => (published ? { track: mic } : undefined),
}) as unknown as LocalParticipant;
const show = (participant: LocalParticipant | null) => act(async () => root.render(<MicLevel participant={participant} />));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("MediaStream", class {});
  vi.stubGlobal("AudioContext", class {
    createAnalyser = () => ({ fftSize: 0, getFloatTimeDomainData: () => undefined });
    createMediaStreamSource = () => ({ connect: () => undefined });
    close = async () => undefined;
  });
  mic.mediaStreamTrack = device("Blue Yeti");
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  expect(listeners.size).toBe(0);
  vi.unstubAllGlobals();
});

it("names the microphone once it is on, keeps it while muted, and follows a change of device", async () => {
  await show(null);
  expect(container.textContent).toBe("");
  await show(person(false, false));
  expect(container.textContent).toBe("");
  await show(person(true));
  expect(container.textContent).toContain("Blue Yeti");
  await show(person(false));
  expect(container.textContent).toContain("Blue Yeti");
  mic.mediaStreamTrack = device("AirPods Pro");
  await act(async () => listeners.forEach((listener) => listener()));
  expect(container.textContent).toContain("AirPods Pro");
  expect(container.textContent).not.toContain("Blue Yeti");
});
