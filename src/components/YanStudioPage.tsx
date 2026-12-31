"use client";

import Link from "next/link";
import LanguageToggle from "@/lib/i18n/LanguageToggle";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { yanStudioPrices, yanStudioUrl } from "@/lib/yanStudio";

/**
 * YanStudio, the founder's own paid business: what it makes, how ordering works, and about
 * it. Shown on its own page (/yanstudio) and as a tab beside Help. The words match
 * YanStudio's own site. Keep the line saying that it is separate from YanLearn and that
 * paying it is not a donation.
 */
function YanStudioSections() {
  const { t } = useI18n();
  const price = (amount: number) => `CA$${amount}`;

  const services = [
    {
      title: t("Standard website"),
      price: price(yanStudioPrices.standardWebsite),
      text: t("For businesses that need a professional site to show who they are and what they sell."),
    },
    {
      title: t("Business website"),
      price: price(yanStudioPrices.businessWebsite),
      text: t("For businesses that also want to manage customers and data, and take payments, on their website."),
    },
    {
      title: t("iOS app development"),
      price: price(yanStudioPrices.iosApp),
      text: t("Native apps for iPhone and iPad. We also help you get them onto the App Store."),
    },
    {
      title: t("AI agents"),
      price: t("From {price}", { price: price(yanStudioPrices.aiAgentFrom) }),
      text: t("An assistant that handles one task for your business, using the tools you already have."),
    },
  ];

  const steps = [
    { title: t("Tell us what you need"), text: t("Tell us about your business and what the website should do.") },
    { title: t("Read the agreement"), text: t("We fill in your details automatically, in English and Chinese.") },
    { title: t("We send the scope"), text: t("We go through your request and send back a list of exactly what we'll build.") },
    { title: t("You confirm"), text: t("You have 5 business days to confirm that list. The agreement takes effect only then.") },
    { title: t("Pay the deposit, work starts"), text: t("The deposit is due within 3 business days. 50% to start, 30% at the test version, 20% before launch.") },
  ];

  const about = [
    { title: t("Founder"), text: t("Ethan Yan Xu started YanStudio in August 2026 and is the contact named in every agreement.") },
    {
      title: t("What we can build"),
      text: t("We've built online ordering for a restaurant, a tutoring platform, interactive maps, simulators, and native apps on the App Store."),
    },
    { title: t("What we offer"), text: t("Business websites, iOS apps, AI agents and technical consulting. Our site and agreements are in English and Chinese.") },
  ];

  return (
    <>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t("What we make")}</h2>
        <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
          {services.map((service) => (
            <li key={service.title} className="py-3">
              <p className="flex items-baseline justify-between gap-4 text-sm font-semibold">
                {service.title}
                <span className="whitespace-nowrap tabular-nums">{service.price}</span>
              </p>
              <p className="mt-1 text-sm leading-relaxed text-[var(--muted)]">{service.text}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t("How ordering works")}</h2>
        <ol className="space-y-3 text-sm leading-relaxed">
          {steps.map((step, index) => (
            <li key={step.title} className="flex gap-3">
              <span className="w-4 shrink-0 font-semibold tabular-nums text-[var(--muted)]">{index + 1}</span>
              <p>
                <span className="font-semibold">{step.title}</span>
                <span className="block text-[var(--muted)]">{step.text}</span>
              </p>
            </li>
          ))}
        </ol>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t("About YanStudio")}</h2>
        <dl className="space-y-3 text-sm leading-relaxed">
          {about.map((item) => (
            <div key={item.title}>
              <dt className="font-semibold">{item.title}</dt>
              <dd className="text-[var(--muted)]">{item.text}</dd>
            </div>
          ))}
        </dl>
      </section>

      <a
        href={yanStudioUrl}
        target="_blank"
        rel="noreferrer"
        className="inline-flex rounded-full bg-[var(--foreground)] px-5 py-2.5 text-sm font-semibold text-[var(--background)] transition hover:opacity-90"
      >
        {t("Visit YanStudio")}
      </a>
    </>
  );
}

function SeparateBusiness() {
  const { t } = useI18n();
  return (
    <p className="text-sm leading-relaxed text-[var(--muted)]">
      {t("YanStudio is a separate paid business run by YanLearn's founder. Payments to it are not donations to SickKids.")}
    </p>
  );
}

/** The dashboard tab. */
export function YanStudioMenu() {
  return (
    <section className="space-y-8 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
      <header className="space-y-1">
        <h2 className="text-2xl font-semibold tracking-tight text-[var(--foreground)]">YanStudio</h2>
        <SeparateBusiness />
      </header>
      <YanStudioSections />
    </section>
  );
}

export default function YanStudioPage() {
  const { t } = useI18n();
  return (
    <div className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <main className="mx-auto w-full max-w-3xl space-y-10 px-6 py-12">
        <header className="space-y-2">
          <div className="flex items-center justify-between gap-4">
            <Link href="/" className="text-sm text-[var(--muted)] underline">
              {t("Back to YanLearn")}
            </Link>
            <LanguageToggle />
          </div>
          <h1 className="text-3xl font-semibold tracking-tight">YanStudio</h1>
          <SeparateBusiness />
        </header>
        <YanStudioSections />
      </main>
    </div>
  );
}
