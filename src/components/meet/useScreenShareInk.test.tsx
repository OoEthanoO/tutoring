// @vitest-environment jsdom
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { RoomEvent, type Room } from "livekit-client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { screenInkTopic, type InkStroke } from "@/lib/screenShareInk";
import { useScreenShareInk, type ScreenShareInkController } from "./useScreenShareInk";

type Handler = (...args: unknown[]) => void;
const makeRoom = (staff: boolean) => {
  const events = new Map<string, Set<Handler>>();
  const publishData = vi.fn<(bytes: Uint8Array, options: unknown) => Promise<void>>(async () => undefined);
  const room = {
    localParticipant: { permissions: { canPublishData: staff }, publishData },
    on: (event: string, handler: Handler) => {
      const callbacks = events.get(event) ?? new Set<Handler>();
      callbacks.add(handler);
      events.set(event, callbacks);
    },
    off: (event: string, handler: Handler) => events.get(event)?.delete(handler),
  };
  return { room: room as unknown as Room, publishData, emit: (event: string, ...args: unknown[]) => events.get(event)?.forEach(fn => fn(...args)) };
};
const feed = "TR_example";
const stroke: InkStroke = { id: "stroke-01", color: "#facc15", points: [1, 20, 20, 40] };
const bytes = new TextEncoder().encode(JSON.stringify({ kind: "stroke", feed, stroke }));
const sender = { identity: "u_123e4567-e89b-12d3-a456-426614174000.device", permissions: { canPublishData: true } };
let root: Root;
let controller: ScreenShareInkController;
const mount = async (room: Room, staff: boolean) => {
  function Fixture() {
    const ink = useScreenShareInk(room, staff);
    useEffect(() => { controller = ink; }, [ink]);
    return null;
  }
  await act(async () => root.render(<Fixture />));
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});
it("permits viewers to receive staff annotations but not send or accept unauthorized annotations", async () => {
  const room = makeRoom(false);
  await mount(room.room, false);
  await act(async () => room.emit(RoomEvent.DataReceived, bytes, { ...sender, permissions: { canPublishData: false } }, undefined, screenInkTopic));
  expect(controller.strokes(feed)).toEqual([]);
  await act(async () => room.emit(RoomEvent.DataReceived, bytes, sender, undefined, screenInkTopic));
  expect(controller.strokes(feed)).toEqual([stroke]);
  expect(controller.strokes("TR_another")).toEqual([]);
  await act(async () => controller.clear(feed));
  expect(room.publishData).not.toHaveBeenCalled();
});
it("reliably sends completed ink, catches up new devices, and rejects replay after clear", async () => {
  const room = makeRoom(true);
  await mount(room.room, true);
  await act(async () => controller.finish(feed, stroke));
  expect(room.publishData.mock.lastCall?.[1]).toEqual(expect.objectContaining({ reliable: true, topic: screenInkTopic }));
  expect(new TextDecoder().decode(room.publishData.mock.lastCall?.[0])).toContain(stroke.id);
  await act(async () => room.emit(RoomEvent.ParticipantConnected, sender));
  expect(room.publishData.mock.lastCall?.[1]).toEqual(expect.objectContaining({ destinationIdentities: [sender.identity] }));
  await act(async () => controller.clear(feed));
  expect(controller.strokes(feed)).toEqual([]);
  await act(async () => room.emit(RoomEvent.DataReceived, bytes, sender, undefined, screenInkTopic));
  expect(controller.strokes(feed)).toEqual([]);
});
