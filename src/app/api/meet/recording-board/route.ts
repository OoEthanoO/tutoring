import { NextResponse, type NextRequest } from "next/server";
import { TokenVerifier } from "livekit-server-sdk";
import { getAdminClient } from "@/lib/authServer";
import { isUuid } from "@/lib/courseAccess";
import { livekitApiKey, livekitApiSecret, mainRoomName, webMeetingsConfigured } from "@/lib/meetConfig";
import { readBoardFor } from "@/lib/meetServer";

/**
 * The whiteboard for the recording. The media server's recorder has no
 * YanLearn account; it proves itself with the room token the media server
 * gave it, which only this site's API secret can have signed.
 */
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const classId = request.nextUrl.searchParams.get("classId") ?? "";
  const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!webMeetingsConfigured() || !isUuid(classId) || !token) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  try {
    const claims = await new TokenVerifier(livekitApiKey(), livekitApiSecret()).verify(token);
    if (!claims.video?.roomJoin || claims.video.room !== mainRoomName(classId)) throw new Error("wrong room");
  } catch {
    return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  }
  const after = Math.max(0, Math.floor(Number(request.nextUrl.searchParams.get("after"))) || 0);
  try {
    return NextResponse.json(await readBoardFor(getAdminClient(), classId, "main", after));
  } catch {
    return NextResponse.json({ error: "Could not load the whiteboard." }, { status: 503 });
  }
}
