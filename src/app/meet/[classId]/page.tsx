import type { Metadata } from "next";
import MeetRoom from "@/components/meet/MeetRoom";
import { getServerT } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT();
  return { title: t("Class | YanLearn"), robots: { index: false, follow: false } };
}

export default async function MeetPage({ params }: { params: Promise<{ classId: string }> }) {
  return <MeetRoom classId={(await params).classId} />;
}
