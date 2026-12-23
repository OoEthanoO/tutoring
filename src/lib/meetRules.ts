/**
 * The rules of a class that meets on the website, with no media server or
 * database in them so they can be tested:
 *
 * - when the room is open (staff 15 minutes before the start, students 5,
 *   everyone until 30 minutes after the end);
 * - when recording may start (5 minutes before the start, however early staff
 *   come in to set up);
 * - what each person may send. Only staff (the course's tutors, and
 *   management standing in for them) may turn on a camera, share a screen or
 *   write on the whiteboard. A student may only ever send a microphone, and
 *   not even that while the course is in Zen mode. Students can never send
 *   data, which is what keeps the whiteboard read-only for them: the media
 *   server refuses it, whatever a modified page tries.
 * - who a connection is. A student is one connection; a newer one replaces
 *   the older. Staff may join from several devices at once (a computer
 *   sharing its screen and a tablet on the whiteboard), so their identity
 *   also carries a device id.
 */

export const meetingStaffOpensBeforeMs = 15 * 60 * 1000;
export const meetingStudentsOpenBeforeMs = 5 * 60 * 1000;
export const meetingClosesAfterMs = 30 * 60 * 1000;
export const recordingStartsBeforeMs = 5 * 60 * 1000;

export type MeetingWindow = "early" | "open" | "closed";

export const meetingWindow = ({
  nowMs,
  startsAtMs,
  endMs,
  staff,
}: {
  nowMs: number;
  startsAtMs: number;
  endMs: number;
  staff: boolean;
}): MeetingWindow => {
  if (!Number.isFinite(nowMs) || !Number.isFinite(startsAtMs) || !Number.isFinite(endMs)) return "closed";
  if (nowMs >= endMs + meetingClosesAfterMs) return "closed";
  const opensAt = startsAtMs - (staff ? meetingStaffOpensBeforeMs : meetingStudentsOpenBeforeMs);
  return nowMs >= opensAt ? "open" : "early";
};

/** When the room opens for this person, for the "opens at" message. */
export const meetingOpensAtMs = (startsAtMs: number, staff: boolean): number =>
  startsAtMs - (staff ? meetingStaffOpensBeforeMs : meetingStudentsOpenBeforeMs);

/** The earliest a class is recorded. Staff in the room before then are not. */
export const recordingStartsAtMs = (startsAtMs: number): number => startsAtMs - recordingStartsBeforeMs;

export const recordingIsDue = (nowMs: number, startsAtMs: number): boolean => nowMs >= recordingStartsAtMs(startsAtMs);

export type PublishSource = "camera" | "microphone" | "screen_share" | "screen_share_audio";

export type MeetingPermissions = {
  canPublish: boolean;
  canPublishSources: PublishSource[];
  canPublishData: boolean;
  canSubscribe: true;
};

export const meetingPermissions = ({ staff, zen }: { staff: boolean; zen: boolean }): MeetingPermissions =>
  staff
    ? {
        canPublish: true,
        canPublishSources: ["camera", "microphone", "screen_share", "screen_share_audio"],
        canPublishData: true,
        canSubscribe: true,
      }
    : {
        canPublish: !zen,
        // Listed even in Zen mode, so lifting it only has to flip canPublish.
        canPublishSources: ["microphone"],
        canPublishData: false,
        canSubscribe: true,
      };

const deviceIdPattern = /^[A-Za-z0-9]{4,24}$/;

/** A device id a browser made up for itself, or null when it is not usable. */
/**
 * Discreet visits (November 2026): management can join a class without anyone
 * else in it knowing. The pass is hidden (no one else's participant list shows
 * it) and listen-only: it can't send a microphone, camera, screen or whiteboard
 * stroke, so nothing it does can give it away. Students and tutors can't ask
 * for one. The tutor handbook says management may observe any class this way.
 */
export const canJoinDiscreetly = (role: string | null | undefined): boolean => role === "management";

export const discreetPermissions = (): MeetingPermissions & { hidden: true } => ({
  canPublish: false,
  canPublishSources: [],
  canPublishData: false,
  canSubscribe: true,
  hidden: true,
});

export const readDeviceId = (value: unknown): string | null =>
  typeof value === "string" && deviceIdPattern.test(value) ? value : null;

export const participantIdentity = (userId: string, deviceId: string | null): string =>
  deviceId ? `u_${userId}.${deviceId}` : `u_${userId}`;

/** The account behind a connection, or null for anything that is not a person (the recorder). */
export const identityUserId = (identity: string | null | undefined): string | null => {
  const match = /^u_([0-9a-f-]{36})(?:\.[A-Za-z0-9]{4,24})?$/i.exec(String(identity ?? ""));
  return match ? match[1].toLowerCase() : null;
};

/** 'main' or 'b<number>'. */
export const readRoomKey = (value: unknown): { key: string; number: number | null } | null => {
  if (value === undefined || value === null || value === "main") return { key: "main", number: null };
  const match = /^b([1-9][0-9]?)$/.exec(String(value));
  return match ? { key: `b${match[1]}`, number: Number(match[1]) } : null;
};

/** The data topic of the server's one-line "something changed, ask again" messages. */
export const nudgeTopic = "yl";
export type NudgeKind = "chat" | "state" | "board";

// --- Practice room -------------------------------------------------------------------
// /meet/test lets anyone signed in try the class room before a real class: whether this
// device reaches the media server, the microphone, speakers, camera and screen sharing.
// Each account has its own room, so nobody meets a stranger there; the same account on a
// second device joins it too, which is how someone sees and hears themselves. Nothing is
// recorded, no attendance is taken and nothing is written to the database.

export const practiceRoomName = (userId: string) => `practice_${userId}`;

/** A practice pass is short: long enough for a check, not a place to hold a class. */
export const practiceTokenTtl = "1h";

/** At most a few devices of one account. */
export const practiceRoomMaxParticipants = 4;

/** Close the practice room soon after the last device leaves. */
export const practiceRoomEmptyTimeoutSeconds = 60;

/**
 * Everything a tutor may send in a class, so a student can try it too, except data:
 * there is no whiteboard in the practice room.
 */
export const practicePermissions = (): MeetingPermissions => ({
  canPublish: true,
  canPublishSources: ["camera", "microphone", "screen_share", "screen_share_audio"],
  canPublishData: false,
  canSubscribe: true,
});
