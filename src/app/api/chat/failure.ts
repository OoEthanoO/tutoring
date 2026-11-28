import { NextResponse } from "next/server";
import { ChatError } from "@/lib/courseChatServer";

/** Chat responses are personal and change by the second. */
export const noStore = { "Cache-Control": "private, no-store" };

export const chatFailure = (error: unknown) => {
  if (error instanceof ChatError) {
    return NextResponse.json({ error: error.message }, { status: error.status, headers: noStore });
  }
  console.error("Course chat failed:", error);
  return NextResponse.json({ error: "The chat could not be reached. Try again." }, { status: 502, headers: noStore });
};
