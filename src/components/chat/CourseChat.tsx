"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  canDeleteChatMessage,
  canEditChatMessage,
  chatMaxLength,
  chatRefreshEvent,
  chatTextParts,
  chatUnreadEvent,
  groupChatMessages,
  mergeChatMessages,
  olderCursor,
  privateCommand,
  readPrivateCommand,
  ruleMessageOf,
  shownAuthorName,
  startsCommand,
  validateChatBody,
  type ChatBadge,
  type ChatMessage,
  type ChatMessagesResponse,
  type ChatViewer,
} from "@/lib/courseChat";
import { useLiveRefresh } from "@/lib/useLiveRefresh";
import { useI18n } from "@/lib/i18n/I18nProvider";

type T = ReturnType<typeof useI18n>["t"];

/**
 * One course's chat: the same channel on the Chat page ("page") and beside a
 * class in the class room ("panel"). It polls every 3 seconds, and refreshes
 * at once when the window receives `CustomEvent("yl-chat-refresh", { detail:
 * { courseId } })`.
 */

export type CourseChatProps = {
  courseId: string;
  /** "page" fills its container; "panel" is a narrow column (about 320px) for the class room. */
  variant?: "page" | "panel";
  /** Called when a message from someone else arrives after the first load. */
  onActivity?: () => void;
};

const POLL_MS = 3000;
/** Closer to the bottom than this counts as reading the newest messages. */
const PINNED_SLACK_PX = 80;

const request = async <T,>(url: string, init?: RequestInit): Promise<T> => {
  const response = await fetch(url, {
    cache: "no-store",
    ...init,
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const data = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok || !data) {
    throw new Error(data?.error ?? "The chat could not be reached. Try again.");
  }
  return data;
};

const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong.");

const timeLabel = (value: string, locale: string) =>
  new Date(value).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });

const dayLabel = (day: string, t: T, locale: string) => {
  const [year, month, date] = day.split("-").map(Number);
  const then = new Date(year, month - 1, date);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((today.getTime() - then.getTime()) / 86400000);
  if (days === 0) return t("Today");
  if (days === 1) return t("Yesterday");
  return then.toLocaleDateString(locale, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: then.getFullYear() === today.getFullYear() ? undefined : "numeric",
  });
};

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("") || "?";

const badgeClass: Record<ChatBadge, string> = {
  Tutor: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  Management: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
};

function Badge({ badge }: { badge: ChatBadge | null }) {
  const { t } = useI18n();
  if (!badge) return null;
  const label = badge === "Tutor" ? t("Tutor") : t("Management");
  return <span className={`rounded-full px-1.5 py-0.5 text-xs font-semibold leading-none ${badgeClass[badge]}`}>{label}</span>;
}

