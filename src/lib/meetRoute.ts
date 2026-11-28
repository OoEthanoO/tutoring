import { NextResponse } from "next/server";
import { MeetError } from "@/lib/meetServer";

/** The shared error shape of the /api/meet routes. */
export const meetFailure = (error: unknown) => {
  if (error instanceof MeetError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  console.error("Class meeting request failed:", error);
  return NextResponse.json({ error: "The class room is not answering. Please try again." }, { status: 502 });
};

export type MeetContext = { params: Promise<{ classId: string }> };
