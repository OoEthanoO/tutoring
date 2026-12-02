import type { Metadata } from "next";
import Link from "next/link";
import { getServerLang, getServerT } from "@/lib/i18n/server";
import { langLocale } from "@/lib/i18n/lang";
import { releaseHistory } from "@/lib/releaseAnnouncements";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT();
  return {
    title: t("Version history - YanLearn"),
    description: t("What changed in each version of the YanLearn website and app."),
  };
}

/**
 * Version history (December 2026): every website and app version with its release
 * notes, from src/data/releases.json, the same notes YanBot posts in #updates. The
 * footer's version links here; it replaced the commit list at /commits.
 */
export default async function UpdatesPage() {
  const [t, lang] = await Promise.all([getServerT(), getServerLang()]);
  const productName = { website: t("YanLearn website"), app: t("YanLearn app") };
  const date = (isoDate: string) =>
    new Date(`${isoDate}T12:00:00Z`).toLocaleDateString(langLocale(lang), {
      year: "numeric",
      month: "long",
      day: "numeric",
      timeZone: "UTC",
    });

  return (
    <div className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <main className="mx-auto w-full max-w-3xl space-y-8 px-6 py-12">
        <div className="space-y-2">
          <Link href="/" className="text-sm text-[var(--muted)] underline">
            {t("Back to YanLearn")}
          </Link>
          <h1 className="text-3xl font-semibold tracking-tight">{t("Version history")}</h1>
          <p className="text-sm text-[var(--muted)]">
            {t("What changed in each version of the YanLearn website and app, newest first.")}
          </p>
        </div>

        <ol className="space-y-4">
          {releaseHistory().map((release) => {
            const notes = lang === "zh" && release.notes_zh?.length ? release.notes_zh : release.notes;
            return (
              <li
                key={`${release.product}-${release.version}`}
                className="space-y-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-base font-semibold">
                    {t("{product} {version}", { product: productName[release.product], version: release.version })}
                  </h2>
                  <span className="text-xs text-[var(--muted)]">{date(release.date)}</span>
                </div>
                <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed">
                  {notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ol>
      </main>
    </div>
  );
}
