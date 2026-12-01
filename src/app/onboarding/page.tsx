"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { broadcastAuthChange } from "@/lib/authClient";
import { exerciseReturnTo } from "@/lib/classExercises";
import { useI18n } from "@/lib/i18n/I18nProvider";
import LanguageToggle from "@/lib/i18n/LanguageToggle";

export default function OnboardingPage() {
  const router = useRouter();
  const { t } = useI18n();
  const [fullName, setFullName] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setStatus("");

    if (!fullName.trim()) {
      setError(t("Please enter your full name."));
      return;
    }

    setIsSubmitting(true);
    const response = await fetch("/api/auth/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fullName: fullName.trim() }),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as
        | { error?: string }
        | null;
      setError(payload?.error ?? t("Unable to update profile."));
      setIsSubmitting(false);
      return;
    }

    broadcastAuthChange();
    setStatus(t("Thanks! Your profile is updated."));
    setIsSubmitting(false);
    router.replace(exerciseReturnTo(new URLSearchParams(window.location.search).get("next")));
  };

  return (
    <div className="min-h-screen bg-[var(--background)]">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-8 px-6 py-16">
        <div className="flex justify-end">
          <LanguageToggle />
        </div>
        <section className="space-y-3">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--muted)]">
            {t("Profile update")}
          </p>
          <h1 className="text-3xl font-semibold text-[var(--foreground)]">
            {t("Add your full name")}
          </h1>
          <p className="text-sm text-[var(--muted)]">
            {t("We added this field recently. Please update your profile to continue.")}
          </p>
        </section>
        <div className="w-full rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-8">
          <form className="space-y-4" onSubmit={onSubmit}>
            <div>
              <label className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--muted)]">
                {t("Full name")}
              </label>
              <input
                type="text"
                placeholder={t("Alex Johnson")}
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
                className="mt-2 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-sm text-[var(--foreground)] outline-none transition focus:border-[var(--foreground)]"
                required
              />
            </div>
            {error ? (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-400">
                {error}
              </div>
            ) : null}
            {status ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-400">
                {status}
              </div>
            ) : null}
            <button
              type="submit"
              disabled={isSubmitting}
            className="w-full rounded-full border border-[var(--foreground)] px-6 py-3 text-sm font-semibold text-[var(--foreground)] transition hover:bg-[var(--border)] disabled:cursor-not-allowed disabled:opacity-70"
            >
              {isSubmitting ? t("Saving...") : t("Save and continue")}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
