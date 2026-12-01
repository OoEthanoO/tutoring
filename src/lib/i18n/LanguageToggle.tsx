"use client";

import { useI18n } from "./I18nProvider";

/** Switches between English and Chinese; each label is shown in its own language. */
export default function LanguageToggle({ className = "" }: { className?: string }) {
  const { lang, setLang } = useI18n();
  const next = lang === "zh" ? "en" : "zh";
  return (
    <button
      type="button"
      onClick={() => setLang(next)}
      lang={next === "zh" ? "zh-CN" : "en"}
      aria-label={next === "zh" ? "切换到中文" : "Switch to English"}
      className={`rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] transition hover:bg-[var(--border)] ${className}`}
    >
      {next === "zh" ? "中文" : "English"}
    </button>
  );
}
