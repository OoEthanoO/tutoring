import { NextResponse, type NextRequest } from "next/server";
import { getRequestUser } from "@/lib/authServer";
import { isAllowedRequestOrigin } from "@/lib/requestOrigin";
import { getMeetAccess, MeetError, readBoard, writeBoard } from "@/lib/meetServer";
import { meetFailure, type MeetContext } from "@/lib/meetRoute";

/** The whiteboard's saved log: GET for anyone in the room, POST for staff only. */
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, context: MeetContext) {
  try {
    const access = await getMeetAccess(await getRequestUser(request), (await context.params).classId);
    const query = request.nextUrl.searchParams;
    return NextResponse.json(await readBoard(access, query.get("room") ?? "main", query.get("after")));
  } catch (error) {
    return meetFailure(error);
  }
}

export async function POST(request: NextRequest, context: MeetContext) {
  try {
    if (!isAllowedRequestOrigin(request)) throw new MeetError("Invalid request origin.", 403);
    const access = await getMeetAccess(await getRequestUser(request), (await context.params).classId);
    return NextResponse.json(await writeBoard(access, await request.json().catch(() => null)));
  } catch (error) {
    return meetFailure(error);
  }
}
