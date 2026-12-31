"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";
import { fundraiserCampaignUrl } from "@/lib/fundraising";
import { useI18n } from "@/lib/i18n/I18nProvider";

/** Splits translated text at a {token} placeholder so an element can sit there in either word order. */
function withElement(text: string, token: string, element: ReactNode): ReactNode {
  const parts = text.split(`{${token}}`);
  return parts.map((part, index) => (
    <Fragment key={index}>
      {index > 0 ? element : null}
      {part}
    </Fragment>
  ));
}

type HomeMenuProps = {
  onOpenTeamTab: () => void;
  onOpenCourses: () => void;
};

type ImpactFigures = {
  generatedAt: string;
  hoursTaught: number;
  enrollments: number;
  tutors: number | null;
  raised: number | null;
};

export default function HomeMenu({ onOpenTeamTab, onOpenCourses }: HomeMenuProps) {
  const { t, locale } = useI18n();
  const [impact, setImpact] = useState<ImpactFigures | null>(null);

  // The same public figures the Impact page shows, from the same place, so the two pages
  // cannot disagree and nobody has to remember to update the home page.
  useEffect(() => {
    const loadImpact = async () => {
      try {
        const response = await fetch("/api/impact");
        if (!response.ok) return;
        const data = (await response.json()) as Partial<ImpactFigures>;
        if (typeof data.hoursTaught === "number" && typeof data.enrollments === "number") {
          setImpact({
            generatedAt: typeof data.generatedAt === "string" ? data.generatedAt : new Date().toISOString(),
            hoursTaught: data.hoursTaught,
            enrollments: data.enrollments,
            tutors: typeof data.tutors === "number" ? data.tutors : null,
            raised: typeof data.raised === "number" ? data.raised : null,
          });
        }
      } catch {
        // The page still reads well without the figures.
      }
    };

    void loadImpact();
  }, []);

  // Rounded exactly as the Impact page rounds them.
  const hours = impact ? Math.round(impact.hoursTaught).toLocaleString() : null;
  const enrollments = impact ? impact.enrollments.toLocaleString() : null;
  const asOf = impact
    ? new Date(impact.generatedAt).toLocaleDateString(locale, { month: "long", year: "numeric", timeZone: "America/Toronto" })
    : null;

  const raised = impact?.raised ?? null;
  const teamCount = impact?.tutors ?? null;

  const stats: { value: string; label: string; href?: string }[] = impact
    ? [
        ...(impact.raised !== null ? [{ value: "$" + impact.raised.toLocaleString(), label: t("raised for SickKids"), href: fundraiserCampaignUrl }] : []),
        ...(impact.tutors !== null ? [{ value: impact.tutors.toLocaleString(), label: t("tutors and team members") }] : []),
        { value: hours ?? "", label: t("hours taught") },
        { value: enrollments ?? "", label: t("enrollments") },
      ]
    : [];

  const steps: { title: string; text: string; icon: ReactNode }[] = [
    {
      title: t("Pick a course"),
      text: t("Browse the Courses tab by subject. Each card shows the tutor, the class times and the spots left."),
      icon: <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5v-15zM4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5" />,
    },
    {
      title: t("Donate and apply"),
      text: t("Open the course's donation link (the donation goes straight to SickKids), then send the short application form. A paid course says so on its card."),
      icon: <path d="M12 20s-7-4.4-7-9.5A4 4 0 0 1 12 8a4 4 0 0 1 7 2.5C19 15.6 12 20 12 20z" />,
    },
    {
      title: t("Join your classes"),
      text: t("Classes are live on the YanLearn website. You get a reminder before each one."),
      icon: (
        <>
          <rect x="3" y="6" width="13" height="12" rx="2.5" />
          <path d="M16 10.5l5-3v9l-5-3" />
        </>
      ),
    },
  ];

  return (
    <section id="home" className="space-y-8">
      <div className="home-hero overflow-hidden rounded-3xl border border-[var(--border)] px-6 py-10 sm:px-10 sm:py-14">
        <p className="text-sm font-semibold uppercase tracking-wider text-[var(--muted)]">{t("Education for all")}</p>
        <h2 className="mt-3 max-w-2xl text-3xl font-semibold leading-tight tracking-tight text-[var(--foreground)] sm:text-4xl">
          {t("Online classes for Grades 6 to 12, taught by high school students.")}
        </h2>
        <p className="mt-4 max-w-2xl text-base text-[var(--muted)]">
          {t("Live classes in a variety of subjects. Course donations are paid directly to SickKids.")}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={onOpenCourses}
            className="rounded-full bg-[var(--foreground)] px-5 py-2.5 text-sm font-semibold text-[var(--background)] transition hover:opacity-90"
          >
            {t("Browse courses")}
          </button>
          <button
            type="button"
            onClick={onOpenTeamTab}
            className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 py-2.5 text-sm font-semibold text-[var(--foreground)] transition hover:border-[var(--foreground)]"
          >
            {t("Meet the team")}
          </button>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map((stat) => (
          <div key={stat.label} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-5 py-4">
            <dd className="text-2xl font-semibold tracking-tight text-[var(--foreground)]">
              {stat.href ? (
                <a
                  href={stat.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${stat.value} ${stat.label} · ${t("Coding for SickKids")}`}
                  className="underline decoration-1 underline-offset-4 hover:decoration-2"
                >
                  {stat.value}
                </a>
              ) : stat.value}
            </dd>
            <dt className="mt-1 text-sm text-[var(--muted)]">{stat.label}</dt>
          </div>
        ))}
      </dl>

      <div className="space-y-3">
        <h3 className="text-lg font-semibold text-[var(--foreground)]">{t("How it works")}</h3>
        <ol className="grid gap-3 md:grid-cols-3">
          {steps.map((step, index) => (
            <li key={step.title} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-[var(--surface-muted)] text-[var(--foreground)]">
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  {step.icon}
                </svg>
              </span>
              <p className="mt-3 text-base font-semibold text-[var(--foreground)]">
                {index + 1}. {step.title}
              </p>
              <p className="mt-1 text-sm text-[var(--muted)]">{step.text}</p>
            </li>
          ))}
        </ol>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <h3 className="text-lg font-semibold text-[var(--foreground)]">{t("About the program")}</h3>
          <p className="text-sm text-[var(--muted)]">
            {t("YanLearn is a free online tutoring platform. Originally launched in July 2023 as Ethan's Coding Classroom, it has expanded to include multiple passionate tutors teaching a variety of subjects to students in grades 6-12.")}
          </p>
          <p className="text-sm text-[var(--muted)]">
            {t("All YanLearn tutors are current IB/AP high school students with excellent grades in their respective subjects. Our classes are live online classes on the YanLearn website, with a requirement of a donation fee to enjoy 10 lessons per term.")}{" "}
            {impact
              ? t("As of {date}, more than {hours} hours have been taught, and there have been more than {enrollments} enrollments in our program.", {
                  date: asOf ?? "",
                  hours: hours ?? "",
                  enrollments: enrollments ?? "",
                })
              : null}
          </p>
        </div>
        <div className="space-y-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <h3 className="text-lg font-semibold text-[var(--foreground)]">{t("Coding for SickKids")}</h3>
          <p className="text-sm text-[var(--muted)]">
            {t("The \"Coding for SickKids\" fundraising campaign initiated by Yan is operated by the SickKids Fundraising platform, where any donations are paid directly to hospitals.")}
          </p>
          {raised !== null ? (
            <p className="text-sm font-semibold text-[var(--foreground)]">
              {withElement(
                t("{campaign} has raised {amount}", { amount: "$" + raised.toLocaleString() }),
                "campaign",
                <a
                  href={fundraiserCampaignUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline"
                >
                  {t("Coding for SickKids")}
                </a>,
              )}
            </p>
          ) : null}
          <h3 className="pt-2 text-lg font-semibold text-[var(--foreground)]">{t("Our team")}</h3>
          <p className="text-sm text-[var(--muted)]">
            {t("YanLearn was founded by passionate high school students dedicated to making quality education accessible to everyone.")}{" "}
            {teamCount !== null ? t("We have {count} dedicated team members across different roles and generations.", { count: teamCount }) + " " : ""}
            {withElement(
              t("Open the {tab} tab to meet everyone and read the mission."),
              "tab",
              <button type="button" onClick={onOpenTeamTab} className="underline hover:text-[var(--foreground)] transition-colors">{t("Our team")}</button>,
            )}
          </p>
        </div>
      </div>

      <div className="space-y-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
        <h3 className="text-lg font-semibold text-[var(--foreground)]">
          {t("Letter of Support")}
        </h3>
        <p className="text-sm text-[var(--muted)]">
          {t("You can view our Letter of Support from SickKids Foundation below.")}
        </p>
        <div className="mt-4 w-full h-[600px] rounded border border-[var(--border)] overflow-hidden">
          <object
            data="/Letter%20of%20Support%20from%20SickKids%20Foundation.pdf"
            type="application/pdf"
            width="100%"
            height="100%"
            className="w-full h-full"
          >
            <embed
              src="/Letter%20of%20Support%20from%20SickKids%20Foundation.pdf"
              type="application/pdf"
              width="100%"
              height="100%"
              className="w-full h-full"
            />
          </object>
        </div>
      </div>

      {/* The founder's own business. Kept last, away from anything about donations. */}
      <a
        href="/yanstudio"
        className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-6 py-4 transition hover:border-[var(--foreground)]"
      >
        <span className="text-sm text-[var(--muted)]">
          <span className="font-semibold text-[var(--foreground)]">YanStudio</span>
          {" · "}
          {t("YanLearn's founder also builds websites, iOS apps and AI agents for businesses. It's a separate paid business.")}
        </span>
        <span className="text-sm font-semibold text-[var(--foreground)]">{t("See services")} →</span>
      </a>
    </section>
  );
}
