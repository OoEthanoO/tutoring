import type { Metadata } from "next";
import PythonPractice from "@/components/PythonPractice";

export const metadata: Metadata = { title: "Python practice | YanLearn" };

export default function PythonPracticePage() {
  return <PythonPractice />;
}
