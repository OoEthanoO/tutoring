"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useI18n } from "@/lib/i18n/I18nProvider";

type Props = {
  courseId: string;
  code: string | null;
  /** Tutors and management may set it; everyone else only sees it. */
  canEdit: boolean;
  onSaved: (code: string | null) => void;
};

const small = "rounded border border-current/30 px-2 py-1 font-medium hover:bg-neutral-500/20 disabled:opacity-50";

/** The course's Google Classroom code. Shows nothing to students while there is none. */
export default function ClassroomCode({ courseId, code, canEdit, onSaved }: Props) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/courses/${courseId}/classroom-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: draft }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error);
      onSaved(data.code);
      setDraft(null);
    } catch (problem) {
      setError((problem instanceof Error && problem.message) || "Could not save the Google Classroom code.");
    } finally {
      setBusy(false);
    }
  };

  if (draft !== null) {
    return (
      <form onSubmit={(event) => void save(event)} className="flex flex-wrap items-center gap-2 text-xs">
        <input
          autoFocus
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          aria-label={t("Google Classroom code")}
          placeholder={t("Class code, or empty for none")}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          className="w-52 select-text rounded border border-current/30 bg-transparent px-2 py-1"
        />
        <button type="submit" className={small} disabled={busy}>{busy ? t("Saving…") : t("Save")}</button>
        <button type="button" className={small} disabled={busy} onClick={() => { setDraft(null); setError(""); }}>{t("Cancel")}</button>
        {error ? <span role="alert" className="text-red-500">{t(error)}</span> : null}
      </form>
    );
  }
  if (!code && !canEdit) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      {code ? (
        <>
          <span>
            {t("Google Classroom code:")} <strong className="select-text font-mono text-base">{code}</strong>
          </span>
          <button
            type="button"
            className={small}
            onClick={() => void navigator.clipboard?.writeText(code).then(() => setCopied(true), () => undefined)}
          >
            <span aria-live="polite">{copied ? t("Copied") : t("Copy code")}</span>
          </button>
        </>
      ) : null}
      {canEdit ? (
        <button type="button" className={small} onClick={() => setDraft(code ?? "")}>
          {code ? t("Edit code") : t("Add Google Classroom code")}
        </button>
      ) : null}
    </div>
  );
}

/** The same setting in My classes, so a tutor can fill it in before class. */
export function ClassroomCodeControl({ courseId, courseTitle }: { courseId: string; courseTitle: string }) {
  const { t } = useI18n();
  const [code, setCode] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`/api/courses/${courseId}/classroom-code`, { cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        if (!cancelled) setCode(data.code);
      } catch {
        if (!cancelled) setError("Could not load the Google Classroom code.");
      }
    })();
    return () => { cancelled = true; };
  }, [courseId]);
  return (
    <div className="space-y-2 rounded-xl border border-[var(--border)] px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-semibold">{t("{course} · Google Classroom", { course: courseTitle })}</p>
        {error ? <p role="alert" className="text-xs text-red-600 dark:text-red-400">{t(error)}</p>
          : code === undefined ? <p className="text-xs text-[var(--muted)]">{t("Loading…")}</p>
          : <ClassroomCode courseId={courseId} code={code} canEdit onSaved={setCode} />}
      </div>
      <p className="text-xs text-[var(--muted)]">{t("Everyone in the class sees this code at the top of the meeting.")}</p>
    </div>
  );
}
