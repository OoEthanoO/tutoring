import type { ScreenShareCaptureOptions, TrackPublishOptions } from "livekit-client";

export const isSafari = (userAgent = navigator.userAgent) =>
  /^((?!chrome|chromium|android|crios|fxios|edg).)*safari/i.test(userAgent);

export function screenShareCaptureOptions(userAgent: string): ScreenShareCaptureOptions {
  return {
    audio: true,
    contentHint: "detail",
    // LiveKit treats zero as uncapped. Safari can reduce the capture to 640px
    // if it receives a size constraint, including LiveKit's 1080p default.
    resolution: isSafari(userAgent) ? { width: 0, height: 0 } : { width: 2560, height: 1440, frameRate: 15 },
  };
}

// These screen-only settings favor thin glyphs over extra frames.
export const screenSharePublishOptions: TrackPublishOptions = {
  screenShareEncoding: { maxBitrate: 6_000_000, maxFramerate: 15 },
  simulcast: false,
  degradationPreference: "maintain-resolution",
};
