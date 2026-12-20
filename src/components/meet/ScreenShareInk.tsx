"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { inkColors, inkGrid, inkPoint, maxInkPoints, sampleInk, videoContentBox, type Box, type InkColor, type InkStroke } from "@/lib/screenShareInk";
import type { ScreenShareInkController } from "./useScreenShareInk";

const button = "rounded-md border border-white/25 bg-neutral-950/90 px-2 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-neutral-800";
const penLabels = ["Yellow pen", "Pink pen", "Blue pen", "White pen"] as const;
type ActiveStroke = { pointerId: number; stroke: InkStroke; lastSent: number };
function InkPath({ stroke }: { stroke: InkStroke }) {
  const [x, y] = stroke.points;
  let path = `M${x},${y}`;
  if (stroke.points.length === 2) path += "l0.001,0";
  for (let i = 2; i < stroke.points.length; i += 2) path += ` L${stroke.points[i]},${stroke.points[i+1]}`;
  return <path d={path} fill="none" stroke={stroke.color} strokeWidth={3}
    vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" />;
}

export default function ScreenShareInk({ feed, ink }: { feed: string; ink: ScreenShareInkController }) {
  const root = useRef<HTMLDivElement>(null);
  const drawing = useRef<ActiveStroke | null>(null);
  const { t } = useI18n();
  const [box, setBox] = useState<Box | null>(null);
  const [draw, setDraw] = useState(false);
  const [color, setColor] = useState<InkColor>(inkColors[0]);
  const [local, setLocal] = useState<InkStroke | null>(null);
  const enabled = draw && ink.canDraw;

  useEffect(() => {
    const el = root.current;
    const video = el?.parentElement?.querySelector("video");
    if (!el || !video) return;
    const measure = () => {
      const { width, height } = el.getBoundingClientRect();
      setBox(videoContentBox(width, height, video.videoWidth, video.videoHeight));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    video.addEventListener("loadedmetadata", measure);
    video.addEventListener("resize", measure);
    measure();
    return () => {
      observer.disconnect();
      video.removeEventListener("loadedmetadata", measure);
      video.removeEventListener("resize", measure);
    };
  }, [feed]);

  const point = (event: PointerEvent<SVGSVGElement>) => {
    const b = event.currentTarget.getBoundingClientRect();
    return inkPoint(event.clientX - b.left, event.clientY - b.top, b.width, b.height);
  };
  const onStart = (event: PointerEvent<SVGSVGElement>) => {
    if (!enabled || event.button !== 0 || drawing.current) return;
    event.preventDefault();
    const stroke = { id: crypto.randomUUID(), color, points: point(event) };
    drawing.current = { pointerId: event.pointerId, stroke, lastSent: performance.now() };
    event.currentTarget.setPointerCapture(event.pointerId);
    setLocal(stroke);
    ink.preview(feed, stroke);
  };
  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    const current = drawing.current;
    if (!enabled || !current || current.pointerId !== event.pointerId) return;
    const next = point(event), points = current.stroke.points;
    if (Math.hypot(next[0] - points[points.length - 2], next[1] - points[points.length - 1]) < 18) return;
    current.stroke = {
      ...current.stroke,
      points: [...(points.length >= maxInkPoints * 2 ? sampleInk(points, maxInkPoints - 20) : points), ...next],
    };
    setLocal(current.stroke);
    const now = performance.now();
    if (now - current.lastSent >= 70) {
      ink.preview(feed, current.stroke);
      current.lastSent = now;
    }
  };
  const onFinish = (event: PointerEvent<SVGSVGElement>, cancelled = false) => {
    const current = drawing.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drawing.current = null;
    setLocal(null);
    if (!cancelled && enabled) ink.finish(feed, current.stroke);
  };
  const strokes = ink.strokes(feed);
  return <div ref={root} className="pointer-events-none absolute inset-0">
    {box && <svg aria-hidden="true" className={`absolute overflow-hidden ${enabled ? "pointer-events-auto cursor-crosshair touch-none" : ""}`}
      style={box} viewBox={`0 0 ${inkGrid} ${inkGrid}`} preserveAspectRatio="none"
      onPointerDown={onStart} onPointerMove={onMove} onPointerUp={onFinish}
      onPointerCancel={event => onFinish(event, true)} onLostPointerCapture={event => onFinish(event, true)}>
      {strokes.map(stroke => <InkPath key={stroke.id} stroke={stroke} />)}
      {local && enabled && <InkPath stroke={local} />}
    </svg>}
    {ink.canDraw && box && <div className="absolute left-2 top-2 z-20 flex flex-wrap items-center gap-1">
      <button className={`${button} pointer-events-auto`} type="button" aria-pressed={enabled}
        onClick={() => { drawing.current = null; setLocal(null); setDraw(!draw); }}>
        {enabled ? t("Done annotating") : t("Annotate share")}
      </button>
      {enabled && <>
        {inkColors.map((value, index) => (
          <button key={value} type="button" className={`${button} pointer-events-auto`}
            aria-label={t(penLabels[index])} aria-pressed={color === value} onClick={() => setColor(value)}>
            <span className={`block h-3 w-3 rounded-full ${color === value ? "ring-2 ring-white ring-offset-2 ring-offset-neutral-950" : ""}`} style={{ backgroundColor: value }} />
          </button>
        ))}
        <button type="button" className={`${button} pointer-events-auto disabled:opacity-50`} disabled={!strokes.length}
          onClick={() => { drawing.current = null; setLocal(null); ink.clear(feed); }}>
          {t("Clear share ink")}
        </button>
      </>}
    </div>}
  </div>;
}
