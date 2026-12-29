"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import PythonWorkbench from "@/components/PythonWorkbench";
import { readStorage, writeStorage } from "@/lib/browserStorage";
import { useI18n } from "@/lib/i18n/I18nProvider";

const draftKey = "yanlearn.practice";

export default function PythonPractice() {
  const { t } = useI18n();
  const [code, setCode] = useState("");
  useEffect(() => {
    const draft = readStorage(draftKey, "tab");
    if (draft) queueMicrotask(() => setCode(draft));
  }, []);
  function save(next: string) {
    setCode(next);
    writeStorage(draftKey, next, "tab");
  }
  return <main className="mx-auto min-h-screen max-w-[96rem] space-y-4 px-4 py-5 [--editor-height:55dvh] pb-16 text-[var(--foreground)] sm:px-6">
    <nav><Link className="text-lg font-semibold" href="/">YanLearn</Link></nav>
    <header className="space-y-2">
      <h1 className="text-3xl font-semibold">{t("Python practice")}</h1>
      <p className="max-w-3xl text-[var(--muted)]">{t("Write and test Python without joining a class. Your code runs on this device and is not submitted to YanLearn.")}</p>
    </header>
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 sm:p-5">
      <PythonWorkbench code={code} onCodeChange={save} autoFocus />
    </div>
    <p className="text-sm text-[var(--muted)]">{t("Add a .txt file for reading exercises or a .py file for imports. Files your program creates appear as tabs and are kept for the next run. Your draft stays in this browser tab.")}</p>
  </main>;
}
