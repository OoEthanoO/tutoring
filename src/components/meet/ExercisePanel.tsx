"use client";

import type { ReactNode } from "react";
import { useI18n } from "@/lib/i18n/I18nProvider";

type Props = {
  id: string;
  visible: boolean;
  expanded: boolean;
  onToggle: () => void;
  onClose: () => void;
  children: ReactNode;
};

// The stage stays mounted beside the editor. Expanding hides only the stage,
// leaving call audio, controls, the current draft and any running program intact.
export default function ExercisePanel({ id, visible, expanded, onToggle, onClose, children }: Props) {
  const { t } = useI18n();
  return (
    <aside id={id} aria-label={t("Class exercises")}
      className={`${visible ? "flex" : "hidden"} min-h-0 min-w-0 shrink-0 select-text flex-col overflow-hidden
        border-t border-neutral-800 bg-[var(--background)] text-[var(--foreground)] lg:border-l lg:border-t-0
        ${expanded ? "basis-full w-full" : "basis-[78%] lg:w-[70%] lg:basis-auto"}`}>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--border)] px-3 py-1.5">
        <h2 className="mr-auto text-sm font-semibold">{t("Class exercises")}</h2>
        <button type="button" className="rounded border border-[var(--border)] px-2 py-1 text-xs font-medium hover:bg-neutral-500/10"
          aria-pressed={expanded} onClick={onToggle}>{t(expanded ? "Show class" : "Expand editor")}</button>
        <button type="button" className="rounded px-2 py-1 text-xs font-medium hover:bg-neutral-500/10"
          onClick={onClose}>{t("Close panel")}</button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain [&_.cm-scroller]:!min-h-[55dvh]">
        {children}
      </div>
    </aside>
  );
}
