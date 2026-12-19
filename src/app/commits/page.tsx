import type { Metadata } from "next";
import Link from "next/link";
import commitData from "@/generated/commits.json";
import { deployedCommit } from "@/lib/deployedCommit";
import { langLocale } from "@/lib/i18n/lang";
import { getServerLang, getServerT } from "@/lib/i18n/server";

const repository = "https://github.com/OoEthanoO/tutoring";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT();
  return { title: `${t("Commit history")} | YanLearn` };
}

export default async function CommitsPage() {
  const [t, lang] = await Promise.all([getServerT(), getServerLang()]);
  const current = deployedCommit();
  const date = new Intl.DateTimeFormat(langLocale(lang), {
    dateStyle: "medium",
    timeZone: "UTC",
  });

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-6 py-12">
      <Link href="/" className="text-sm text-[var(--muted)] underline">
        {t("Back to YanLearn")}
      </Link>
      <h1 className="text-3xl font-semibold">{t("Commit history")}</h1>
      {current ? (
        <p className="text-sm">
          {t("Current website commit")}:{" "}
          <a className="font-mono underline" href={`${repository}/commit/${current}`}>
            {current.slice(0, 7)}
          </a>
        </p>
      ) : null}
      <ol className="space-y-3">
        {commitData.commits.slice(0, 20).map(({ hash, date: committedAt, message }) => (
          <li key={hash} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <a href={`${repository}/commit/${hash}`} className="break-words font-medium underline">
              {message.trim().split("\n", 1)[0] || hash.slice(0, 7)}
            </a>
            <div className="mt-1 flex gap-3 text-xs text-[var(--muted)]">
              <code>{hash.slice(0, 7)}</code>
              {Number.isNaN(Date.parse(committedAt)) ? null : (
                <time dateTime={committedAt}>{date.format(new Date(committedAt))}</time>
              )}
            </div>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-4 text-sm">
        <a href={`${repository}/commits/${current ?? "master"}`} className="underline">
          {t("View full commit history on GitHub")}
        </a>
        <Link href="/updates" className="underline">{t("Release notes archive")}</Link>
      </div>
    </main>
  );
}
