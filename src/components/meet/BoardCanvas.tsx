"use client";

import { useCallback, useEffect, useRef } from "react";
import { boardAspect, type Stroke } from "@/lib/whiteboard";

/**
 * The whiteboard's picture. Two stacked canvases: the finished strokes, which
 * are only redrawn when one is added or removed, and the strokes still being
 * drawn (the writer's own and anyone else's in progress), which change with
 * every pen movement. Without the split a long class of handwriting would be
 * redrawn dozens of times a second.
 *
 * With `onDraw` it is also the pen: a stylus or mouse draws, and once a
 * stylus has been seen, fingers are ignored so a resting palm leaves no mark.
 * A quick tap with two fingers switches between the pen and the eraser (a web
 * page is not told about the Apple Pencil's own double-tap).
 */

export type DrawEvent =
  | { type: "start"; id: string; x: number; y: number; pressure: number }
  | { type: "move"; id: string; points: number[] }
  | { type: "end"; id: string }
  | { type: "cancel"; id: string }
  | { type: "erase"; x: number; y: number };

type Props = {
  strokes: Stroke[];
  /** Strokes in progress, by id. Read on every animation frame while `liveVersion` changes. */
  live: Map<string, Stroke>;
  liveVersion: number;
  tool?: "pen" | "eraser";
  onDraw?: (event: DrawEvent) => void;
  /** A two-finger tap on the board. */
  onToggleTool?: () => void;
  className?: string;
};

/** Two fingers down and up again within this long, without sliding, is a tap. */
/** A pen position this close to the last one kept (a fraction of the board's width: about half a pixel on a 1,600-pixel board) is dropped. */
const minStepOfWidth = 0.0003;
const twoFingerTapMs = 550;
const twoFingerSlidePx = 28;

const drawStroke = (context: CanvasRenderingContext2D, stroke: Stroke, width: number, height: number) => {
  const { points } = stroke;
  if (points.length < 3) return;
  const scale = width / 1600;
  context.strokeStyle = stroke.color;
  context.fillStyle = stroke.color;
  context.lineCap = "round";
  context.lineJoin = "round";
  const x = (index: number) => points[index] * width;
  const y = (index: number) => points[index + 1] * height;
  const thickness = (index: number) => Math.max(0.6, stroke.width * scale * (0.5 + (points[index + 2] || 0.5)));
  if (points.length === 3) {
    context.beginPath();
    context.arc(x(0), y(0), thickness(0) / 2, 0, Math.PI * 2);
    context.fill();
    return;
  }
  // Each segment is its own path so pressure can change the width along the stroke;
  // curving through the midpoints keeps fast handwriting from looking like a polygon.
  let fromX = x(0);
  let fromY = y(0);
  for (let i = 3; i < points.length; i += 3) {
    const last = i + 3 >= points.length;
    const toX = last ? x(i) : (x(i) + x(i + 3)) / 2;
    const toY = last ? y(i) : (y(i) + y(i + 3)) / 2;
    context.lineWidth = thickness(i);
    context.beginPath();
    context.moveTo(fromX, fromY);
    context.quadraticCurveTo(x(i), y(i), toX, toY);
    context.stroke();
    fromX = toX;
    fromY = toY;
  }
};

const fit = (canvas: HTMLCanvasElement) => {
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.round(canvas.clientWidth * ratio);
  const height = Math.round(canvas.clientHeight * ratio);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  return { width, height };
};

/** Enough to tell whether a stroke already on the canvas is the same one. */
const strokeKey = (stroke: Stroke) => `${stroke.id}:${stroke.points.length}:${stroke.color}:${stroke.width}`;

