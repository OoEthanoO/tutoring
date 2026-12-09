import type { Metadata } from "next";
import { headers } from "next/headers";
import Image from "next/image";
import Link from "next/link";
import { appStoreUrl, getAndroidApp, phoneKind } from "@/lib/appRelease";
import { getServerT } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT();
  return {
    title: t("Get the YanLearn app"),
    description: t("Chat with your class and join your classes from your phone or tablet."),
  };
}

function AppleIcon() {
  return (
    <svg aria-hidden="true" className="h-8 w-8" viewBox="0 0 24 24" fill="currentColor">
      <path d="M16.7 12.9c0-2.5 2.1-3.7 2.2-3.8a4.8 4.8 0 0 0-3.8-2c-1.6-.2-3.1.9-3.9.9-.8 0-2-1-3.3-.9A4.9 4.9 0 0 0 3.8 9.6c-1.8 3.1-.5 7.7 1.3 10.2.9 1.2 1.9 2.6 3.3 2.5 1.3 0 1.8-.8 3.4-.8s2 .8 3.4.8c1.4 0 2.3-1.2 3.1-2.5a11 11 0 0 0 1.4-2.9 4.5 4.5 0 0 1-3-4Zm-2.6-7.5A4.5 4.5 0 0 0 15.2 2a4.7 4.7 0 0 0-3.1 1.6A4.2 4.2 0 0 0 11 6.8a3.9 3.9 0 0 0 3.1-1.4Z" />
    </svg>
  );
}

function AndroidIcon() {
  return (
    <svg aria-hidden="true" className="h-8 w-8" viewBox="0 0 24 24" fill="currentColor">
      <path d="M17.6 9.48l1.84-3.18a.4.4 0 0 0-.69-.4l-1.87 3.23A11.4 11.4 0 0 0 12 8a11.4 11.4 0 0 0-4.88 1.13L5.25 5.9a.4.4 0 0 0-.69.4L6.4 9.48A10.8 10.8 0 0 0 1 18h22a10.8 10.8 0 0 0-5.4-8.52ZM7 15.25a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5Zm10 0a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5Z" />
    </svg>
  );
}

type CardProps = {
  title: string;
  detail: string;
  icon: React.ReactNode;
  /** Shown on the card for the phone the visitor is holding. */
  badge: string | null;
  button: React.ReactNode;
  stepsTitle: string;
  steps: string[];
  note?: string;
};

