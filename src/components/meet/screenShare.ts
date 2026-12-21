import type { ScreenShareCaptureOptions, TrackPublishOptions } from "livekit-client";

export const isSafari = (userAgent = navigator.userAgent) =>
  /^((?!chrome|chromium|android|crios|fxios|edg).)*safari/i.test(userAgent);

// LiveKit forwards video constraints directly when resolution is zero.
// Keep Safari's picker unconstrained in size until it knows the selected
// display/window. In particular, older WebKit can start with a 640×480 preset.
const nativeVideo: { displaySurface?: "monitor" | "window" | "browser"; resizeMode: ConstrainDOMString } = {
  resizeMode: { ideal: "none" },
};

export function screenShareCaptureOptions(userAgent: string): ScreenShareCaptureOptions {
  return {
    audio: true,
    contentHint: "text",
    ...(isSafari(userAgent)
      ? { video: nativeVideo, resolution: { width: 0, height: 0 } }
      : { resolution: { width: 3840, height: 2160, frameRate: 15 } }),
  };
}

// Run once on the published local screen track, independently of the stage,
// whiteboard and viewer count. The meeting may be on a different monitor.
// Never infer pixel dimensions from the presenting tab's devicePixelRatio.
export function preferNativeScreenCapture(track: MediaStreamTrack) {
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout>;
  const live = () => !cancelled && track.readyState === "live";

  async function request(attempt: number) {
    if (!live()) return;
    const { width, height } = track.getSettings();
    if (!width || !height || (width <= 640 && height <= 480 && attempt < 2)) {
      if (attempt < 2) timer = setTimeout(() => void request(attempt + 1), 500);
      return;
    }

    // Use the selected surface's pixel bounds when available. If Safari only
    // reports the current scaled size, ask for at least 4K as a preference.
    // Display capture preserves aspect ratio and cannot upscale the source.
    const caps = track.getCapabilities?.();
    const maxWidth = caps?.width?.max ?? 0;
    const maxHeight = caps?.height?.max ?? 0;
    const larger = maxWidth >= width && maxHeight >= height && (maxWidth > width || maxHeight > height);
    const original = track.getConstraints();
    const preferred = {
      ...original,
      ...nativeVideo,
      width: { ideal: larger ? maxWidth : Math.max(width, 3840) },
      height: { ideal: larger ? maxHeight : Math.max(height, 2160) },
    };
    try {
      await track.applyConstraints(preferred);
    } catch {
      // A failed preference leaves the existing track and permissions intact.
      return;
    }
    if (!live()) return;
    // Some versions of WebKit silently drop to a low preset on a size
    // request. Restore the unconstrained capture on the same track.
    timer = setTimeout(async () => {
      if (!live()) return;
      const next = track.getSettings();
      if (next.width && next.height && (next.width < width || next.height < height)) {
        await track.applyConstraints(original).catch(() => {});
      }
    }, 750);
  }

  timer = setTimeout(() => void request(0), 500);
  return () => { cancelled = true; clearTimeout(timer); };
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
