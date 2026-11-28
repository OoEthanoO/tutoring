"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RoomEvent, type Room } from "livekit-client";
import {
  defaultBoardState,
  maxBoardPages,
  maxStrokeNumbers,
  readBoardOp,
  readBoardState,
  replayBoard,
  strokeAt,
  strokesOnPage,
  type BoardOp,
  type BoardState,
  type Stroke,
} from "@/lib/whiteboard";
import type { DrawEvent } from "@/components/meet/BoardCanvas";

/**
 * One room's whiteboard, kept current three ways: the saved log read from the
 * server (on entering, and to catch up), changes a tutor's device sends
 * straight to everyone in the room as it writes, and for a tutor their own
 * pen. A tutor's device shows a change at once, sends it to the room, and
 * saves it, in that order; a stroke is keyed by its id, so receiving it twice
 * changes nothing.
 */

export const boardTopic = "wb";

/** How often a stroke in progress is sent to the room. */
const liveSendMs = 30;

type BoardMessage =
  | { t: "pts"; s: { id: string; page: number; color: string; width: number }; p: number[] }
  | { t: "ops"; ops: BoardOp[] }
  // A stroke that was begun and abandoned (the first finger of a two-finger tap).
  | { t: "x"; id: string }
  | { t: "st"; state: BoardState };

