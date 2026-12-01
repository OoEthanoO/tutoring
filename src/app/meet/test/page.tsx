import type { Metadata } from "next";
import PracticeRoom from "@/components/meet/PracticeRoom";
import { getServerT } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT();
  return { title: t("Test your class room | YanLearn"), robots: { index: false, follow: false } };
}

export default function PracticeRoomPage() {
  return <PracticeRoom />;
}