/** Plain text with its web addresses as links. Nothing a member types is ever treated as markup. */
function ChatText({ body }: { body: string }) {
  const parts = useMemo(() => chatTextParts(body), [body]);
  return (
    <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">
      {parts.map((part, index) =>
        part.type === "link" ? (
          <a
            key={index}
            href={part.href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="text-sky-700 underline underline-offset-2 dark:text-sky-300"
          >
            {part.text}
          </a>
        ) : (
          <span key={index}>{part.text}</span>
        )
      )}
    </span>
  );
}

const actionButton =
  "rounded-md px-2 py-1 text-xs font-medium text-[var(--muted)] transition hover:bg-[var(--border)] hover:text-[var(--foreground)]";

export default function CourseChat(props: CourseChatProps) {
  // A different course is a different chat: nothing carries over.
  return <ChatRoom key={props.courseId} {...props} />;
}

function ChatRoom({ courseId, variant = "page", onActivity }: CourseChatProps) {
  const { t, locale } = useI18n();
  const [viewer, setViewer] = useState<ChatViewer | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [draft, setDraft] = useState("");
  const [toTutor, setToTutor] = useState(false);
  const [menuClosed, setMenuClosed] = useState(false);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [newCount, setNewCount] = useState(0);
  const [highlightId, setHighlightId] = useState<string | null>(null);

  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  // The list as last applied: callbacks read it without waiting for a render.
  const messagesRef = useRef<ChatMessage[]>([]);
  const hasMoreRef = useRef(false);
  const cursorRef = useRef<string | null>(null);
  const pinnedRef = useRef(true);
  const olderBusyRef = useRef(false);
  const restoreRef = useRef<{ height: number; top: number } | null>(null);
  const markedRef = useRef<string | null>(null);
  const activityRef = useRef(onActivity);

  useEffect(() => {
    activityRef.current = onActivity;
  });

  const apply = useCallback((incoming: ChatMessage[], includeOlder = false): boolean => {
    const next = mergeChatMessages(messagesRef.current, incoming, includeOlder ? false : hasMoreRef.current);
    if (next === messagesRef.current) return false;
    messagesRef.current = next;
    setMessages(next);
    return true;
  }, []);

  const markRead = useCallback(() => {
    const list = messagesRef.current;
    const newest = list[list.length - 1];
    if (!newest || markedRef.current === newest.id || document.visibilityState === "hidden") return;
    markedRef.current = newest.id;
    request(`/api/chat/${courseId}/read`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ throughMessageId: newest.id }),
    })
      .then(() => window.dispatchEvent(new CustomEvent(chatUnreadEvent, { detail: { courseId } })))
      .catch(() => {
        markedRef.current = null;
      });
  }, [courseId]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const data = await request<ChatMessagesResponse>(`/api/chat/${courseId}/messages`);
        if (cancelled) return;
        cursorRef.current = data.cursor;
        hasMoreRef.current = data.hasMore;
        setHasMore(data.hasMore);
        setViewer(data.viewer);
        apply(data.messages);
        const newest = data.messages[data.messages.length - 1];
        if (data.viewer.role !== "tutor" && newest && data.lastReadAt && !(Date.parse(newest.createdAt) > Date.parse(data.lastReadAt))) {
          markedRef.current = newest.id;
        } else {
          markRead();
        }
      } catch (error) {
        if (!cancelled) setLoadError(messageOf(error));
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [courseId, apply, markRead]);

  useEffect(() => {
    const onVisible = () => {
      if (pinnedRef.current) markRead();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [markRead]);

  const refresh = useCallback(async () => {
    const cursor = cursorRef.current;
    if (!cursor) return;
    const data = await request<ChatMessagesResponse>(`/api/chat/${courseId}/messages?after=${encodeURIComponent(cursor)}`);
    if (data.cursor > (cursorRef.current ?? "")) cursorRef.current = data.cursor;
    const known = new Set(messagesRef.current.map((message) => message.id));
    if (!apply(data.messages)) return;
    const shown = new Set(messagesRef.current.map((message) => message.id));
    const fresh = data.messages.filter(
      (message) => !known.has(message.id) && shown.has(message.id) && !message.deleted && message.author.id !== data.viewer.id
    );
    if (fresh.length === 0) return;
    activityRef.current?.();
    if (pinnedRef.current) markRead();
    else setNewCount((count) => count + fresh.length);
  }, [courseId, apply, markRead]);

  useLiveRefresh(refresh, { enabled: viewer !== null, intervalMs: POLL_MS });

  useEffect(() => {
    const onRefresh = (event: Event) => {
      const detail = (event as CustomEvent<{ courseId?: string } | undefined>).detail;
      if (detail?.courseId && detail.courseId !== courseId) return;
      refresh().catch(() => null);
    };
    window.addEventListener(chatRefreshEvent, onRefresh);
    return () => window.removeEventListener(chatRefreshEvent, onRefresh);
  }, [courseId, refresh]);

  // Keeps the reader where they were: at the bottom if they were there, or on
  // the same message after an older page was added above it.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const restore = restoreRef.current;
    if (restore) {
      restoreRef.current = null;
      scroller.scrollTop = scroller.scrollHeight - restore.height + restore.top;
    } else if (pinnedRef.current) {
      scroller.scrollTop = scroller.scrollHeight;
    }
  }, [messages]);

  const loadOlder = useCallback(async () => {
    const before = olderCursor(messagesRef.current);
    if (!before || !hasMoreRef.current || olderBusyRef.current) return;
    olderBusyRef.current = true;
    setLoadingOlder(true);
    try {
      const data = await request<ChatMessagesResponse>(
        `/api/chat/${courseId}/messages?before=${encodeURIComponent(before)}`
      );
      const scroller = scrollerRef.current;
      restoreRef.current = scroller ? { height: scroller.scrollHeight, top: scroller.scrollTop } : null;
      if (!apply(data.messages, true)) restoreRef.current = null;
      hasMoreRef.current = data.hasMore;
      setHasMore(data.hasMore);
    } catch (error) {
      setNotice(messageOf(error));
    } finally {
      olderBusyRef.current = false;
      setLoadingOlder(false);
    }
  }, [courseId, apply]);

  const scrollToBottom = () => {
    const scroller = scrollerRef.current;
    pinnedRef.current = true;
    setNewCount(0);
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
    markRead();
  };

  const onScroll = () => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const pinned = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < PINNED_SLACK_PX;
    pinnedRef.current = pinned;
    if (pinned) {
      setNewCount(0);
      markRead();
    }
    if (scroller.scrollTop < PINNED_SLACK_PX) void loadOlder();
  };

  const command = readPrivateCommand(draft);
  const remaining = chatMaxLength - command.body.trim().length;
  const canSend = !busy && command.body.trim().length > 0 && remaining >= 0;
  // A tutor's private messages are answers, so only the reply decides for them.
  const mayWriteTutor = viewer !== null && viewer.role !== "tutor";
  const isPrivate = Boolean(replyTo?.privateWith) || (mayWriteTutor && (toTutor || command.isPrivate));
  const showCommands = mayWriteTutor && !menuClosed && startsCommand(draft);
  const pickCommand = () => {
    setDraft(`${privateCommand} `);
    inputRef.current?.focus();
  };

  const send = async () => {
    const checked = validateChatBody(command.body);
    if (busy) return;
    if (!checked.ok) {
      if (draft.trim()) setNotice(checked.error);
      return;
    }
    setBusy(true);
    setNotice("");
    try {
      const data = await request<{ message: ChatMessage }>(`/api/chat/${courseId}/messages`, {
        method: "POST",
        body: JSON.stringify({
          // A tutor's text goes as typed: the server answers a command it cannot carry out.
          body: mayWriteTutor ? checked.body : draft,
          replyToId: replyTo?.id ?? null,
          ...(isPrivate ? { private: true } : {}),
        }),
      });
      pinnedRef.current = true;
      markedRef.current = data.message.id;
      apply([data.message]);
      setDraft("");
      setReplyTo(null);
      setNewCount(0);
      window.dispatchEvent(new CustomEvent(chatUnreadEvent, { detail: { courseId } }));
    } catch (error) {
      setNotice(messageOf(error));
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  };

  const saveEdit = async () => {
    if (!editing || busy) return;
    const checked = validateChatBody(editing.text);
    if (!checked.ok) {
      setNotice(checked.error);
      return;
    }
    setBusy(true);
    setNotice("");
    try {
      const data = await request<{ message: ChatMessage }>(`/api/chat/${courseId}/messages/${editing.id}`, {
        method: "PATCH",
        body: JSON.stringify({ body: checked.body }),
      });
      apply([data.message]);
      setEditing(null);
    } catch (error) {
      setNotice(messageOf(error));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (message: ChatMessage) => {
    if (busy || !window.confirm(t("Delete this message? This cannot be undone."))) return;
    setBusy(true);
    setNotice("");
    try {
      const data = await request<{ message: ChatMessage }>(`/api/chat/${courseId}/messages/${message.id}`, {
        method: "DELETE",
      });
      apply([data.message]);
      if (replyTo?.id === message.id) setReplyTo(null);
      if (editing?.id === message.id) setEditing(null);
    } catch (error) {
      setNotice(messageOf(error));
    } finally {
      setBusy(false);
    }
  };

  const report = async (message: ChatMessage) => {
    if (busy) return;
    const reason = window.prompt(
      t(
        "Report this message from {name} to YanLearn's management? Say why (for example bullying, something inappropriate, spam):",
        { name: message.author.name }
      )
    );
    if (reason === null) return;
    setBusy(true);
    setNotice("");
    try {
      await request(`/api/chat/${courseId}/messages/${message.id}/report`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      setNotice(t("Reported. YanLearn's management will look at it."));
    } catch (error) {
      setNotice(messageOf(error));
    } finally {
      setBusy(false);
    }
  };

  const jumpTo = (messageId: string) => {
    const target = scrollerRef.current?.querySelector<HTMLElement>(`[data-message-id="${messageId}"]`);
    if (!target) {
      setNotice(t("That message is further up. Scroll up to load it."));
      return;
    }
    target.scrollIntoView?.({ block: "center", behavior: "smooth" });
    setHighlightId(messageId);
    window.setTimeout(() => setHighlightId((current) => (current === messageId ? null : current)), 1600);
  };

  const onComposerKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (showCommands && !event.shiftKey && !event.nativeEvent.isComposing && (event.key === "Enter" || event.key === "Tab")) {
      event.preventDefault();
      pickCommand();
    } else if (showCommands && event.key === "Escape") {
      setMenuClosed(true);
    } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    } else if (event.key === "Escape" && replyTo) {
      setReplyTo(null);
    }
  };

  const onEditKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void saveEdit();
    } else if (event.key === "Escape") {
      setEditing(null);
    }
  };

  // A deleted message disappears, as on Discord; replies to it say so.
  const days = useMemo(() => groupChatMessages(messages.filter((message) => !message.deleted)), [messages]);
  const isPanel = variant === "panel";
  const gutter = isPanel ? "px-3" : "px-4";

  const renderActions = (message: ChatMessage) => {
    if (!viewer || editing?.id === message.id) return null;
    const rule = ruleMessageOf(message);
    const mayEdit = canEditChatMessage(rule, viewer.id);
    const mayDelete = canDeleteChatMessage(rule, viewer);
    return (
      <span className="absolute -top-3 right-2 z-10 flex rounded-lg border border-[var(--border)] bg-[var(--surface)] opacity-0 shadow-sm transition focus-within:opacity-100 group-hover/message:opacity-100 [@media(hover:none)]:static [@media(hover:none)]:mt-1 [@media(hover:none)]:w-fit [@media(hover:none)]:opacity-100 [@media(hover:none)]:shadow-none">
        <button
          type="button"
          className={actionButton}
          onClick={() => {
            setReplyTo(message);
            inputRef.current?.focus();
          }}
        >
          {t("Reply")}
        </button>
        {mayEdit ? (
          <button type="button" className={actionButton} onClick={() => setEditing({ id: message.id, text: message.body })}>
            {t("Edit")}
          </button>
        ) : null}
        {mayDelete ? (
          <button type="button" className={actionButton} disabled={busy} onClick={() => void remove(message)}>
            {t("Delete")}
          </button>
        ) : null}
        {message.kind === "message" && message.author.id && message.author.id !== viewer.id ? (
          <button type="button" className={actionButton} disabled={busy} onClick={() => void report(message)}>
            {t("Report")}
          </button>
        ) : null}
      </span>
    );
  };

  const renderBody = (message: ChatMessage) => {
    if (editing?.id === message.id) {
      return (
        <div className="mt-1 space-y-1">
          <textarea
            autoFocus
            aria-label={t("Edit message")}
            value={editing.text}
            onChange={(event) => setEditing({ id: message.id, text: event.target.value })}
            onKeyDown={onEditKey}
            rows={Math.min(8, Math.max(2, editing.text.split("\n").length))}
            className="w-full resize-none rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--foreground)] outline-none focus:border-[var(--foreground)]"
          />
          <p className="flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
            <span>{t("Enter to save, Esc to cancel.")}</span>
            <button type="button" className="font-semibold text-[var(--foreground)] underline" disabled={busy} onClick={() => void saveEdit()}>
              {t("Save")}
            </button>
            <button type="button" className="underline" onClick={() => setEditing(null)}>
              {t("Cancel")}
            </button>
          </p>
        </div>
      );
    }
    return (
      <p className="text-sm leading-relaxed text-[var(--foreground)]">
        <ChatText body={message.body} />
        {message.editedAt ? (
          <span className="ml-1 text-xs text-[var(--muted)]" title={new Date(message.editedAt).toLocaleString(locale)}>
            {t("(edited)")}
          </span>
        ) : null}
      </p>
    );
  };

  const renderQuote = (message: ChatMessage) => {
    const quote = message.replyTo;
    const quotedName = quote ? shownAuthorName(quote.authorName) : null;
    if (!quote) return null;
    if (quote.deleted) {
      return <p className="mb-0.5 border-l-2 border-[var(--border)] pl-2 text-xs italic text-[var(--muted)]">{t("Original message was deleted")}</p>;
    }
    return (
      <button
        type="button"
        onClick={() => jumpTo(quote.id)}
        title={t("Go to the message")}
        className="mb-0.5 block max-w-full truncate border-l-2 border-[var(--border)] pl-2 text-left text-xs text-[var(--muted)] transition hover:border-[var(--foreground)] hover:text-[var(--foreground)]"
      >
        {quotedName ? <span className="font-semibold">{quotedName} </span> : null}
        {quote.preview}
      </button>
    );
  };

  const rowClass = (message: ChatMessage) =>
    `group/message relative rounded-md transition-colors hover:bg-[var(--surface-muted)] ${
      highlightId === message.id ? "bg-amber-500/15" : ""
    }`;

  return (
    <section
      aria-label={t("Course chat")}
      className={`relative flex h-full min-h-0 flex-col bg-[var(--surface)] text-[var(--foreground)] ${
        isPanel ? "w-80 max-w-full" : "w-full"
      }`}
    >
      <div
        ref={scrollerRef}
        onScroll={onScroll}
        role="log"
        aria-live="polite"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-3"
      >
        {loadError ? (
          <p role="alert" className={`${gutter} py-8 text-center text-sm text-red-600 dark:text-red-400`}>
            {t(loadError)}
          </p>
        ) : viewer === null ? (
          <p className={`${gutter} py-8 text-center text-sm text-[var(--muted)]`}>{t("Loading messages…")}</p>
        ) : (
          <>
            {hasMore ? (
              <p className="pb-2 text-center">
                <button type="button" className={actionButton} disabled={loadingOlder} onClick={() => void loadOlder()}>
                  {loadingOlder ? t("Loading…") : t("Load older messages")}
                </button>
              </p>
            ) : days.length > 0 ? (
              <p className={`${gutter} pb-2 text-center text-xs text-[var(--muted)]`}>{t("This is the start of the chat.")}</p>
            ) : null}
            {days.length === 0 ? (
              <p className={`${gutter} py-8 text-center text-sm text-[var(--muted)]`}>
                {t("No messages yet. Say hello to the class.")}
              </p>
            ) : null}
            {days.map((group) => (
              <div key={group.day}>
                <div className={`${gutter} my-2 flex items-center gap-3`} role="separator">
                  <span className="h-px flex-1 bg-[var(--border)]" />
                  <span className="text-xs font-semibold text-[var(--muted)]">{dayLabel(group.day, t, locale)}</span>
                  <span className="h-px flex-1 bg-[var(--border)]" />
                </div>
                {group.runs.map((run) => {
                  const first = run.messages[0];
                  if (first.kind === "system") {
                    return (
                      <div key={run.key} data-message-id={first.id} className={`${gutter} py-1`}>
                        <div className={`${rowClass(first)} border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-2`}>
                          {renderActions(first)}
                          <p className="mb-0.5 flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
                            <time dateTime={first.createdAt}>{timeLabel(first.createdAt, locale)}</time>
                          </p>
                          <p className="text-sm leading-relaxed text-[var(--foreground)]">
                            <ChatText body={first.body} />
                          </p>
                        </div>
                      </div>
                    );
                  }
                  return (
                    <div key={run.key} className={`${gutter} flex gap-2.5 pt-2`}>
                      <span
                        aria-hidden="true"
                        className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--border)] text-xs font-bold text-[var(--foreground)]"
                      >
                        {initialsOf(first.author.name)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-1">
                          <span className="text-sm font-semibold text-[var(--foreground)]">{first.author.name}</span>
                          <Badge badge={first.author.badge} />
                          <time dateTime={first.createdAt} className="text-xs text-[var(--muted)]">
                            {timeLabel(first.createdAt, locale)}
                          </time>
                          {first.privateWith ? (
                            <span className="rounded-full bg-violet-500/15 px-1.5 py-0.5 text-xs font-semibold leading-none text-violet-700 dark:text-violet-300">
                              {first.privateWith.id === viewer.id ? t("Private with the tutor") : t("Private with {name}", { name: first.privateWith.name })}
                            </span>
                          ) : null}
                        </p>
                        {run.messages.map((message) => (
                          <div
                            key={message.id}
                            data-message-id={message.id}
                            title={new Date(message.createdAt).toLocaleString(locale)}
                            className={`${rowClass(message)} px-1 py-0.5`}
                          >
                            {renderActions(message)}
                            {renderQuote(message)}
                            {renderBody(message)}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </>
        )}
      </div>

      {newCount > 0 ? (
        <button
          type="button"
          onClick={scrollToBottom}
          className="absolute bottom-24 left-1/2 z-10 -translate-x-1/2 rounded-full bg-[var(--foreground)] px-3 py-1.5 text-xs font-semibold text-[var(--background)] shadow-lg"
        >
          {newCount === 1 ? t("1 new message") : t("{count} new messages", { count: newCount })} ↓
        </button>
      ) : null}

      {viewer !== null ? (
        <div className={`${gutter} border-t border-[var(--border)] py-3`}>
          {notice ? (
            <p role="alert" className="mb-2 text-xs text-red-600 dark:text-red-400">
              {t(notice)}
            </p>
          ) : null}
          {replyTo ? (
            <p className="mb-2 flex items-center gap-2 rounded-lg bg-[var(--surface-muted)] px-3 py-1.5 text-xs text-[var(--muted)]">
              <span className="min-w-0 flex-1 truncate">
                {t("Replying to")}
                {replyTo.kind === "system" ? null : (
                  <> <span className="font-semibold text-[var(--foreground)]">{replyTo.author.name}</span></>
                )}
                {t(":")} {replyTo.body}
              </span>
              <button type="button" className="shrink-0 underline" onClick={() => setReplyTo(null)}>
                {t("Cancel")}
              </button>
            </p>
          ) : null}
          {mayWriteTutor ? (
            <div role="group" aria-label={t("Send to")} className="mb-2 flex flex-wrap items-center gap-1 text-xs">
              <span className="mr-1 text-[var(--muted)]">{t("Send to")}</span>
              {[false, true].map((tutor) => (
                <button
                  key={String(tutor)}
                  type="button"
                  aria-pressed={isPrivate === tutor}
                  disabled={Boolean(replyTo?.privateWith) || command.isPrivate}
                  onClick={() => {
                    setToTutor(tutor);
                    inputRef.current?.focus();
                  }}
                  className={`rounded-full border border-[var(--border)] px-2.5 py-1 font-semibold text-[var(--muted)] transition aria-pressed:text-white ${
                    tutor ? "aria-pressed:border-violet-600 aria-pressed:bg-violet-600" : "aria-pressed:border-sky-700 aria-pressed:bg-sky-700"
                  }`}
                >
                  {tutor ? t("Tutor only") : t("Everyone")}
                </button>
              ))}
            </div>
          ) : null}
          {isPrivate ? (
            <p className="mb-2 text-xs text-violet-700 dark:text-violet-300">
              {mayWriteTutor
                ? t("Private: only you and the course's tutor and co-tutor can read this.")
                : t("Private: only {name} and the course's tutor and co-tutor can read this.", { name: replyTo?.privateWith?.name ?? "" })}
            </p>
          ) : null}
          <div className="relative flex items-end gap-2">
            {showCommands ? (
              <div className="absolute bottom-full left-0 right-0 z-20 mb-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1 shadow-lg">
                <button
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={pickCommand}
                  className="block w-full rounded-lg bg-[var(--surface-muted)] px-3 py-2 text-left text-sm"
                >
                  <span className="font-semibold">{privateCommand}</span>{" "}
                  <span className="text-xs text-[var(--muted)]">{t("Send a private message to the tutor")}</span>
                </button>
              </div>
            ) : null}
            <textarea
              ref={inputRef}
              aria-label={t("Message")}
              placeholder={!isPrivate ? t("Message the class") : mayWriteTutor ? t("Message the tutor") : t("Reply privately")}
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value);
                setMenuClosed(false);
                if (notice) setNotice("");
              }}
              onKeyDown={onComposerKey}
              rows={Math.min(6, Math.max(1, draft.split("\n").length))}
              className={`min-h-10 min-w-0 flex-1 resize-none rounded-xl border bg-[var(--surface)] px-3 py-2 text-sm text-[var(--foreground)] outline-none placeholder:text-[var(--muted)] ${
                isPrivate ? "border-violet-500 focus:border-violet-600" : "border-[var(--border)] focus:border-[var(--foreground)]"
              }`}
            />
            <button
              type="button"
              onClick={() => void send()}
              disabled={!canSend}
              className="h-10 shrink-0 rounded-xl bg-[var(--foreground)] px-4 text-sm font-semibold text-[var(--background)] transition disabled:opacity-40"
            >
              {t("Send")}
            </button>
          </div>
          <p className="mt-1 flex justify-between gap-2 text-xs text-[var(--muted)]">
            <span>{isPanel ? t("Enter to send") : t("Enter to send, Shift+Enter for a new line")}</span>
            {remaining <= 200 ? (
              <span aria-live="polite" className={remaining < 0 ? "font-semibold text-red-600 dark:text-red-400" : ""}>
                {remaining < 0
                  ? t("{count} over the limit", { count: -remaining })
                  : t("{count} left", { count: remaining })}
              </span>
            ) : null}
          </p>
        </div>
      ) : null}
    </section>
  );
}
