import type { Metadata } from "next";
import RecordingView from "@/components/meet/RecordingView";

export const metadata: Metadata = { title: "Recording | YanLearn", robots: { index: false, follow: false } };

export default function RecordingViewPage() {
  return <RecordingView />;
}
