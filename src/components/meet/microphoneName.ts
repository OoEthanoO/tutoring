/**
 * The microphone's name as its owner knows it. Chrome puts "Default - " (in the browser's
 * language) before the system's default device, and a USB id such as "(046d:0825)" after a
 * USB one. Null when the browser gives no name.
 */
export function microphoneName(track: Pick<MediaStreamTrack, "label" | "getSettings">): string | null {
  const { deviceId } = track.getSettings();
  let name = track.label;
  if (deviceId === "default" || deviceId === "communications") name = name.replace(/^.*? - /, "");
  return name.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)$/i, "").trim() || null;
}
