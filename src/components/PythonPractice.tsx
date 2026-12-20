"use client";

import Link from "next/link";
import { useState } from "react";
import PythonWorkbench from "@/components/PythonWorkbench";
import { useI18n } from "@/lib/i18n/I18nProvider";

export default function PythonPractice() {
  const { t } = useI18n();
  const [code, setCode] = useState("");
  return <main className="mx-auto min-h-screen max-w-5xl space-y-6 px-4 py-8 pb-16 text-[var(--foreground)] sm:px-6">
    <nav><Link className="text-lg font-semibold" href="/">YanLearn</Link></nav>
    <header className="space-y-2">
      <h1 className="text-3xl font-semibold">{t("Python practice")}</h1>
      <p className="max-w-3xl text-[var(--muted)]">{t("Write and test intermediate Python without joining a class. Your code runs on this device and is not submitted to YanLearn.")}</p>
    </header>
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 sm:p-5">
      <PythonWorkbench code={code} onCodeChange={setCode} />
    </div>
    <p className="text-sm text-[var(--muted)]">{t("Python’s standard library is available. The editor cannot reach the network, and files created by your code reset between runs.")}</p>
  </main>;
}