function Card({ title, detail, icon, badge, button, stepsTitle, steps, note }: CardProps) {
  return (
    <section className="flex h-full flex-col rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-sm sm:p-7">
      <div className="mb-5 flex items-center gap-4">
        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[var(--foreground)] text-[var(--background)]">
          {icon}
        </div>
        <div>
          <h2 className="text-xl font-semibold text-[var(--foreground)]">{title}</h2>
          <p className="mt-0.5 text-sm text-[var(--muted)]">{detail}</p>
        </div>
      </div>
      {badge ? (
        <p className="mb-3 text-xs font-semibold text-emerald-700 dark:text-emerald-300">{badge}</p>
      ) : null}
      {button}
      <div className="mt-6 border-t border-[var(--border)] pt-5">
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-[var(--muted)]">{stepsTitle}</p>
        <ol className="mt-3 space-y-3 text-sm leading-relaxed text-[var(--foreground)]">
          {steps.map((step, index) => (
            <li key={index} className="flex gap-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--surface-muted)] text-xs font-semibold">
                {index + 1}
              </span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
        {note ? <p className="mt-4 text-xs leading-relaxed text-[var(--muted)]">{note}</p> : null}
      </div>
    </section>
  );
}

const buttonClass =
  "inline-flex w-full items-center justify-center gap-2 rounded-full bg-[var(--foreground)] px-5 py-3 text-sm font-semibold text-[var(--background)] transition hover:opacity-85";

/** Where students, families and tutors get the YanLearn app for their phone or tablet. */
export default async function AppPage() {
  const [t, headerList, android] = await Promise.all([getServerT(), headers(), getAndroidApp()]);
  const phone = phoneKind(headerList.get("user-agent"));
  const forThisDevice = t("For this device");
  const megabytes = android?.size ? Math.round(android.size / 1_000_000) : null;

  const iosCard = (
    <Card
      key="ios"
      title={t("iPhone and iPad")}
      detail={t("iOS 17 or later")}
      icon={<AppleIcon />}
      badge={phone === "ios" ? forThisDevice : null}
      button={
        <a href={appStoreUrl} className={buttonClass}>
          {t("Get it on the App Store")}
        </a>
      }
      stepsTitle={t("How to install")}
      steps={[
        t("Tap the button above, then tap Get in the App Store."),
        t("Open YanLearn and sign in with the same email and password as on this website."),
        t("Allow notifications when asked, so you hear about new messages and classes."),
      ]}
    />
  );

  const androidCard = (
    <Card
      key="android"
      title={t("Android")}
      detail={t("Android 8 or later")}
      icon={<AndroidIcon />}
      badge={phone === "android" ? forThisDevice : null}
      button={
        android ? (
          <a href="/app/download/android" className={buttonClass}>
            {t("Download for Android")}
            <span className="font-normal opacity-70">
              · {megabytes ? t("version {version}, {size} MB", { version: android.version, size: megabytes }) : android.version}
            </span>
          </a>
        ) : (
          <p className="rounded-full border border-[var(--border)] px-5 py-3 text-center text-sm text-[var(--muted)]">
            {t("Not available yet")}
          </p>
        )
      }
      stepsTitle={t("How to install")}
      steps={[
        t("Tap the button above, then open the file when it has downloaded."),
        t("If your phone asks, allow your browser to install apps, then tap Install."),
        t("Open YanLearn and sign in with the same email and password as on this website."),
      ]}
      note={t(
        "The Android app comes straight from YanLearn, not from Google Play, which is why your phone asks before installing it. To update, download it here again. It checks for new chat messages about every 15 minutes while closed."
      )}
    />
  );

  return (
    <main className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <div className="mx-auto w-full max-w-5xl px-5 py-8 sm:px-8 sm:py-12">
        <nav className="flex items-center justify-between gap-4">
          <Link href="/" className="flex items-center gap-2.5 font-semibold">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white shadow-sm ring-1 ring-black/10">
              <Image src="/logo.svg" alt="" width={27} height={27} />
            </span>
            YanLearn
          </Link>
          <Link href="/" className="text-sm font-medium text-[var(--muted)] transition hover:text-[var(--foreground)]">
            {t("Back to YanLearn")}
          </Link>
        </nav>

        <header className="mx-auto max-w-3xl pb-10 pt-14 text-center sm:pb-12 sm:pt-20">
          <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">{t("Get the YanLearn app")}</h1>
          <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-[var(--muted)] sm:text-lg">
            {t(
              "Chat with your class, get reminded before each class, and join classes held on the YanLearn website, all from your phone or tablet. It is free, and you sign in with your YanLearn account."
            )}
          </p>
        </header>

        {/* The visitor's own kind of phone comes first. */}
        <div className="grid gap-5 md:grid-cols-2">
          {phone === "android" ? [androidCard, iosCard] : [iosCard, androidCard]}
        </div>

        {phone === null ? (
          <section className="mt-6 flex flex-col items-center gap-5 rounded-3xl border border-[var(--border)] bg-[var(--surface-muted)] px-6 py-6 sm:flex-row sm:gap-8">
            <span className="shrink-0 rounded-2xl bg-white p-2 ring-1 ring-black/10">
              <Image src="/app-qr.svg" alt={t("QR code for this page")} width={132} height={132} unoptimized />
            </span>
            <div className="text-center sm:text-left">
              <h2 className="text-sm font-semibold">{t("On a computer?")}</h2>
              <p className="mt-1 text-sm leading-relaxed text-[var(--muted)]">
                {t(
                  "Point your phone's camera at this code to open this page on your phone, or type learn.ethanyanxu.com/app into its browser."
                )}
              </p>
            </div>
          </section>
        ) : null}

        <footer className="pt-8 text-center text-xs leading-relaxed text-[var(--muted)]">
          {t("You need a YanLearn account first. Accounts, enrollment and courses are managed on this website.")}
        </footer>
      </div>
    </main>
  );
}
