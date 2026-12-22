"use client";

import { useId, useState } from "react";
import { clockText } from "@/lib/classExercises";
import { useI18n } from "@/lib/i18n/I18nProvider";

const button = "rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-semibold hover:bg-[var(--surface-muted)] disabled:cursor-not-allowed disabled:opacity-50";

/** The tutor's countdown and its controls. The parent owns the clock and saves changes. */
export default function ExerciseTimer({ open, remaining, unused, busy = false, defaultMinutes = 5, onAdd, onSet, onStop }: {
  open: boolean;
  /** Seconds left while open. */
  remaining: number;
  /** Seconds left when the tutor stopped early; 0 if time ran out. */
  unused: number;
  busy?: boolean;
  defaultMinutes?: number;
  onAdd: (seconds: number) => void;
  onSet: (seconds: number) => void;
  onStop: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [minutes, setMinutes] = useState(String(defaultMinutes));
  const seconds = Math.round(Number(minutes) * 60);
  const valid = Number.isFinite(seconds) && seconds >= 10 && seconds <= 7200;
  const canResume = !open && unused >= 10;
  const urgent = open && remaining <= 60;
  return <div role="group" aria-label={t("Exercise timer")} className="flex flex-wrap items-center gap-2 rounded-lg bg-[var(--surface-muted)] p-2.5">
    <div className="mr-auto min-w-28">
      <p role="timer" className={`font-mono text-2xl font-semibold tabular-nums ${urgent ? "text-red-600 dark:text-red-400" : ""}`}>
        {clockText(open ? remaining : canResume ? unused : 0)}</p>
      <p className="text-xs text-[var(--muted)]">{open ? t("Students can submit") : canResume ? t("Stopped by you") : t("Time’s up")}</p>
    </div>
    <div className="flex flex-wrap gap-1.5">
      {open ? <>
        <button type="button" className={button} disabled={busy || remaining <= 70} onClick={() => onAdd(-60)}>{t("−1 min")}</button>
        <button type="button" className={button} disabled={busy} onClick={() => onAdd(60)}>{t("+1 min")}</button>
        <button type="button" className={button} disabled={busy} onClick={() => onAdd(300)}>{t("+5 min")}</button>
        <button type="button" className={button} disabled={busy} onClick={onStop}>{t("Stop timer")}</button>
      </> : canResume && <button type="button" className={`${button} !bg-emerald-700 !text-white hover:!bg-emerald-600`} disabled={busy}
        onClick={() => onSet(unused)}>{t("Resume timer")}</button>}
    </div>
    <div className="flex items-center gap-1.5">
      <label htmlFor={id} className="sr-only">{t("Minutes")}</label>
      <input id={id} type="number" inputMode="decimal" min={0.5} max={120} step={0.5} value={minutes} onChange={e => setMinutes(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); if (valid && !busy) onSet(seconds); } }}
        className="w-16 rounded-lg border border-[var(--border)] bg-[var(--background)] px-2 py-2 text-sm"/>
      <span className="text-sm" aria-hidden="true">{t("min")}</span>
      <button type="button" className={button} disabled={busy || !valid} onClick={() => onSet(seconds)}>{open ? t("Set time") : t("Reopen")}</button>
    </div>
  </div>;
}
