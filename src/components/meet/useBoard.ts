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

/**
 * How far behind the writer a stroke in progress is shown. Messages do not arrive evenly: on
 * Wi-Fi, an Apple device leaves its network about twice a second to look for nearby devices
 * (measured 2026-11-28: a 60 to 100 ms stall every half second, on the way to the router,
 * before the class room is involved at all). Shown as they arrive, a line being written
 * freezes and jumps at that rhythm. Shown this long after they were sent, by the sender's own
 * clock, the stalls are absorbed and the line grows as evenly as it was drawn.
 */
const playoutDelayMs = 130;

/**
 * A stroke in progress is ended and carried on as a new one at this many numbers (800
 * points). The whole unfinished stroke is repainted every frame, so one endless stroke would
 * get slower and slower; and a stroke has a size limit, at which it used to simply stop.
 */
const splitStrokeAt = 2400;

type Queued =
  | { due: number; kind: "pts"; s: { id: string; page: number; color: string; width: number }; p: number[] }
  | { due: number; kind: "ops"; ops: BoardOp[] };

type BoardMessage =
  // `ts` is the sender's own clock when the points were sent, for even playback (see playout).
  | { t: "pts"; s: { id: string; page: number; color: string; width: number }; p: number[]; ts?: number }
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
  const playout = useRef<{ clocks: Map<string, { offset: number; heardAt: number }>; queue: Queued[]; frame: number }>({
    clocks: new Map(),
    queue: [],
    frame: 0,
  });
  const chain = useRef(new Map<string, string>());
  const chainCount = useRef(0);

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
    const onData = (payload: Uint8Array, participant: { identity?: string } | undefined, _kind: unknown, topic?: string) => {
      if (topic !== boardTopic) return;
      let message: BoardMessage;
      try {
        message = JSON.parse(decoder.decode(payload)) as BoardMessage;
      } catch {
        return;
      }
      const line = playout.current;
      const applyPoints = (item: Extract<Queued, { kind: "pts" }>) => {
        const existing = live.current.get(item.s.id);
        const points = (existing?.points ?? []).concat(item.p);
        if (points.length <= maxStrokeNumbers) live.current.set(item.s.id, { ...item.s, points });
      };
      const applyOps = (ops: BoardOp[]) => {
        replayBoard(ops, strokes.current);
        for (const op of ops) if (op.kind === "stroke") live.current.delete(op.stroke.id);
        bump();
      };
      // Shows everything whose time has come, once a frame, for as long as anything waits.
      const drain = () => {
        line.frame = 0;
        const now = performance.now();
        let shown = false;
        while (line.queue.length && line.queue[0].due <= now) {
          const item = line.queue.shift()!;
          if (item.kind === "pts") applyPoints(item);
          else applyOps(item.ops);
          shown = true;
        }
        if (shown) bumpLive();
        if (line.queue.length && !line.frame) line.frame = requestAnimationFrame(drain);
      };
      const wait = (item: Queued) => {
        line.queue.push(item);
        if (!line.frame) line.frame = requestAnimationFrame(drain);
      };
      if (message.t === "pts" && Array.isArray(message.p)) {
        const now = performance.now();
        let due = now;
        if (typeof message.ts === "number" && Number.isFinite(message.ts)) {
          // The smallest gap seen between a sender's clock and ours is the two clocks'
          // difference plus the quickest the network gets; later than that is delay. Kept
          // for each device (a tutor may write from two), and measured afresh after a pause,
          // since a sleeping tablet's clock stops.
          const sender = participant?.identity ?? "";
          const known = line.clocks.get(sender);
          const offset = known && now - known.heardAt < 2000 ? Math.min(known.offset, now - message.ts) : now - message.ts;
          line.clocks.set(sender, { offset, heardAt: now });
          // Never more than the delay itself from now, whatever the clocks say.
          due = Math.min(message.ts + offset + playoutDelayMs, now + playoutDelayMs);
        }
        // Never before what is already waiting: points stay in the order they were drawn.
        const last = line.queue[line.queue.length - 1];
        wait({ due: last ? Math.max(due, last.due) : due, kind: "pts", s: message.s, p: message.p });
      } else if (message.t === "ops" && Array.isArray(message.ops)) {
        const ops = message.ops.map(readBoardOp).filter((op): op is BoardOp => op !== null);
        // A finished stroke whose last points are still waiting to be shown waits for them, or
        // the line would leap to its end.
        const last = line.queue[line.queue.length - 1];
        if (last) wait({ due: last.due, kind: "ops", ops });
        else {
          applyOps(ops);
          bumpLive();
        }
      } else if (message.t === "x" && typeof message.id === "string") {
        const id = message.id;
        line.queue = line.queue.filter((item) => item.kind !== "pts" || item.s.id !== id);
        if (live.current.delete(id)) bumpLive();
      } else if (message.t === "st") {
        const next = readBoardState(message.state);
        if (next) setState(next);
      }
    };
    room.on(RoomEvent.DataReceived, onData);
    const line = playout.current;
    return () => {
      room.off(RoomEvent.DataReceived, onData);
      if (line.frame) cancelAnimationFrame(line.frame);
      line.frame = 0;
      line.queue = [];
      line.clocks.clear();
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
      // A long stroke is carried on under new ids (see splitStrokeAt); the pen only knows the first.
      const id = chain.current.get(event.id) ?? event.id;
      const stroke = live.current.get(id);
      if (event.type !== "move") chain.current.delete(event.id);
      if (!stroke) return;
      if (event.type === "cancel") {
        live.current.delete(id);
        if (pending.current?.sent) send({ t: "x", id });
        pending.current = null;
        bumpLive();
        return;
      }
      if (event.type === "move") {
        if (stroke.points.length + event.points.length > splitStrokeAt) {
          // Finish this stretch and carry straight on from its last point.
          live.current.delete(id);
          const done = readBoardOp({ kind: "stroke", stroke });
          if (done && done.kind === "stroke") {
            undoStack.current.push(done.stroke);
            commit([done]);
          }
          chainCount.current += 1;
          const nextId = `${event.id.slice(0, 30)}_${chainCount.current}`;
          live.current.set(nextId, {
            id: nextId,
            page: stroke.page,
            color: stroke.color,
            width: stroke.width,
            points: [...stroke.points.slice(-3), ...event.points],
          });
          chain.current.set(event.id, nextId);
          pending.current = { id: nextId, sent: 0, sentAt: 0 };
          bumpLive();
          return;
        }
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
          send({
            t: "pts",
            s: { id: stroke.id, page: stroke.page, color: stroke.color, width: stroke.width },
            p: stroke.points.slice(state.sent),
            ts: now,
          });
          state.sent = stroke.points.length;
          state.sentAt = now;
        }
        return;
      }
      live.current.delete(id);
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
