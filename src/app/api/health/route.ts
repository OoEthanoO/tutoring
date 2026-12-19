import { NextResponse } from "next/server";
import { deployedCommit } from "@/lib/deployedCommit";

export const dynamic = "force-dynamic";

/** Process/readiness probe; no credentials or account data are exposed. */
export async function GET() {
  const configured = Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
  return NextResponse.json({
    status: configured ? "ok" : "not_configured",
    commit: deployedCommit(),
    hosting: process.env.YANLEARN_HOST || (process.env.VERCEL ? "vercel" : "local"),
  }, { status: configured ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
