import { NextResponse, type NextRequest } from "next/server";
import { EgressStatus, WebhookReceiver } from "livekit-server-sdk";
import { getAdminClient } from "@/lib/authServer";
import { livekitApiKey, livekitApiSecret, webMeetingsConfigured } from "@/lib/meetConfig";
import { finishRecording } from "@/lib/meetServer";

/**
 * The media server reports here. Only the end of a recording matters: the
 * file is in the bucket (or the job failed), so the recording row can be
 * finished. Every call is signed with the media server's API secret.
 */
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!webMeetingsConfigured()) return NextResponse.json({ error: "Not configured." }, { status: 503 });
  let event;
  try {
    event = await new WebhookReceiver(livekitApiKey(), livekitApiSecret()).receive(
      await request.text(),
      request.headers.get("authorization") ?? undefined
    );
  } catch {
    return NextResponse.json({ error: "Invalid signature." }, { status: 401 });
  }
  if (event.event === "egress_ended" && event.egressInfo) {
    const info = event.egressInfo;
    const file = info.fileResults?.[0];
    await finishRecording(getAdminClient(), {
      egressId: info.egressId,
      complete: info.status === EgressStatus.EGRESS_COMPLETE,
      sizeBytes: file ? Number(file.size) : null,
      // Reported in nanoseconds.
      durationSeconds: file ? Math.round(Number(file.duration) / 1e9) : null,
    });
  }
  return NextResponse.json({ ok: true });
}
