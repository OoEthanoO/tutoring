import { DataPacket_Kind, RoomServiceClient } from "livekit-server-sdk";
import { getAdminClient } from "@/lib/authServer";
import { classEndMs } from "@/lib/classTiming";
import { nudgeTopic, type NudgeKind } from "@/lib/meetRules";
import {
  breakoutRoomName,
  livekitApiKey,
  livekitApiSecret,
  livekitApiUrl,
  mainRoomName,
  webMeetingsConfigured,
} from "@/lib/meetConfig";

/**
 * Nudges: one-line messages the server sends into live class rooms so open
 * pages refetch at once instead of waiting for their next poll. A nudge
 * carries no content, only what changed ("chat", "state", "board"), so
 * losing one costs a few seconds and nothing else. Students cannot send
 * data, so a nudge can only come from here or from a tutor's device.
 */


export const roomService = () => new RoomServiceClient(livekitApiUrl(), livekitApiKey(), livekitApiSecret());

/** How long around a class its room may be open: 15 minutes before to 30 after. */
export const meetingOpensBeforeMs = 15 * 60 * 1000;
export const meetingClosesAfterMs = 30 * 60 * 1000;

const send = async (room: string, kind: NudgeKind) => {
  try {
    await roomService().sendData(room, new TextEncoder().encode(JSON.stringify({ t: kind })), DataPacket_Kind.RELIABLE, {
      topic: nudgeTopic,
    });
  } catch {
    // The room is not open, or the media server is away: pages fall back to polling.
  }
};

/** Every open room of one class. */
export const nudgeClassRooms = async (classId: string, kind: NudgeKind): Promise<void> => {
  if (!webMeetingsConfigured()) return;
  const { data } = await getAdminClient()
    .from("meeting_breakout_rooms")
    .select("number")
    .eq("class_id", classId)
    .is("closed_at", null);
  await Promise.all([
    send(mainRoomName(classId), kind),
    ...(data ?? []).map((row) => send(breakoutRoomName(classId, Number(row.number)), kind)),
  ]);
};

/** Every class of a course that could be meeting right now. Never throws. */
export const nudgeCourseRooms = async (courseId: string, kind: NudgeKind): Promise<void> => {
  if (!webMeetingsConfigured()) return;
  try {
    const now = Date.now();
    const { data } = await getAdminClient()
      .from("course_classes")
      .select("id, starts_at, duration_hours")
      .eq("course_id", courseId)
      .gte("starts_at", new Date(now - 12 * 60 * 60 * 1000).toISOString())
      .lte("starts_at", new Date(now + meetingOpensBeforeMs).toISOString());
    const live = (data ?? []).filter(
      (row) => classEndMs(new Date(row.starts_at).getTime(), row.duration_hours) + meetingClosesAfterMs >= now
    );
    await Promise.all(live.map((row) => nudgeClassRooms(String(row.id), kind)));
  } catch {
    // Best effort.
  }
};
