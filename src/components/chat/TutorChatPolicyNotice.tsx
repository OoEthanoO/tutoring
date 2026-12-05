"use client";

import type { ChatChannel } from "@/lib/courseChat";
import { useI18n } from "@/lib/i18n/I18nProvider";

export default function TutorChatPolicyNotice({ tutorPolicy }: { tutorPolicy?: ChatChannel["tutorChatPolicy"] | null }) {
  const { t, locale } = useI18n();
  const startLabel = tutorPolicy?.startsAt ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "America/Toronto" }).format(new Date(tutorPolicy.startsAt)) : null;

  return tutorPolicy && (tutorPolicy.showInstall || tutorPolicy.policyActive || startLabel) ? (
        <aside className="space-y-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-sm">
          {tutorPolicy.showInstall ? (
            <p><a href="https://apps.apple.com/ca/app/yanlearn/id6840799471" className="font-semibold underline">{t("Install YanLearn on your iPhone")}</a>{" "}
              {t("Sign in and enable chat notifications when prompted. You can also read messages here on the website.")}</p>
          ) : null}
          {tutorPolicy.policyActive ? (
            <p>{t("Open student messages in your website course chats within 72 hours. Each overdue unread message is half a chat strike.")}</p>
          ) : startLabel ? (
            <p>{t("Starting {date} (Eastern time), each new student message not read within 72 hours is half a chat strike.", { date: startLabel })}</p>
          ) : null}
          {(tutorPolicy.chatStrikes ?? 0) > 0 ? <p>{t("Your chat strikes: {count}", { count: tutorPolicy.chatStrikes ?? 0 })}</p> : null}
        </aside>
      ) : null;
}
