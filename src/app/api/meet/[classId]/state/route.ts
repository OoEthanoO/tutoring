import { NextResponse, type NextRequest } from "next/server";
import { getRequestUser } from "@/lib/authServer";
import { meetingOpensAtMs, meetingWindow } from "@/lib/meetRules";
import { closeEndedMeeting, getMeetAccess, readMeetState } from "@/lib/meetServer";
import { meetFailure, type MeetContext } from "@/lib/meetRoute";

/**
 * What a class-room page needs to know, asked every few seconds and whenever
 * the server nudges: whether the room is open, which room this person belongs
 * in, Zen mode, and for staff who is where. Asking also counts as attendance.
 */
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, context: MeetContext) {
  try {
    const access = await getMeetAccess(await getRequestUser(request), (await context.params).classId, {
      requireOpen: false,
    });
    const window = meetingWindow({
      nowMs: Date.now(),
      startsAtMs: access.startsAtMs,
      endMs: access.endMs,
      staff: access.staff,
    });
    if (window !== "open") {
      if (window === "closed") await closeEndedMeeting(access.db, access.lesson.id);
      return NextResponse.json({
        window,
        opensAt: new Date(meetingOpensAtMs(access.startsAtMs, access.staff)).toISOString(),
        classId: access.lesson.id,
        courseId: access.lesson.course.id,
        courseTitle: access.lesson.course.title,
        classTitle: access.lesson.title,
        startsAt: access.lesson.starts_at,
        staff: access.staff,
      });
    }
    const discreet = request.nextUrl.searchParams.get("discreet") === "1";
    return NextResponse.json({
      window,
      ...(await readMeetState(access, request.nextUrl.searchParams.get("room"), { discreet })),
    });
  } catch (error) {
    return meetFailure(error);
  }
}
