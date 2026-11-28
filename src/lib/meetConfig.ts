/**
 * The media server (LiveKit, self-hosted) the website's class rooms run on.
 * Server only. LIVEKIT_URL is the wss:// address browsers connect to;
 * LIVEKIT_API_URL is how this server reaches it (defaults to the same host
 * over https).
 */

export const livekitUrl = () => (process.env.LIVEKIT_URL ?? "").trim();
export const livekitApiKey = () => (process.env.LIVEKIT_API_KEY ?? "").trim();
export const livekitApiSecret = () => (process.env.LIVEKIT_API_SECRET ?? "").trim();

export const livekitApiUrl = () => {
  const explicit = (process.env.LIVEKIT_API_URL ?? "").trim();
  if (explicit) return explicit;
  return livekitUrl().replace(/^ws(s?):\/\//, "http$1://");
};

export const webMeetingsConfigured = (): boolean =>
  Boolean(livekitUrl() && livekitApiKey() && livekitApiSecret());

/** Room names. A class is its main room plus any open breakout rooms. */
export const mainRoomName = (classId: string) => `class_${classId}`;
export const breakoutRoomName = (classId: string, number: number) => `class_${classId}_b${number}`;
export const roomKeyFor = (breakoutNumber: number | null) => (breakoutNumber ? `b${breakoutNumber}` : "main");
