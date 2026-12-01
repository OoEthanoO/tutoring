"use client";

import { Fragment, useEffect, useState } from "react";
import { getCurrentUser, onAuthChange } from "@/lib/authClient";
import { useI18n } from "@/lib/i18n/I18nProvider";

export default function PublicHome() {
  const { t } = useI18n();
  const [isSignedIn, setIsSignedIn] = useState<boolean | null>(null);
  const [tutors, setTutors] = useState<{ name: string; generation: string | null; role: string }[]>([]);
  const [raised, setRaised] = useState<number | null>(null);

  useEffect(() => {
    const load = async () => {
      const user = await getCurrentUser();
      setIsSignedIn(Boolean(user));
    };

    load();

    return onAuthChange(load);
  }, []);

  useEffect(() => {
    const loadTutors = async () => {
      const response = await fetch("/api/tutors");
      if (!response.ok) {
        return;
      }

      const data = (await response.json()) as { tutors?: { name: string; generation: string | null; role: string }[] };
      setTutors(data.tutors ?? []);
    };

    loadTutors();
  }, []);

  useEffect(() => {
    const loadRaised = async () => {
      const response = await fetch("/api/fundraising/total");
      if (!response.ok) {
        return;
      }
      const data = (await response.json()) as { raised?: number | null };
      setRaised(typeof data.raised === "number" ? data.raised : null);
    };

    loadRaised();
  }, []);

  if (isSignedIn || isSignedIn === null) {
    return null;
  }

  return (
    <section
      id="home"
      className="space-y-6 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6"
    >
      <header className="space-y-1">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--muted)]">
          {t("Home")}
        </p>
        <h2 className="text-lg font-semibold text-[var(--foreground)]">
          YanLearn
        </h2>
      </header>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-[var(--foreground)]">
          {t("About the Program")}
        </h3>
        <p className="text-sm text-[var(--muted)]">
          {t("YanLearn is a free online tutoring platform. Originally launched in July 2023 as Ethan's Coding Classroom, it has expanded to include multiple passionate tutors teaching a variety of subjects to students in grades 6-12.")}
        </p>
        <p className="text-sm text-[var(--muted)]">
          {t("In addition, The \"Coding for SickKids\" fundraising campaign initiated by Yan is operated by the SickKids Fundraise platform where any donations are paid directly to hospitals. Everyone is welcomed to donate to help sick kids in need.")}
        </p>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-[var(--foreground)]">
          {t("About the Founder")}
        </h3>
        <p className="text-sm text-[var(--muted)]">
          {t("Yan Xu, Toronto Highschooler, programming and computer science enthusiast, 6 years of coding experience, fluent in Java, C++, and Python. Exam score of 5 on AP Computer Science Applied and excellent results in CCC. As of January 2026, more than 280 classes have been taught and more than 230 people have participated in the program.")}
        </p>
      </div>
      {raised !== null ? (
        <p className="text-sm font-semibold text-[var(--foreground)]">
          {t("{campaign} has raised {amount}", { amount: "$" + raised.toLocaleString() })
            .split("{campaign}")
            .map((part, index) => (
              <Fragment key={index}>
                {index > 0 ? (
                  <a
                    href="https://give.sickkidsfoundation.com/fundraisers/codingforsickkids/ethan--s-coding-class"
                    target="_blank"
                    rel="noreferrer"
                    className="underline"
                  >
                    {t("Coding for SickKids")}
                  </a>
                ) : null}
                {part}
              </Fragment>
            ))}
        </p>
      ) : null}
      {tutors.length ? (
        <div className="space-y-4">
          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-[var(--foreground)]">
              {t("Our Core Team")}
            </h3>
            <div className="flex flex-wrap gap-2 transition-all duration-300">
              {tutors
                .filter((tutor) => !tutor.generation || tutor.role === "founder")
                .map((tutor, index) => {
                  const displayName = tutor.name.replace(/\bExecutive\b/gi, "EXEC");
                  return (
                    <span
                      key={`${tutor.name}-${index}`}
                      className="inline-flex items-center rounded-full border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-1 text-xs font-medium text-[var(--muted)] hover:border-[var(--foreground)] hover:text-[var(--foreground)] transition-colors"
                    >
                      {displayName}
                    </span>
                  );
                })}
            </div>
          </div>
          
          {Array.from(new Set(tutors.map((tutor) => tutor.generation).filter(Boolean))).sort().reverse().map((generation) => {
            const genTutors = tutors.filter((tutor) => tutor.generation === generation);
            if (!genTutors.length) return null;
            return (
              <div key={generation} className="space-y-2">
                <h3 className="text-sm font-semibold text-[var(--foreground)]">
                  {t("{generation} Executives", { generation: String(generation) })}
                </h3>
                <div className="flex flex-wrap gap-2 transition-all duration-300">
                  {genTutors.map((tutor, index) => {
                    const displayName = tutor.name.replace(/\bExecutive\b/gi, "EXEC");
                    return (
                      <span
                        key={`${tutor.name}-${index}`}
                        className="inline-flex items-center rounded-full border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-1 text-xs font-medium text-[var(--muted)] hover:border-[var(--foreground)] hover:text-[var(--foreground)] transition-colors"
                      >
                        {displayName}
                      </span>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-[var(--foreground)]">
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
    </section>
  );
}
