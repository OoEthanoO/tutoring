"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RoomEvent, Track, type LocalVideoTrack, type Room } from "livekit-client";

/**
 * Pausing a screen share. The share stays published, but its live picture is
 * replaced by a still of the last one, so the class, the recording and anyone
 * joining late see that still and nothing the tutor does meanwhile. The media
 * library then holds only the still, so a reconnection cannot send the live
 * screen either. The share's own sound is muted too.
 */

type ShareTrack = Pick<LocalVideoTrack, "mediaStreamTrack" | "attachedElements" | "replaceTrack">;
type SoundTrack = { isMuted: boolean; mute: () => Promise<unknown>; unmute: () => Promise<unknown> };
export type PausedShare = { live: MediaStreamTrack; resume: () => Promise<void>; end: () => void };

const pictureOf = (video: HTMLVideoElement) => video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= 2;

/** The picture being shared now: from the page if it is on screen, otherwise from a hidden player. */
async function currentPicture(share: ShareTrack): Promise<{ video: HTMLVideoElement; done: () => void }> {
  const shown = share.attachedElements.find(
    (element): element is HTMLVideoElement => element instanceof HTMLVideoElement && pictureOf(element)
  );
  if (shown) return { video: shown, done: () => {} };
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = new MediaStream([share.mediaStreamTrack]);
  const done = () => { video.pause(); video.srcObject = null; };
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("No picture to pause on.")), 4000);
      video.onloadeddata = () => { clearTimeout(timer); resolve(); };
      void video.play().catch(() => undefined);
    });
    return { video, done };
  } catch (error) {
    done();
    throw error;
  }
}

/** A small label in the corner of the still, so nobody thinks the class has frozen. */
function drawPausedLabel(context: CanvasRenderingContext2D, height: number, text: string) {
  const size = Math.max(16, Math.round(height / 45));
  context.font = `600 ${size}px system-ui, sans-serif`;
  context.textBaseline = "middle";
  const box = { x: size, y: size, width: context.measureText(text).width + size * 3, height: size * 2 };
  context.fillStyle = "rgba(0, 0, 0, 0.75)";
  context.fillRect(box.x, box.y, box.width, box.height);
  context.fillStyle = "#fff";
  const bar = size / 4;
  context.fillRect(box.x + size * 0.75, box.y + size * 0.6, bar, size * 0.8);
  context.fillRect(box.x + size * 0.75 + bar * 2, box.y + size * 0.6, bar, size * 0.8);
  context.fillText(text, box.x + size * 2.1, box.y + box.height / 2);
}

export async function pauseShare(share: ShareTrack, sound: SoundTrack | undefined, label: string): Promise<PausedShare> {
  const live = share.mediaStreamTrack;
  const picture = await currentPicture(share);
  const still = document.createElement("canvas");
  const output = document.createElement("canvas");
  try {
    still.width = output.width = picture.video.videoWidth;
    still.height = output.height = picture.video.videoHeight;
    const context = still.getContext("2d");
    if (!context) throw new Error("No picture to pause on.");
    context.drawImage(picture.video, 0, 0, still.width, still.height);
    drawPausedLabel(context, still.height, label);
  } finally {
    picture.done();
  }
  const paint = output.getContext("2d");
  if (!paint) throw new Error("No picture to pause on.");
  const frozen = output.captureStream(5).getVideoTracks()[0];
  if ("contentHint" in frozen) frozen.contentHint = live.contentHint || "text";
  // A canvas only sends a picture when it is drawn on. Keep drawing it, so late joiners get one.
  const draw = () => paint.drawImage(still, 0, 0);
  draw();
  const timer = setInterval(draw, 1000);
  const stopStill = () => { clearInterval(timer); frozen.stop(); };
  const end = () => { stopStill(); live.stop(); };

  // The share may have been stopped, or replaced, while the picture was being taken.
  if (live.readyState !== "live" || share.mediaStreamTrack !== live) {
    stopStill();
    throw new Error("The share has ended.");
  }
  const quiet = sound && !sound.isMuted ? sound : undefined;
  try {
    await quiet?.mute();
    // `true`: the library must not stop the live track, which resuming needs.
    await share.replaceTrack(frozen, true);
  } catch (error) {
    stopStill();
    await quiet?.unmute().catch(() => undefined);
    throw error;
  }
  return {
    live,
    end,
    resume: async () => {
      await share.replaceTrack(live, false);
      stopStill();
      await quiet?.unmute();
    },
  };
}

/** Pause and resume for this device's own screen share. */
export function useSharePause(room: Room | null, label: string) {
  const [paused, setPaused] = useState(false);
  const [changing, setChanging] = useState(false);
  const current = useRef<PausedShare | null>(null);
  const working = useRef(false);
  const roomNow = useRef(room);

  useEffect(() => {
    roomNow.current = room;
    if (!room) return;
    const forget = () => {
      current.current?.end();
      current.current = null;
      setPaused(false);
    };
    const unpublished = (publication: { source: Track.Source; track?: { mediaStreamTrack: MediaStreamTrack } }) => {
      // A reconnection also unpublishes for a moment, but keeps the still running.
      if (publication.source === Track.Source.ScreenShare && publication.track?.mediaStreamTrack.readyState !== "live") forget();
    };
    room.on(RoomEvent.LocalTrackUnpublished, unpublished);
    return () => {
      room.off(RoomEvent.LocalTrackUnpublished, unpublished);
      if (roomNow.current === room) roomNow.current = null;
      forget();
    };
  }, [room]);

  const toggle = useCallback(async () => {
    const participant = room?.localParticipant;
    if (!room || !participant || working.current) return;
    working.current = true;
    setChanging(true);
    try {
      if (current.current) {
        await current.current.resume();
        current.current = null;
        setPaused(false);
        return;
      }
      const publication = participant.getTrackPublication(Track.Source.ScreenShare);
      const share = publication?.videoTrack as LocalVideoTrack | undefined;
      if (!share) return;
      const held = await pauseShare(share, participant.getTrackPublication(Track.Source.ScreenShareAudio)?.audioTrack as SoundTrack | undefined, label);
      if (roomNow.current !== room || participant.getTrackPublication(Track.Source.ScreenShare)?.videoTrack !== share) {
        held.end(); // left, or stopped sharing, meanwhile
        return;
      }
      current.current = held;
      setPaused(true);
      // The browser's own "Stop sharing" ends the live track, which the library no longer watches.
      const ended = () => { if (current.current === held) void participant.setScreenShareEnabled(false); };
      held.live.addEventListener("ended", ended, { once: true });
      if (held.live.readyState === "ended") ended();
    } finally {
      working.current = false;
      setChanging(false);
    }
  }, [room, label]);

  return { paused, changing, toggle };
}