"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import CourseChat from "@/components/chat/CourseChat";
import TutorChatPolicyNotice from "@/components/chat/TutorChatPolicyNotice";
import { chatUnreadEvent, shownAuthorName, unreadLabel, type ChatChannel } from "@/lib/courseChat";
import { groupChatChannels } from "@/lib/courseChatOrdering";
import { isUuid } from "@/lib/courseAccess";
import { useLiveRefresh } from "@/lib/useLiveRefresh";
import { useI18n } from "@/lib/i18n/I18nProvider";

/**
 * The Chat page: the viewer's course channels on the left, the open one on
 * the right. `/?menu=chat&course=<id>` opens a channel directly. On a phone
 * the list comes first, then the chat with a way back.
 */

const roleLabel: Record<ChatChannel["role"], string> = {
  tutor: "You teach this course",
  management: "Management",
  student: "Enrolled",
};

const shortTime = (value: string, locale: string) => {
  const then = new Date(value);
  const now = new Date();
  const sameDay = then.toDateString() === now.toDateString();
  return sameDay
    ? then.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })
    : then.toLocaleDateString(locale, { month: "short", day: "numeric" });
};

export default function ChatMenu() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const courseParam = searchParams.get("course");
  const selectedId = isUuid(courseParam) ? courseParam : null;

  const [channels, setChannels] = useState<ChatChannel[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [pastOpen, setPastOpen] = useState<boolean | null>(null);
  const [now, setNow] = useState(Date.now);

  const load = useCallback(async () => {
    const response = await fetch("/api/chat?view=organized", { cache: "no-store" });
    const data = (await response.json().catch(() => null)) as { channels?: ChatChannel[]; error?: string } | null;
    if (!response.ok || !data?.channels) {
      throw new Error(data?.error ?? "Your chats could not be loaded.");
    }
    setChannels(data.channels);
    setNow(Date.now());
    setError("");
  }, []);

  useEffect(() => {
    const first = () => {
      load().catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Your chats could not be loaded."));
    };
    first();
    // Reading or posting in the open chat changes the badges and previews here.
    const onUnread = () => {
      load().catch(() => null);
    };
    window.addEventListener(chatUnreadEvent, onUnread);
    return () => window.removeEventListener(chatUnreadEvent, onUnread);
  }, [load]);

  useLiveRefresh(load, { enabled: channels !== null, intervalMs: 15_000 });

  const open = (courseId: string | null) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("menu", "chat");
    if (courseId) params.set("course", courseId);
    else params.delete("course");
    router.push(`${pathname}?${params.toString()}`, { scroll: false });
  };

  const selected = channels?.find((channel) => channel.courseId === selectedId) ?? null;
  const tutorPolicy = channels?.find((channel) => channel.tutorChatPolicy)?.tutorChatPolicy;
  const groups = groupChatChannels(channels ?? [], query, now, locale);
  const searching = Boolean(query.trim());
  const showPast = searching || (pastOpen ?? groups.past.some((channel) => channel.courseId === selectedId));
  const noResults = searching && Boolean(channels?.length) &&
    groups.upcoming.length + groups.active.length + groups.past.length === 0;
  const scheduleTime = new Intl.DateTimeFormat(locale, {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
  });

  const channelList = (items: ChatChannel[]) => (
    <ul>
      {items.map((channel) => {
        const isOpen = channel.courseId === selectedId;
        const unread = isOpen ? 0 : channel.unread;
        const schedule = channel.schedule;
        return (
          <li key={channel.courseId}>
            <button
              type="button"
              aria-current={isOpen ? "page" : undefined}
              onClick={() => open(channel.courseId)}
              className={`flex w-full flex-col gap-0.5 border-b border-[var(--border)] px-4 py-3 text-left transition hover:bg-[var(--surface-muted)] ${
                isOpen ? "bg-[var(--surface-muted)]" : ""
              }`}
            >
              <span className="flex w-full min-w-0 items-center gap-2">
                <span
                  className={`min-w-0 flex-1 truncate text-sm text-[var(--foreground)] ${
                    unread > 0 || isOpen ? "font-semibold" : "font-medium"
                  }`}
                  title={channel.title}
                >
                  {channel.title}
                </span>
                {unread > 0 ? (
                  <span
                    aria-label={t("{count} unread", { count: unreadLabel(unread) })}
                    className="shrink-0 rounded-full bg-red-600 px-1.5 py-0.5 text-xs font-bold leading-none text-white"
                  >
                    {unreadLabel(unread)}
                  </span>
                ) : channel.lastMessage ? (
                  <span className="shrink-0 text-xs text-[var(--muted)]">{shortTime(channel.lastMessage.createdAt, locale)}</span>
                ) : null}
              </span>
              {schedule?.liveStart ? (
                <span className="text-xs font-semibold text-[var(--foreground)]">{t("Live now")}</span>
              ) : schedule?.nextStart ? (
                <span className="text-xs font-semibold text-[var(--foreground)]">
                  {t("Next class: {time}", { time: scheduleTime.format(new Date(schedule.nextStart)) })}
                </span>
              ) : schedule?.lastEnd ? (
                <span className="text-xs text-[var(--muted)]">
                  {t("Last class: {date}", {
                    date: new Date(schedule.lastEnd).toLocaleDateString(locale, { month: "short", day: "numeric", year: "numeric" }),
                  })}
                </span>
              ) : null}
              {channel.hasUnreadScheduleUpdate && !isOpen ? (
                <span className="text-xs font-semibold text-[var(--foreground)]">{t("Unread schedule update")}</span>
              ) : null}
              <span className="w-full truncate text-xs text-[var(--muted)]">
                {channel.lastMessage
                  ? [shownAuthorName(channel.lastMessage.authorName), channel.lastMessage.preview].filter(Boolean).join(": ")
                  : t("No messages yet")}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );

  return (
    <section className="space-y-4">
      <header>
        <h2 className="text-lg font-semibold text-[var(--foreground)]">{t("Chat")}</h2>
        <p className="text-sm text-[var(--muted)]">
          {t(
            "One channel for each of your courses, shared by its tutors and students. The same chat appears beside the class when it meets."
          )}
        </p>
        <p className="mt-1 text-sm text-[var(--muted)]">
          <a href="/app" className="font-semibold text-[var(--foreground)] underline">
            {t("Get the YanLearn app")}
          </a>{" "}
          {t("to chat and join classes from your phone.")}
        </p>
      </header>

      <TutorChatPolicyNotice tutorPolicy={tutorPolicy} />

      {error && channels === null ? (
        <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {t(error)}
        </p>
      ) : null}

      <div className="grid h-[calc(100dvh-13rem)] min-h-[26rem] overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] md:grid-cols-[18rem_minmax(0,1fr)]">
        <nav
          aria-label={t("Course channels")}
          className={`min-h-0 overflow-y-auto border-[var(--border)] md:block md:border-r ${selectedId ? "hidden" : "block"}`}
        >
          <div className="sticky top-0 z-10 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2.5">
            <input
              type="search"
              aria-label={t("Search course chats")}
              placeholder={t("Search course chats")}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] outline-offset-2"
            />
          </div>
          {channels === null && !error ? (
            <p className="px-4 py-6 text-sm text-[var(--muted)]">{t("Loading your courses…")}</p>
          ) : null}
          {channels !== null && channels.length === 0 ? (
            <p className="px-4 py-6 text-sm text-[var(--muted)]">
              {t("You have no course chats yet. Enroll in a course and its chat appears here.")}
            </p>
          ) : null}
          {noResults ? (
            <p className="px-4 py-6 text-sm text-[var(--muted)]">{t("No course chats match your search.")}</p>
          ) : null}
          {groups.upcoming.length ? (
            <section aria-labelledby="chat-upcoming">
              <h3 id="chat-upcoming" className="px-4 pb-1 pt-3 text-xs font-semibold text-[var(--muted)]">
                {t("Live and up next")}
              </h3>
              {channelList(groups.upcoming)}
            </section>
          ) : null}
          {groups.active.length ? (
            <section aria-labelledby="chat-active">
              <h3 id="chat-active" className="px-4 pb-1 pt-3 text-xs font-semibold text-[var(--muted)]">
                {t("Active course chats")}
              </h3>
              {channelList(groups.active)}
            </section>
          ) : null}
          {groups.past.length ? (
            <section aria-labelledby="chat-past">
              <h3 id="chat-past" className="px-4 pb-1 pt-3 text-xs font-semibold text-[var(--muted)]">
                {searching ? t("Past course chats") : (
                  <button
                    type="button"
                    aria-expanded={showPast}
                    aria-controls="chat-past-list"
                    onClick={() => setPastOpen(!showPast)}
                    className="flex w-full items-center gap-2 py-1.5 text-left"
                  >
                    <span aria-hidden="true">{showPast ? "▾" : "▸"}</span>
                    {t("Past course chats")} ({groups.past.length})
                  </button>
                )}
              </h3>
              <div id="chat-past-list" hidden={!showPast}>
                {showPast ? channelList(groups.past) : null}
              </div>
            </section>
          ) : null}
        </nav>

        <div className={`min-h-0 min-w-0 flex-col md:flex ${selectedId ? "flex" : "hidden"}`}>
          {selectedId ? (
            <>
              <div className="flex items-center gap-3 border-b border-[var(--border)] px-4 py-3">
                <button
                  type="button"
                  onClick={() => open(null)}
                  className="rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] md:hidden"
                >
                  ← {t("Courses")}
                </button>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-[var(--foreground)]">{selected?.title ?? t("Course chat")}</p>
                  {selected ? <p className="text-xs text-[var(--muted)]">{t(roleLabel[selected.role])}</p> : null}
                </div>
              </div>
              <div className="min-h-0 flex-1">
                <CourseChat courseId={selectedId} variant="page" />
              </div>
            </>
          ) : (
            <p className="m-auto px-6 text-center text-sm text-[var(--muted)]">{t("Choose a course to open its chat.")}</p>
          )}
        </div>
      </div>
    </section>
  );
}
