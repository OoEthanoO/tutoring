"use client";

import { useEffect, useMemo, useRef, useState, type SyntheticEvent } from "react";
import { RoomEvent, Track, type Participant, type Room, type Track as MediaTrack } from "livekit-client";
import { isSafari, preferNativeScreenCapture, updateScreenEncoding } from "./screenShare";
import { identityUserId } from "@/lib/meetRules";
import BoardCanvas, { type DrawEvent } from "@/components/meet/BoardCanvas";
import type { Stroke } from "@/lib/whiteboard";
import { useI18n } from "@/lib/i18n/I18nProvider";

/**
 * What is happening in a room, read from the media connection, and the stage
 * that shows it. Shared by the class-room page and the recording view, so a
 * recording shows what the class saw.
 */

export type Person = {
  userId: string;
  name: string;
  staff: boolean;
  micOn: boolean;
  speaking: boolean;
  isLocal: boolean;
  devices: number;
};

type VideoFeed = { key: string; name: string; track: MediaTrack; isLocal: boolean };
type AudioFeed = { key: string; track: MediaTrack };

export type RoomMedia = { people: Person[]; screens: VideoFeed[]; cameras: VideoFeed[]; audio: AudioFeed[] };

const refreshOn = [
  RoomEvent.ParticipantConnected,
  RoomEvent.ParticipantDisconnected,
  RoomEvent.TrackSubscribed,
  RoomEvent.TrackUnsubscribed,
  RoomEvent.TrackMuted,
  RoomEvent.TrackUnmuted,
  RoomEvent.LocalTrackPublished,
  RoomEvent.LocalTrackUnpublished,
  RoomEvent.ActiveSpeakersChanged,
  RoomEvent.ParticipantPermissionsChanged,
  RoomEvent.ConnectionStateChanged,
  RoomEvent.Reconnected,
] as const;

const readMedia = (room: Room): RoomMedia => {
  const people = new Map<string, Person>();
  const screens: VideoFeed[] = [];
  const cameras: VideoFeed[] = [];
  const audio: AudioFeed[] = [];
  const participants: Participant[] = [room.localParticipant, ...room.remoteParticipants.values()];
  for (const participant of participants) {
    const userId = identityUserId(participant.identity);
    if (!userId) continue; // the recorder
    const isLocal = participant === room.localParticipant;
    const name = participant.name || "Guest";
    const existing = people.get(userId);
    people.set(userId, {
      userId,
      name,
      staff: (existing?.staff ?? false) || participant.permissions?.canPublishData === true,
      micOn: (existing?.micOn ?? false) || participant.isMicrophoneEnabled,
      speaking: (existing?.speaking ?? false) || participant.isSpeaking,
      isLocal: (existing?.isLocal ?? false) || isLocal,
      devices: (existing?.devices ?? 0) + 1,
    });
    const screen = participant.getTrackPublication(Track.Source.ScreenShare);
    if (screen?.videoTrack && !screen.isMuted) {
      screens.push({ key: screen.trackSid, name, track: screen.videoTrack, isLocal });
    }
    const camera = participant.getTrackPublication(Track.Source.Camera);
    if (camera?.videoTrack && !camera.isMuted) {
      cameras.push({ key: camera.trackSid, name, track: camera.videoTrack, isLocal });
    }
    if (!isLocal) {
      for (const publication of participant.audioTrackPublications.values()) {
        if (publication.audioTrack) audio.push({ key: publication.trackSid, track: publication.audioTrack });
      }
    }
  }
  return {
    people: [...people.values()].sort((a, b) => Number(b.staff) - Number(a.staff) || a.name.localeCompare(b.name)),
    screens,
    cameras,
    audio,
  };
};

const emptyMedia: RoomMedia = { people: [], screens: [], cameras: [], audio: [] };

