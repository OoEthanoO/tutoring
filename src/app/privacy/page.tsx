import type { Metadata } from "next";
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { getServerLang, getServerT } from "@/lib/i18n/server";
import { langLocale } from "@/lib/i18n/lang";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT();
  return {
    title: t("Privacy - YanLearn"),
    description: t("What YanLearn collects, why, who sees it, and how to delete it."),
  };
}

// Last updated: December 31, 2026 (shown in the visitor's language).
const updatedAt = Date.UTC(2026, 11, 31);
const contact = "yanlearnorg@gmail.com";

/** Renders translated text with {name} placeholders replaced by elements, in the translation's word order. */
function fill(text: string, elements: Record<string, ReactNode>): ReactNode {
  return text.split(/(\{\w+\})/).map((part, index) => {
    const name = /^\{(\w+)\}$/.exec(part)?.[1];
    return <Fragment key={index}>{name && name in elements ? elements[name] : part}</Fragment>;
  });
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="space-y-2 text-sm leading-relaxed text-[var(--foreground)]">{children}</div>
    </section>
  );
}

/** The privacy policy for the website and the YanLearn app. Keep it true to what the site does. */
export default async function PrivacyPage() {
  const [t, lang] = await Promise.all([getServerT(), getServerLang()]);
  const updated = new Date(updatedAt).toLocaleDateString(langLocale(lang), {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
  const email = (
    <a className="underline" href={`mailto:${contact}`}>
      {contact}
    </a>
  );
  return (
    <div className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <main className="mx-auto w-full max-w-3xl space-y-8 px-6 py-12">
        <div className="space-y-2">
          <Link href="/" className="text-sm text-[var(--muted)] underline">
            {t("Back to YanLearn")}
          </Link>
          <h1 className="text-3xl font-semibold tracking-tight">{t("Privacy")}</h1>
          <p className="text-sm text-[var(--muted)]">{t("Last updated {date}", { date: updated })}</p>
          <p className="text-sm leading-relaxed">
            {t(
              "YanLearn is a student-run tutoring organization. This page explains what we collect on this website and in the YanLearn app, why, who can see it, and how to have it deleted. Many of our students are under 18; if you are a parent or guardian, you can ask us anything below on your child's behalf.",
            )}
          </p>
        </div>

        <Section title={t("What we collect")}>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <strong>{t("Your account:")}</strong>{" "}
              {t(
                "your name, email address and password (stored only as a one-way hash, so nobody can read it), and, if you give them, your grade and school.",
              )}
            </li>
            <li>
              <strong>{t("Course applications:")}</strong>{" "}
              {t(
                "what you fill in when you apply for a course, such as the student's name and a parent or guardian's name and phone number.",
              )}
            </li>
            <li>
              <strong>{t("Discord:")}</strong>{" "}
              {t(
                "if you connect a Discord account, its user ID and username, so the right people get into the right class channels.",
              )}
            </li>
            <li>
              <strong>{t("Classes:")}</strong>{" "}
              {t(
                "which courses you are in, attendance, and service hours for tutors. Classes held in the website's class rooms are recorded (audio, shared screens, the whiteboard and the tutor's camera) so the course's students can watch them again.",
              )}
            </li>
            <li>
              <strong>{t("Messages:")}</strong> {t("what you write in course chats, and any message you report to us.")}
            </li>
            <li>
              <strong>{t("Feedback:")}</strong> {t("the optional feedback form at the end of a course.")}
            </li>
            <li>
              <strong>{t("Emails we send:")}</strong>{" "}
              {t("a log of each email (who it went to, its subject, and whether it was delivered).")}
            </li>
          </ul>
          <p>
            {t(
              "We show no ads from other companies, though the website does link to YanStudio, our founder's own paid business. We do not use analytics or tracking tools, on the website or in the app, and we never sell or rent anyone's information.",
            )}
          </p>
        </Section>

        <Section title={t("Why we use it")}>
          <p>
            {t(
              "Only to run YanLearn: to let you into your courses and classes, send class reminders and updates, keep course chats safe, record tutors' volunteer hours, and improve our courses from your feedback.",
            )}
          </p>
        </Section>

        <Section title={t("Who can see it")}>
          <ul className="list-disc space-y-1 pl-5">
            <li>{t("The tutors of a course see the names of its students, its chat, and its attendance.")}</li>
            <li>{t("A private message in a course chat is seen by its sender and that course's tutor and co-tutor. If one of them reports it, YanLearn's management sees it too.")}</li>
            <li>
              {t(
                "Other students in a course see your name and what you write in its chat, and hear and see you in class if you speak or share.",
              )}
            </li>
            <li>
              {t(
                "YanLearn's management (our founder, CEO and COO) can see accounts, applications and reports, to run the organization and keep it safe.",
              )}
            </li>
            <li>
              {t(
                "A few services help us run the site: an email delivery service sends our emails, a storage service holds class recordings, and Discord, if you use it, carries Discord classes. They receive only what they need to do that.",
              )}
            </li>
          </ul>
        </Section>

        <Section title={t("Money")}>
          <p>
            {t(
              "YanLearn never handles money or payment details. Donations go straight to SickKids through its own fundraising page, and a paid course's fee goes straight to its tutor.",
            )}
          </p>
        </Section>

        <Section title={t("How long we keep it")}>
          <p>
            {t("Class recordings are deleted 7 days after the class. Everything else is kept while your account exists.")}
          </p>
        </Section>

        <Section title={t("Deleting your account")}>
          <p>
            {fill(
              t(
                "You can delete your account yourself in the YanLearn app (Account, then Delete Account), or ask us at {email}. Deleting it removes your account, applications, enrollments, attendance and other account data. Messages you wrote in course chats stay in those chats as \"Former member\", so other people's replies still make sense; ask us if you want them removed too.",
              ),
              { email },
            )}
          </p>
        </Section>

        <Section title={t("The YanLearn app")}>
          <p>
            {t(
              "The app uses the same account and shows the same courses, chats and classes as the website. It keeps you signed in on your device, remembers people you block on that device, and sets class reminders on the device itself. It asks for the microphone (to speak in class) and the camera (for tutors) only when you use them.",
            )}
          </p>
        </Section>

        <Section title={t("Questions")}>
          <p>
            {fill(
              t(
                "Email {email} with any question about your information, or to see, correct or delete it. If this page changes, the date at the top changes too.",
              ),
              { email },
            )}
          </p>
        </Section>
      </main>
    </div>
  );
}
