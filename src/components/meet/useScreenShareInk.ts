"use client";

import { useCallback, useEffect, useState } from "react";
import { RoomEvent, type RemoteParticipant, type Room } from "livekit-client";
import { identityUserId } from "@/lib/meetRules";
import { inkLimit, readInkMessage, sampleInk, screenInkTopic, type InkMessage, type InkStroke } from "@/lib/screenShareInk";

type Feed = {
  strokes: Map<string, InkStroke>;
  previews: Map<string, { stroke: InkStroke; expires: number }>;
  erased: Set<string>;
};
type Store = Map<string, Feed>;
type RoomStore = { room: Room | null; feeds: Store };
const encoder = new TextEncoder(), decoder = new TextDecoder();

function replay(store: Store, message: InkMessage): Store {
  const next = new Map(store);
  const prior = store.get(message.feed);
  const strokes = new Map(prior?.strokes), previews = new Map(prior?.previews), erased = new Set(prior?.erased);
  if (message.kind === "erase") {
    for (const id of message.ids) {
      strokes.delete(id); previews.delete(id); erased.add(id);
    }
  } else if (!erased.has(message.stroke.id)) {
    const { stroke } = message;
    if (message.kind === "stroke") {
      previews.delete(stroke.id);
      if (!strokes.has(stroke.id)) strokes.set(stroke.id, stroke);
    } else if (!strokes.has(stroke.id)) {
      previews.set(stroke.id, { stroke, expires: Date.now() + 1600 });
    }
  }
  while (strokes.size > inkLimit) strokes.delete(strokes.keys().next().value!);
  while (previews.size > 8) previews.delete(previews.keys().next().value!);
  while (erased.size > inkLimit * 4) erased.delete(erased.values().next().value!);
  next.set(message.feed, { strokes, previews, erased });
  while (next.size > 8) next.delete(next.keys().next().value!);
  return next;
}

export function useScreenShareInk(room: Room | null, staff: boolean) {
  const [state, setState] = useState<RoomStore>(() => ({ room, feeds: new Map() }));
  const feeds = state.room === room ? state.feeds : null;
  const accept = useCallback((message: InkMessage) => {
    setState(prior => ({ room, feeds: replay(prior.room === room ? prior.feeds : new Map(), message) }));
  }, [room]);
  const send = useCallback((message: InkMessage, destination?: string) => {
    if (!staff || room?.localParticipant.permissions?.canPublishData !== true) return;
    const reliable = message.kind !== "preview";
    const bytes = encoder.encode(JSON.stringify(message));
    if (bytes.length > (reliable ? 8000 : 1250)) return;
    void room.localParticipant.publishData(bytes, {
      reliable, topic: screenInkTopic, destinationIdentities: destination ? [destination] : undefined,
    }).catch(() => undefined);
  }, [room, staff]);

  useEffect(() => {
    if (!room) return;
    const onData = (bytes: Uint8Array, participant?: RemoteParticipant, _kind?: unknown, topic?: string) => {
      if (topic !== screenInkTopic || bytes.length > 8000 || !identityUserId(participant?.identity)
          || participant?.permissions?.canPublishData !== true) return;
      try {
        const message = readInkMessage(JSON.parse(decoder.decode(bytes)));
        if (message) accept(message);
      } catch { /* Ignore malformed packets. */ }
    };
    room.on(RoomEvent.DataReceived, onData);
    const expire = window.setInterval(() => setState(prior => {
      if (prior.room !== room) return prior;
      let changed = false;
      const filtered = new Map<string, Feed>();
      for (const [key, feed] of prior.feeds) {
        const previews = new Map([...feed.previews].filter(([, p]) => p.expires > Date.now()));
        if (previews.size !== feed.previews.size) changed = true;
        filtered.set(key, { ...feed, previews });
      }
      return changed ? { room, feeds: filtered } : prior;
    }), 750);
    return () => { room.off(RoomEvent.DataReceived, onData); window.clearInterval(expire); };
  }, [room, accept]);

  useEffect(() => {
    if (!room || !staff || !feeds) return;
    // Bounded replay to a newly connected device; not persisted outside the live room.
    const catchUp = (person: RemoteParticipant) => {
      for (const [feed, content] of feeds) {
        for (const stroke of content.strokes.values()) send({ kind: "stroke", feed, stroke }, person.identity);
      }
    };
    room.on(RoomEvent.ParticipantConnected, catchUp);
    return () => { room.off(RoomEvent.ParticipantConnected, catchUp); };
  }, [room, staff, feeds, send]);

  const canDraw = staff && room?.localParticipant.permissions?.canPublishData === true;
  return {
    canDraw,
    strokes: (feed: string): InkStroke[] => {
      const content = feeds?.get(feed);
      return content ? [...content.strokes.values(), ...[...content.previews.values()].map(p => p.stroke)] : [];
    },
    preview: (feed: string, stroke: InkStroke) => send({ kind: "preview", feed, stroke: { ...stroke, points: sampleInk(stroke.points, 48) } }),
    finish: (feed: string, stroke: InkStroke) => {
      if (!canDraw) return;
      const message: InkMessage = { kind: "stroke", feed, stroke };
      accept(message); send(message);
    },
    clear: (feed: string) => {
      if (!canDraw) return;
      const content = feeds?.get(feed);
      if (!content) return;
      const ids = [...new Set([...content.strokes.keys(), ...content.previews.keys()])];
      if (!ids.length) return;
      const message: InkMessage = { kind: "erase", feed, ids };
      accept(message); send(message);
    },
  };
}
export type ScreenShareInkController = ReturnType<typeof useScreenShareInk>;