export function useRoomMedia(room: Room | null): RoomMedia {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!room) return;
    const bump = () => setVersion((value) => value + 1);
    for (const event of refreshOn) room.on(event, bump);
    return () => {
      for (const event of refreshOn) room.off(event, bump);
    };
  }, [room]);
  const share = room?.localParticipant.getTrackPublication(Track.Source.ScreenShare)?.videoTrack;
  const screenTrack = share?.mediaStreamTrack;
  useEffect(() => {
    if (screenTrack && !("canvas" in screenTrack) && isSafari()) return preferNativeScreenCapture(screenTrack);
  }, [screenTrack]);
  const sender = share?.sender;
  const viewers = room?.remoteParticipants.size ?? 0;
  useEffect(() => {
    if (!share || !sender) return;
    // Some browsers ignore the text hint. Retain the detail hint there.
    const source = share.mediaStreamTrack;
    if ("contentHint" in source && !source.contentHint) source.contentHint = "detail";
    let active = true;
    let retry: ReturnType<typeof setTimeout>;
    const adjust = async (again: boolean) => {
      try {
        await updateScreenEncoding(sender, viewers);
      } catch {
        // Negotiation can invalidate an RTP transaction. Keep the current
        // stream running if the browser also rejects a fresh set of parameters.
        if (active && again) retry = setTimeout(() => void adjust(false), 1000);
      }
    };
    const timer = setTimeout(() => void adjust(true), 400);
    return () => { active = false; clearTimeout(timer); clearTimeout(retry); };
  }, [share, sender, viewers]);
  // `version` is what says the room changed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (room ? readMedia(room) : emptyMedia), [room, version]);
}

type Dimensions = { width: number; height: number };
type ScreenFocus = "all" | "left" | "right" | "native" | 1.5 | 2;

// A local video element previews capture pixels. Only outbound RTP stats
// tell the presenter whether the encoder is sending a smaller picture.
function ScreenResolution({ track, local, width, height }: Dimensions & { track: MediaTrack; local: boolean }) {
  const { t } = useI18n();
  const [sent, setSent] = useState<Dimensions | null>(null);
  useEffect(() => {
    if (!local) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function sample() {
      let frame: Dimensions | null = null;
      try {
        const report = await track.getRTCStatsReport();
        report?.forEach(stat => {
          if (stat.type === "outbound-rtp" && stat.kind !== "audio" && stat.frameWidth > 0 && stat.frameHeight > 0
              && (!frame || stat.frameWidth > frame.width)) {
            frame = { width: stat.frameWidth, height: stat.frameHeight };
          }
        });
      } catch { /* Browsers may withhold sender stats. Show only known dimensions. */ }
      if (!disposed) {
        setSent(frame);
        timer = setTimeout(sample, 3000);
      }
    }
    void sample();
    return () => { disposed = true; clearTimeout(timer); };
  }, [local, track]);
  return <output aria-live="off" className="pointer-events-none absolute bottom-2 left-2 z-10 rounded bg-neutral-900/90 px-2 py-1 text-xs text-white">
    {local ? t("Captured: {width} × {height}", { width, height }) : t("Screen received: {width} × {height}", { width, height })}
    {local && sent && <> · {t("Sent: {width} × {height}", { width: sent.width, height: sent.height })}</>}
  </output>;
}

function Video({ track, mirrored = false, className, onDimensions, size }: {
  size?: { width: number; height: number };
  track: MediaTrack; mirrored?: boolean; className?: string; onDimensions?: (width: number, height: number) => void;
}) {
  const dimensions = (event: SyntheticEvent<HTMLVideoElement>) => {
    const { videoWidth, videoHeight } = event.currentTarget;
    if (videoWidth > 0 && videoHeight > 0) onDimensions?.(videoWidth, videoHeight);
  };
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    track.attach(element);
    return () => {
      track.detach(element);
    };
  }, [track]);
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted
      onLoadedMetadata={onDimensions ? dimensions : undefined}
      onResize={onDimensions ? dimensions : undefined}
      className={className}
      style={mirrored ? { transform: "scaleX(-1)" } : size}
    />
  );
}

function Audio({ track }: { track: MediaTrack }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    track.attach(element);
    return () => {
      track.detach(element);
    };
  }, [track]);
  return <audio ref={ref} autoPlay />;
}

