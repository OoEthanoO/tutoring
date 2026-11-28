import type { Metadata } from "next";
import MeetRoom from "@/components/meet/MeetRoom";

export const metadata: Metadata = { title: "Class | YanLearn", robots: { index: false, follow: false } };

export default async function MeetPage({ params }: { params: Promise<{ classId: string }> }) {
  return <MeetRoom classId={(await params).classId} />;
}
