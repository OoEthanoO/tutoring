import type { ScreenShareCaptureOptions, TrackPublishOptions } from "livekit-client";

export const isSafari = (userAgent = navigator.userAgent) =>
  /^((?!chrome|chromium|android|crios|fxios|edg).)*safari/i.test(userAgent);

export function screenShareCaptureOptions(userAgent: string): ScreenShareCaptureOptions {
  return {
    audio: true,
    contentHint: "text",
    // LiveKit treats zero as uncapped. Safari can reduce the capture to 640px
    // if it receives a size constraint, including LiveKit's 1080p default.
    resolution: isSafari(userAgent) ? { width: 0, height: 0 } : { width: 3840, height: 2160, frameRate: 15 },
  };
}

// LiveKit forwards a copy to each subscriber. Leave room for audio, cameras,
// transport overhead and other traffic on the Windows host. Count connections
// (including companion devices), not just unique names or enrollment records.
const roomBudget = 56_000_000;
function textEncoding(viewers: number) {
  const maxBitrate = Math.min(16_000_000, Math.floor(roomBudget / Math.max(1, viewers)));
  return {
    maxBitrate,
    maxFramerate: Math.max(3, Math.min(15, Math.floor(maxBitrate / 550_000))),
    priority: "high" as const,
  };
}

export function screenSharePublishOptions(viewers: number): TrackPublishOptions {
  return {
    screenShareEncoding: textEncoding(viewers),
    simulcast: false,
    degradationPreference: "maintain-resolution",
  };
}

// Update only the single screen encoding. Preserve LiveKit's active state,
// codec, transaction ID and any browser-specific settings.
export async function updateScreenEncoding(sender: RTCRtpSender, viewers: number) {
  const params = sender.getParameters();
  if (params.encodings.length !== 1) return;
  const encoding = params.encodings[0];
  if (encoding.active === false) return;
  const { maxBitrate, maxFramerate } = textEncoding(viewers);
  if (encoding.maxBitrate === maxBitrate && encoding.maxFramerate === maxFramerate) return;
  encoding.maxBitrate = maxBitrate;
  encoding.maxFramerate = maxFramerate;
  await sender.setParameters(params);
}