type Options = {
  room: Room | null;
  /** Where the saved log is read; null while there is no room to show. */
  loadUrl: string | null;
  /** Extra headers for the read (the recorder proves itself with its room token). */
  loadHeaders?: Record<string, string>;
  /** Where staff save; null for anyone who cannot write. */
  saveUrl?: string | null;
  roomKey?: string;
  /** Ask the server again this often, in case a direct message was missed. 0 to rely on `refreshSignal`. */
  pollMs?: number;
  /** Changes when the server says the board changed. */
  refreshSignal?: number;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function useBoard({ room, loadUrl, loadHeaders, saveUrl = null, roomKey = "main", pollMs = 0, refreshSignal = 0 }: Options) {
  const strokes = useRef(new Map<string, Stroke>());
  const live = useRef(new Map<string, Stroke>());
  const lastOpId = useRef(0);
  const undoStack = useRef<Stroke[]>([]);
  const queue = useRef<BoardOp[]>([]);
  const pendingState = useRef<BoardState | null>(null);
  const saving = useRef(false);
  const headers = useRef(loadHeaders);
  const [version, setVersion] = useState(0);
  const [liveVersion, setLiveVersion] = useState(0);
  const [state, setState] = useState<BoardState>(defaultBoardState);
  const [saveError, setSaveError] = useState("");
  const stateRef = useRef(state);

  useEffect(() => {
    headers.current = loadHeaders;
    stateRef.current = state;
  });

  const bump = useCallback(() => setVersion((value) => value + 1), []);
  const bumpLive = useCallback(() => setLiveVersion((value) => value + 1), []);

  // --- Reading ------------------------------------------------------------------

  const load = useCallback(async () => {
    if (!loadUrl) return;
    const separator = loadUrl.includes("?") ? "&" : "?";
    const response = await fetch(`${loadUrl}${separator}after=${lastOpId.current}`, {
      cache: "no-store",
      headers: headers.current,
    });
    if (!response.ok) return;
    const data = (await response.json()) as { state: BoardState; ops: BoardOp[]; lastOpId: number };
    if (data.ops.length) {
      replayBoard(data.ops, strokes.current);
      for (const op of data.ops) if (op.kind === "stroke") live.current.delete(op.stroke.id);
      bump();
      bumpLive();
    }
    lastOpId.current = Math.max(lastOpId.current, Number(data.lastOpId) || 0);
    // A writer's own unsaved page turn must not be undone by an older answer.
    if (!pendingState.current && !saving.current) setState(data.state);
  }, [loadUrl, bump, bumpLive]);

  // A different room is a different board.
  useEffect(() => {
    strokes.current = new Map();
    live.current = new Map();
    lastOpId.current = 0;
    undoStack.current = [];
    void load()
      .then(() => {
        bump();
        bumpLive();
      })
      .catch(() => undefined);
  }, [load, bump, bumpLive]);

  useEffect(() => {
    if (refreshSignal === 0) return;
    void load().catch(() => undefined);
  }, [refreshSignal, load]);

  useEffect(() => {
    if (!pollMs) return;
    const timer = window.setInterval(() => void load().catch(() => undefined), pollMs);
    return () => window.clearInterval(timer);
  }, [pollMs, load]);

  useEffect(() => {
    if (!room) return;
    const onData = (payload: Uint8Array, _participant: unknown, _kind: unknown, topic?: string) => {
      if (topic !== boardTopic) return;
      let message: BoardMessage;
      try {
        message = JSON.parse(decoder.decode(payload)) as BoardMessage;
      } catch {
        return;
      }
      if (message.t === "pts" && Array.isArray(message.p)) {
        const existing = live.current.get(message.s.id);
        const points = (existing?.points ?? []).concat(message.p);
        if (points.length <= maxStrokeNumbers) {
          live.current.set(message.s.id, { ...message.s, points });
          bumpLive();
        }
      } else if (message.t === "ops" && Array.isArray(message.ops)) {
        const ops = message.ops.map(readBoardOp).filter((op): op is BoardOp => op !== null);
        replayBoard(ops, strokes.current);
        for (const op of ops) if (op.kind === "stroke") live.current.delete(op.stroke.id);
        bump();
        bumpLive();
      } else if (message.t === "x" && typeof message.id === "string") {
        if (live.current.delete(message.id)) bumpLive();
      } else if (message.t === "st") {
        const next = readBoardState(message.state);
        if (next) setState(next);
      }
    };
    room.on(RoomEvent.DataReceived, onData);
    return () => {
      room.off(RoomEvent.DataReceived, onData);
    };
  }, [room, bump, bumpLive]);

  // --- Writing (staff) ----------------------------------------------------------

  const send = useCallback(
    (message: BoardMessage) => {
      if (!room) return;
      void room.localParticipant
        .publishData(encoder.encode(JSON.stringify(message)), { reliable: true, topic: boardTopic })
        .catch(() => undefined);
    },
    [room]
  );

  const flush = useCallback(async () => {
    if (!saveUrl || saving.current || (queue.current.length === 0 && !pendingState.current)) return;
    saving.current = true;
    const ops = queue.current.splice(0, 40);
    const nextState = pendingState.current;
    pendingState.current = null;
    try {
      const response = await fetch(saveUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ room: roomKey, ops, ...(nextState ? { state: nextState } : {}) }),
      });
      if (!response.ok) throw new Error(String(response.status));
      setSaveError("");
    } catch {
      // Keep the changes and try again: what is on the tutor's screen must reach the saved log.
      queue.current.unshift(...ops);
      if (nextState && !pendingState.current) pendingState.current = nextState;
      setSaveError("The whiteboard is not saving. Check your connection; it will keep trying.");
    } finally {
      saving.current = false;
    }
  }, [saveUrl, roomKey]);

  useEffect(() => {
    if (!saveUrl) return;
    const timer = window.setInterval(() => void flush(), 500);
    return () => window.clearInterval(timer);
  }, [saveUrl, flush]);

  const commit = useCallback(
    (ops: BoardOp[]) => {
      replayBoard(ops, strokes.current);
      queue.current.push(...ops);
      send({ t: "ops", ops });
      bump();
    },
    [send, bump]
  );

  const changeState = useCallback(
    (next: BoardState) => {
      setState(next);
      pendingState.current = next;
      send({ t: "st", state: next });
      void flush();
    },
    [send, flush]
  );

  const pending = useRef<{ id: string; sent: number; sentAt: number } | null>(null);

  const draw = useCallback(
    (event: DrawEvent, pen: { color: string; width: number }) => {
      const page = stateRef.current.page;
      if (event.type === "erase") {
        const hit = strokeAt(strokesOnPage(strokes.current, page), event.x, event.y);
        if (hit) commit([{ kind: "erase", strokeId: hit.id, page }]);
        return;
      }
      if (event.type === "start") {
        live.current.set(event.id, { id: event.id, page, ...pen, points: [event.x, event.y, event.pressure] });
        pending.current = { id: event.id, sent: 0, sentAt: 0 };
        bumpLive();
        return;
      }
      const stroke = live.current.get(event.id);
      if (!stroke) return;
      if (event.type === "cancel") {
        live.current.delete(event.id);
        if (pending.current?.sent) send({ t: "x", id: event.id });
        pending.current = null;
        bumpLive();
        return;
      }
      if (event.type === "move") {
        if (stroke.points.length + event.points.length > maxStrokeNumbers) return;
        // No re-render here: the board repaints this stroke itself, from this same object. A
        // re-render of the whole class room on every pen movement kept a tablet too busy to
        // hear the pen, so its positions arrived, and were sent on, in bursts.
        stroke.points.push(...event.points);
        // Send what is new about thirty times a second, so students watch the line being
        // written. On a clock, not every so many points: a tablet that reports the pen sixty
        // times a second took an eighth of a second to fill a batch of eight, and the line
        // arrived in visible jumps.
        const state = pending.current;
        const now = performance.now();
        if (state && stroke.points.length > state.sent && now - state.sentAt >= liveSendMs) {
          send({ t: "pts", s: { id: stroke.id, page, color: stroke.color, width: stroke.width }, p: stroke.points.slice(state.sent) });
          state.sent = stroke.points.length;
          state.sentAt = now;
        }
        return;
      }
      live.current.delete(event.id);
      pending.current = null;
      const op = readBoardOp({ kind: "stroke", stroke });
      if (op && op.kind === "stroke") {
        undoStack.current.push(op.stroke);
        commit([op]);
      }
      bumpLive();
    },
    [commit, send, bumpLive]
  );

  const undo = useCallback(() => {
    const stroke = undoStack.current.pop();
    if (stroke && strokes.current.has(stroke.id)) commit([{ kind: "erase", strokeId: stroke.id, page: stroke.page }]);
  }, [commit]);

  const clearPage = useCallback(() => commit([{ kind: "clear", page: stateRef.current.page }]), [commit]);

  const setOpen = useCallback((isOpen: boolean) => changeState({ ...stateRef.current, isOpen }), [changeState]);

  const goToPage = useCallback(
    (page: number) => {
      const current = stateRef.current;
      if (page < 0 || page >= maxBoardPages) return;
      changeState({ ...current, page, pageCount: Math.max(current.pageCount, page + 1) });
    },
    [changeState]
  );

  const pageStrokes = useMemo(
    () => strokesOnPage(strokes.current, state.page),
    // `version` is what says the map changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [version, state.page]
  );
  const liveStrokes = useMemo(() => {
    const onPage = new Map<string, Stroke>();
    for (const [id, stroke] of live.current) if (stroke.page === state.page) onPage.set(id, stroke);
    return onPage;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveVersion, state.page]);

  return { state, pageStrokes, liveStrokes, liveVersion, saveError, draw, undo, clearPage, setOpen, goToPage };
}