const newStrokeId = () =>
  `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

export default function BoardCanvas({ strokes, live, liveVersion, tool = "pen", onDraw, onToggleTool, className }: Props) {
  const baseRef = useRef<HTMLCanvasElement>(null);
  const liveRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef<{ pointerId: number; id: string; byFinger: boolean } | null>(null);
  const penSeen = useRef(false);
  const repaint = useRef(0);
  const lastKept = useRef<{ x: number; y: number } | null>(null);
  const painted = useRef<{ width: number; height: number; strokes: string[] }>({ width: 0, height: 0, strokes: [] });
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const twoFingers = useRef<{ at: number; ok: boolean } | null>(null);

  const paintBase = useCallback(() => {
    const canvas = baseRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const { width, height } = fit(canvas);
    // Finishing a stroke adds one stroke to the end of the list. Painting only that one, on
    // top of what is there, costs the same however full the board is; wiping the board and
    // painting every stroke again cost more with each line written, and showed as a hitch
    // on every screen each time a stroke ended. Everything is painted again only when the
    // list changed some other way (an erasure, a cleared or different page) or the size did.
    const before = painted.current;
    const onlyAdded =
      before.width === width &&
      before.height === height &&
      before.strokes.length <= strokes.length &&
      before.strokes.every((key, index) => key === strokeKey(strokes[index]));
    if (!onlyAdded) {
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
    }
    for (let index = onlyAdded ? before.strokes.length : 0; index < strokes.length; index += 1) {
      drawStroke(context, strokes[index], width, height);
    }
    painted.current = { width, height, strokes: strokes.map(strokeKey) };
  }, [strokes]);

  const paintLive = useCallback(() => {
    const canvas = liveRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const { width, height } = fit(canvas);
    context.clearRect(0, 0, width, height);
    for (const stroke of live.values()) drawStroke(context, stroke, width, height);
  }, [live]);

  useEffect(() => {
    paintBase();
  }, [paintBase]);

  useEffect(() => {
    const frame = requestAnimationFrame(paintLive);
    return () => cancelAnimationFrame(frame);
  }, [paintLive, liveVersion]);

  useEffect(() => {
    const canvas = baseRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(() => {
      paintBase();
      paintLive();
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [paintBase, paintLive]);

  // On an iPad, Safari can take a stylus stroke for itself before the page hears of it: a
  // downward drag becomes a scroll, and a drag that starts near text becomes a selection.
  // The stroke is then cancelled or never starts. `touch-action: none` alone does not stop
  // it there; the touch events have to be refused as well, which only a non-passive listener
  // can do.
  const writable = Boolean(onDraw);
  useEffect(() => {
    const canvas = liveRef.current;
    if (!canvas || !writable) return;
    const refuse = (event: Event) => event.preventDefault();
    const events = ["touchstart", "touchmove", "touchend", "gesturestart", "selectstart", "contextmenu"];
    for (const name of events) canvas.addEventListener(name, refuse, { passive: false });
    return () => {
      for (const name of events) canvas.removeEventListener(name, refuse);
    };
  }, [writable]);

  const position = (event: { clientX: number; clientY: number }) => {
    const box = liveRef.current!.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)),
      y: Math.min(1, Math.max(0, (event.clientY - box.top) / box.height)),
    };
  };

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!onDraw) return;
    if (event.pointerType === "touch") {
      fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (fingers.current.size === 2) {
        twoFingers.current = { at: performance.now(), ok: true };
        // The first finger may have begun a stroke before the second arrived: it was never meant.
        // Only a finger's stroke, though: two parts of a resting palm also count as two fingers,
        // and they must never cancel what the pen is writing.
        const begun = drawing.current;
        if (begun?.byFinger) {
          drawing.current = null;
          if (begun.id) onDraw({ type: "cancel", id: begun.id });
        }
      } else if (fingers.current.size > 2 && twoFingers.current) {
        twoFingers.current.ok = false;
      }
      if (fingers.current.size >= 2) return;
    }
    if (drawing.current) return;
    if (event.pointerType === "pen") penSeen.current = true;
    if (event.pointerType === "touch" && penSeen.current) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const { x, y } = position(event);
    // Barrel button or the stylus's eraser end erases whatever tool is selected.
    const erasing = tool === "eraser" || event.buttons === 32;
    const id = erasing ? "" : newStrokeId();
    drawing.current = { pointerId: event.pointerId, id, byFinger: event.pointerType === "touch" };
    if (erasing) onDraw({ type: "erase", x, y });
    else {
      lastKept.current = { x, y };
      onDraw({ type: "start", id, x, y, pressure: event.pointerType === "pen" ? event.pressure || 0.5 : 0.5 });
    }
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const finger = fingers.current.get(event.pointerId);
    if (finger && twoFingers.current) {
      if (Math.hypot(event.clientX - finger.x, event.clientY - finger.y) > twoFingerSlidePx) twoFingers.current.ok = false;
    }
    const current = drawing.current;
    if (!onDraw || !current || current.pointerId !== event.pointerId) return;
    event.preventDefault();
    // A tablet reports several pen positions per frame; using all of them is what makes writing smooth.
    const samples = event.nativeEvent.getCoalescedEvents?.() ?? [];
    const events = samples.length ? samples : [event.nativeEvent];
    if (!current.id) {
      const { x, y } = position(events[events.length - 1]);
      onDraw({ type: "erase", x, y });
      return;
    }
    const points: number[] = [];
    for (const sample of events) {
      const { x, y } = position(sample);
      // A stylus reports up to 240 positions a second, most of them a fraction of a pixel
      // from the last. Those add nothing to the line and a great deal to its size.
      const from = lastKept.current;
      if (from && Math.hypot(x - from.x, (y - from.y) / boardAspect) < minStepOfWidth) continue;
      lastKept.current = { x, y };
      points.push(x, y, event.pointerType === "pen" ? sample.pressure || 0.5 : 0.5);
    }
    if (points.length === 0) return;
    onDraw({ type: "move", id: current.id, points });
    // The stroke being written is in `live` already, as an object that has just grown: repaint
    // it here, once per frame, without waiting for (or causing) a render.
    if (!repaint.current) {
      repaint.current = requestAnimationFrame(() => {
        repaint.current = 0;
        paintLive();
      });
    }
  };

  const finish = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (fingers.current.delete(event.pointerId) && fingers.current.size === 0 && twoFingers.current) {
      const tap = twoFingers.current;
      twoFingers.current = null;
      if (tap.ok && event.type !== "pointercancel" && performance.now() - tap.at <= twoFingerTapMs) onToggleTool?.();
    }
    const current = drawing.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drawing.current = null;
    if (current.id) onDraw?.({ type: "end", id: current.id });
  };

  return (
    <div
      className={className}
      style={{
        aspectRatio: String(boardAspect),
        position: "relative",
        userSelect: "none",
        WebkitUserSelect: "none",
        WebkitTouchCallout: "none",
        ...(onDraw ? { touchAction: "none" } : {}),
      }}
    >
      <canvas ref={baseRef} className="absolute inset-0 h-full w-full rounded-lg" />
      <canvas
        ref={liveRef}
        className="absolute inset-0 h-full w-full rounded-lg"
        style={{ touchAction: onDraw ? "none" : "auto", cursor: onDraw ? "crosshair" : "default" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finish}
        onPointerCancel={finish}
      />
    </div>
  );
}
