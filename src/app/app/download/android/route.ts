import { NextResponse } from "next/server";
import { getAndroidApp } from "@/lib/appRelease";

/** A link that never changes for the newest Android app; back to /app when there is none. */
export async function GET(request: Request) {
  const android = await getAndroidApp();
  return NextResponse.redirect(new URL(android?.url ?? "/app", request.url), 307);
}
