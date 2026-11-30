import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy - YanLearn",
  description: "What YanLearn collects, why, who sees it, and how to delete it.",
};

const updated = "December 1, 2026";
const contact = "yanlearnorg@gmail.com";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="space-y-2 text-sm leading-relaxed text-[var(--foreground)]">{children}</div>
    </section>
  );
}

/** The privacy policy for the website and the YanLearn app. Keep it true to what the site does. */
export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <main className="mx-auto w-full max-w-3xl space-y-8 px-6 py-12">
        <div className="space-y-2">
          <Link href="/" className="text-sm text-[var(--muted)] underline">
            Back to YanLearn
          </Link>
          <h1 className="text-3xl font-semibold tracking-tight">Privacy</h1>
          <p className="text-sm text-[var(--muted)]">Last updated {updated}</p>
          <p className="text-sm leading-relaxed">
            YanLearn is a student-run tutoring organization. This page explains what we collect on this website and in
            the YanLearn app, why, who can see it, and how to have it deleted. Many of our students are under 18; if
            you are a parent or guardian, you can ask us anything below on your child&apos;s behalf.
          </p>
        </div>

        <Section title="What we collect">
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <strong>Your account:</strong> your name, email address and password (stored only as a one-way hash, so
              nobody can read it), and, if you give them, your grade and school.
            </li>
            <li>
              <strong>Course applications:</strong> what you fill in when you apply for a course, such as the
              student&apos;s name and a parent or guardian&apos;s name and phone number.
            </li>
            <li>
              <strong>Discord:</strong> if you connect a Discord account, its user ID and username, so the right
              people get into the right class channels.
            </li>
            <li>
              <strong>Classes:</strong> which courses you are in, attendance, and service hours for tutors. Classes
              held in the website&apos;s class rooms are recorded (audio, shared screens, the whiteboard and the
              tutor&apos;s camera) so the course&apos;s students can watch them again.
            </li>
            <li>
              <strong>Messages:</strong> what you write in course chats, and any message you report to us.
            </li>
            <li>
              <strong>Feedback:</strong> the optional feedback form at the end of a course.
            </li>
            <li>
              <strong>Emails we send:</strong> a log of each email (who it went to, its subject, and whether it was
              delivered).
            </li>
          </ul>
          <p>
            We do not use advertising, analytics or tracking tools, on the website or in the app, and we never sell or
            rent anyone&apos;s information.
          </p>
        </Section>

        <Section title="Why we use it">
          <p>
            Only to run YanLearn: to let you into your courses and classes, send class reminders and updates, keep
            course chats safe, record tutors&apos; volunteer hours, and improve our courses from your feedback.
          </p>
        </Section>

        <Section title="Who can see it">
          <ul className="list-disc space-y-1 pl-5">
            <li>The tutors of a course see the names of its students, its chat, and its attendance.</li>
            <li>
              Other students in a course see your name and what you write in its chat, and hear and see you in class
              if you speak or share.
            </li>
            <li>
              YanLearn&apos;s management (our founder, CEO and COO) can see accounts, applications and reports, to run
              the organization and keep it safe.
            </li>
            <li>
              A few services help us run the site: an email delivery service sends our emails, a storage service holds
              class recordings, and Discord, if you use it, carries Discord classes. They receive only what they need
              to do that.
            </li>
          </ul>
        </Section>

        <Section title="Money">
          <p>
            YanLearn never handles money or payment details. Donations go straight to SickKids through its own
            fundraising page, and a paid course&apos;s fee goes straight to its tutor.
          </p>
        </Section>

        <Section title="How long we keep it">
          <p>
            Class recordings are deleted 7 days after the class. Everything else is kept while your account exists.
          </p>
        </Section>

        <Section title="Deleting your account">
          <p>
            You can delete your account yourself in the YanLearn app (Account, then Delete Account), or ask us at{" "}
            <a className="underline" href={`mailto:${contact}`}>
              {contact}
            </a>
            . Deleting it removes your account, applications, enrollments, attendance and other account data. Messages
            you wrote in course chats stay in those chats as &quot;Former member&quot;, so other people&apos;s replies
            still make sense; ask us if you want them removed too.
          </p>
        </Section>

        <Section title="The YanLearn app">
          <p>
            The app uses the same account and shows the same courses, chats and classes as the website. It keeps you
            signed in on your device, remembers people you block on that device, and sets class reminders on the
            device itself. It asks for the microphone (to speak in class) and the camera (for tutors) only when you
            use them.
          </p>
        </Section>

        <Section title="Questions">
          <p>
            Email{" "}
            <a className="underline" href={`mailto:${contact}`}>
              {contact}
            </a>{" "}
            with any question about your information, or to see, correct or delete it. If this page changes, the date
            at the top changes too.
          </p>
        </Section>
      </main>
    </div>
  );
}