/** Everyone else's microphones and any shared screen's sound. */
export function RoomAudio({ media, silent = false }: { media: RoomMedia; silent?: boolean }) {
  if (silent) return null;
  return (
    <>
      {media.audio.map((feed) => (
        <Audio key={feed.key} track={feed.track} />
      ))}
    </>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("") || "?";

export type StageBoard = {
  open: boolean;
  strokes: Stroke[];
  live: Map<string, Stroke>;
  liveVersion: number;
  tool?: "pen" | "eraser";
  onDraw?: (event: DrawEvent) => void;
  onToggleTool?: () => void;
  /** Full board: this device shows only the board, as large as the screen allows. */
  maximized?: boolean;
};

/**
 * The middle of the room: a shared screen, the whiteboard, or both side by
 * side; the tutor's camera in the corner; and when nothing is being shown,
 * the people in the room.
 */
export function Stage({
  media, board, allowScreenFullscreen = false, showScreenDimensions = false,
}: {
  media: RoomMedia;
  board: StageBoard;
  allowScreenFullscreen?: boolean;
  showScreenDimensions?: boolean;
}) {
  const { t } = useI18n();
  const maximized = board.open && board.maximized === true;
  // A full board has the stage to itself: no shared screen beside it and no camera over the corner it is drawn in.
  const screen = maximized ? null : (media.screens[0] ?? null);
  const showing = Boolean(screen) || board.open;
  const [focusedScreenKey, setFocusedScreenKey] = useState<string | null>(null);
  const [screenSize, setScreenSize] = useState<{ feed: string; width: number; height: number } | null>(null);
  const [focus, setFocus] = useState<ScreenFocus>("all");
  const viewport = useRef<HTMLDivElement>(null);
  const rightAnchor = useRef(false);
  const fullscreen = screen !== null && focusedScreenKey === screen.key;
  const dimensions = screenSize?.feed === screen?.key ? screenSize : null;
  const nativeSize = fullscreen && focus === "native" && dimensions
    ? {width: dimensions.width, height: dimensions.height} : undefined;
  useEffect(() => {
    const container = viewport.current;
    if (!container || !fullscreen) return;
    const align = () => {
      // Keep the selected window's leading edge visible when zooming further.
      if (focus === "all" || focus === "left") rightAnchor.current = false;
      if (focus === "right") rightAnchor.current = true;
      container.scrollLeft = focus === "right" ? container.scrollWidth
        : rightAnchor.current ? container.scrollWidth / 2 : 0;
      container.scrollTop = 0;
    };
    align();
    window.addEventListener("resize", align);
    return () => window.removeEventListener("resize", align);
  }, [focus, fullscreen, dimensions?.width, dimensions?.height]);
  useEffect(() => {
    if (!fullscreen) return;
    const leaveFullscreen = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setFocusedScreenKey(null);
    };
    window.addEventListener("keydown", leaveFullscreen);
    return () => window.removeEventListener("keydown", leaveFullscreen);
  }, [fullscreen]);
  return (
    <div className="relative flex h-full min-h-0 w-full items-center justify-center gap-3 overflow-hidden">
      {screen ? (
        <div className={fullscreen
          ? "fixed inset-0 z-50 flex h-full w-full flex-col overflow-hidden bg-black"
          : `relative flex h-full min-w-0 items-center justify-center ${board.open ? "w-1/2" : "w-full"}`}>
          <div ref={viewport} className="h-full min-h-0 w-full overflow-auto overscroll-contain" tabIndex={fullscreen ? 0 : undefined}>
            <Video key={screen.key} track={screen.track} size={nativeSize}
              className={`mx-auto max-w-none bg-black object-contain ${
                !fullscreen || focus === "all" ? "h-full w-full rounded-lg"
                : focus === "native" ? "h-auto w-auto"
                : focus === 1.5 ? "h-[150%] w-[150%]"
                : focus === 2 ? "h-[200%] w-[200%]"
                : "h-auto min-h-full w-[200%]"
              }`}
              onDimensions={showScreenDimensions || allowScreenFullscreen
                ? (width, height) => setScreenSize({ feed: screen.key, width, height }) : undefined} />
          </div>
          {showScreenDimensions && dimensions && !fullscreen && (
            <ScreenResolution key={screen.key} track={screen.track} local={screen.isLocal}
              width={dimensions.width} height={dimensions.height}/>
          )}
          {allowScreenFullscreen && (
            <div className={fullscreen ? "order-first flex shrink-0 flex-wrap items-center justify-center gap-1 bg-neutral-950 p-1.5"
              : "absolute top-2 right-2 z-10 flex max-w-[95%] flex-wrap justify-end gap-1"}>
              <button type="button" aria-pressed={fullscreen}
                className="rounded bg-neutral-900 px-2.5 py-1.5 text-xs font-semibold text-white shadow ring-1 ring-white/20 hover:bg-neutral-700"
                onClick={() => { setFocus("all"); setFocusedScreenKey(fullscreen ? null : screen.key); }}>
                {fullscreen ? t("Back to class view") : t("Enlarge screen share")}
              </button>
              {fullscreen && ([
                ["all", t("Fit")], ["left", t("Left window")], ["right", t("Right window")],
                [1.5, "150%"], [2, "200%"], ["native", t("Actual size")],
              ] as const).map(([value, label]) => (
                <button key={value} type="button" aria-pressed={focus === value}
                  disabled={value === "native" && !dimensions}
                  className="rounded bg-neutral-800 px-3 py-2 text-xs text-white hover:bg-neutral-700 aria-pressed:bg-emerald-700 disabled:opacity-50"
                  onClick={() => setFocus(value)}>{label}</button>
              ))}
            </div>
          )}
        </div>
      ) : null}
      {board.open ? (
        <div className={`flex h-full min-w-0 items-center justify-center ${screen ? "w-1/2" : "w-full"}`}>
          <BoardCanvas
            strokes={board.strokes}
            live={board.live}
            liveVersion={board.liveVersion}
            tool={board.tool}
            onDraw={board.onDraw}
            onToggleTool={board.onToggleTool}
            className={`max-h-full w-full bg-white shadow-lg rounded-lg ${
              maximized ? "max-w-[calc((100dvh-3.5rem)*1.6)]" : "max-w-[calc((100vh-11rem)*1.6)]"
            }`}
          />
        </div>
      ) : null}
      {!showing ? (
        <div className="flex max-h-full flex-wrap content-center items-center justify-center gap-4 overflow-auto p-4">
          {media.cameras.map((camera) => (
            <div key={camera.key} className="relative overflow-hidden rounded-xl bg-neutral-800">
              <Video track={camera.track} mirrored={camera.isLocal} className="h-56 w-80 object-cover" />
              <span className="absolute bottom-2 left-2 rounded bg-black/60 px-2 py-0.5 text-xs text-white">{camera.name}</span>
            </div>
          ))}
          {media.people.map((person) => (
            <div
              key={person.userId}
              className={`flex h-32 w-40 flex-col items-center justify-center gap-2 rounded-xl bg-neutral-800 px-3 text-center ring-2 ${
                person.speaking ? "ring-emerald-400" : "ring-transparent"
              }`}
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-neutral-600 text-base font-semibold text-white">
                {initials(person.name)}
              </span>
              <span className="line-clamp-2 text-xs text-neutral-200">
                {person.name}
                {person.staff ? t(" · Tutor") : ""}
              </span>
            </div>
          ))}
        </div>
      ) : maximized ? null : (
        <div className="absolute bottom-2 right-2 flex gap-2">
          {media.cameras.map((camera) => (
            <div key={camera.key} className="relative overflow-hidden rounded-lg bg-neutral-800 shadow-lg ring-1 ring-white/20">
              <Video track={camera.track} mirrored={camera.isLocal} className="h-28 w-44 object-cover" />
              <span className="absolute bottom-1 left-1 rounded bg-black/60 px-1.5 py-0.5 text-xs text-white">{camera.name}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
