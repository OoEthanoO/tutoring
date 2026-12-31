"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { getCurrentUser, onAuthChange } from "@/lib/authClient";
import { setHasUnsavedData, hasAnyUnsavedData } from "@/lib/unsavedData";
import { readStorage, writeStorage } from "@/lib/browserStorage";
import { useI18n } from "@/lib/i18n/I18nProvider";

export default function Footer({ siteCommit }: { siteCommit: string | null }) {
  const { t } = useI18n();
  const [isCreditHovered, setIsCreditHovered] = useState(false);
  const [isFeedbackHovered, setIsFeedbackHovered] = useState(false);
  const [isSignedIn, setIsSignedIn] = useState(false);
  const [isFeedbackOpen, setIsFeedbackOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [isSubmittingFeedback, setIsSubmittingFeedback] = useState(false);
  const [feedbackStatus, setFeedbackStatus] = useState<{
    type: "idle" | "error" | "success";
    message: string;
  }>({ type: "idle", message: "" });

  const [pendingCommit, setPendingCommit] = useState<string | null>(null);
  const [reloadBlocked, setReloadBlocked] = useState(false);
  const [isCommitHovered, setIsCommitHovered] = useState(false);
  const [isSourceHovered, setIsSourceHovered] = useState(false);
  const dismissedCommitRef = useRef<string | null>(null);
  const backdropClickedRef = useRef(false);

  useEffect(() => {
    if (!siteCommit) return;
    const dismissedKey = "yanlearn_dismissed_deploy_commit";
    dismissedCommitRef.current = readStorage(dismissedKey);
    const controller = new AbortController();
    let timeout: number | undefined;

    const checkCommit = async () => {
      try {
        const response = await fetch("/api/health", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok || controller.signal.aborted) return;
        const { commit } = (await response.json()) as { commit?: unknown };
        if (controller.signal.aborted || typeof commit !== "string" || !/^[a-f0-9]{40}$/.test(commit)) return;

        setPendingCommit(
          commit !== siteCommit && commit !== dismissedCommitRef.current
            ? commit : null
        );
      } catch {
        // Keep the current build label if the network is unavailable.
      } finally {
        if (!controller.signal.aborted) timeout = window.setTimeout(checkCommit, 15000);
      }
    };

    void checkCommit();
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [siteCommit]);

  const handleReloadNow = () => {
    if (hasAnyUnsavedData()) {
      setReloadBlocked(true);
      return;
    }
    window.location.reload();
  };

  const handleDismissUpdate = () => {
    if (pendingCommit !== null) {
      writeStorage("yanlearn_dismissed_deploy_commit", pendingCommit);
      dismissedCommitRef.current = pendingCommit;
    }
    setReloadBlocked(false);
    setPendingCommit(null);
  };

  useEffect(() => {
    const load = async () => {
      const user = await getCurrentUser();
      setIsSignedIn(Boolean(user));
    };

    load();
    return onAuthChange(load);
  }, []);

  useEffect(() => {
    const hasUnsavedFeedback = isFeedbackOpen && message.trim().length > 0;
    setHasUnsavedData("footer-feedback", hasUnsavedFeedback);
    return () => setHasUnsavedData("footer-feedback", false);
  }, [isFeedbackOpen, message]);

  const onSubmitFeedback = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmittingFeedback) {
      return;
    }

    setIsSubmittingFeedback(true);
    setFeedbackStatus({ type: "idle", message: "" });
    try {
      const response = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: message.trim(),
        }),
      });

      const payload = (await response.json().catch(() => null)) as
        | { error?: string }
        | null;

      if (!response.ok) {
        throw new Error(payload?.error ?? t("Unable to send feedback."));
      }

      setMessage("");
      setFeedbackStatus({
        type: "success",
        message: t("Thanks. Your feedback has been sent."),
      });
    } catch (error) {
      setFeedbackStatus({
        type: "error",
        message:
          error instanceof Error ? error.message : t("Unable to send feedback."),
      });
    } finally {
      setIsSubmittingFeedback(false);
    }
  };

  return (
    <>
      <div aria-hidden="true" className="h-16" />
      {pendingCommit !== null ? (
        <div className="fixed bottom-20 left-1/2 z-[100] w-[min(92vw,34rem)] -translate-x-1/2 rounded-2xl border border-[var(--border)] bg-[var(--surface-raised)] px-4 py-3 shadow-xl backdrop-blur-md">
          <div className="flex flex-row items-center justify-between gap-3">
            <div className="text-left">
              <p className="text-sm font-semibold text-[var(--foreground)]">{t("A different website build is available")}</p>
              <p className="text-xs text-[var(--muted)]">
                {reloadBlocked
                  ? t("You have unsaved work. Finish that first, then reload when ready.")
                  : t("You can reload now, or keep working and reload later when it is convenient.")}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDismissUpdate}
                className="inline-flex h-8 items-center rounded-full border border-[var(--border)] px-3 text-xs font-medium leading-none text-[var(--foreground)] transition hover:bg-[var(--border)] whitespace-nowrap"
              >
                {t("Not now")}
              </button>
              <button
                type="button"
                onClick={handleReloadNow}
                className="inline-flex h-8 items-center rounded-full bg-[var(--foreground)] px-3 text-xs font-semibold leading-none text-[var(--background)] transition hover:opacity-90 whitespace-nowrap"
              >
                {t("Reload")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      <footer className="scrollbar-hide fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-1/2 z-30 w-fit max-w-[calc(100vw-2rem)] -translate-x-1/2 overflow-x-auto rounded-full border border-[var(--border)] bg-[var(--background)]/90 px-4 py-2 text-center text-xs text-[var(--muted)] shadow-sm backdrop-blur">
        <div className="flex w-max items-center justify-center gap-4">
        <a
          href="https://ethanyanxu.com"
          target="_blank"
          rel="noreferrer"
          className="transition-colors"
          onMouseEnter={() => setIsCreditHovered(true)}
          onMouseLeave={() => setIsCreditHovered(false)}
          onFocus={() => setIsCreditHovered(true)}
          onBlur={() => setIsCreditHovered(false)}
        >
          <span style={{ color: isCreditHovered ? "#3b82f6" : "var(--muted)" }}>
            {t("Made with ❤️ by Yan Xu")}
          </span>
        </a>

        <a href="/yanstudio" className="text-[var(--muted)] transition-colors hover:text-[#3b82f6]">
          YanStudio
        </a>

        <a href="/app" className="text-[var(--muted)] transition-colors hover:text-[#3b82f6]">
          {t("Get the app")}
        </a>

        <a href="/privacy" className="text-[var(--muted)] transition-colors hover:text-[#3b82f6]">
          {t("Privacy")}
        </a>

          <a
            href="/commits"
            className="transition-colors"
            onMouseEnter={() => setIsCommitHovered(true)}
            onMouseLeave={() => setIsCommitHovered(false)}
            onFocus={() => setIsCommitHovered(true)}
            onBlur={() => setIsCommitHovered(false)}
          >
            <span style={{ color: isCommitHovered ? "#3b82f6" : "var(--muted)" }}>
              {siteCommit ? t("Commit {commit}", { commit: siteCommit.slice(0, 7) }) : t("Commit history")}
            </span>
          </a>

        <a
          href="https://github.com/OoEthanoO/tutoring"
          target="_blank"
          rel="noreferrer"
          className="transition-colors"
          onMouseEnter={() => setIsSourceHovered(true)}
          onMouseLeave={() => setIsSourceHovered(false)}
          onFocus={() => setIsSourceHovered(true)}
          onBlur={() => setIsSourceHovered(false)}
        >
          <span style={{ color: isSourceHovered ? "#3b82f6" : "var(--muted)" }}>
            {t("Source Code")}
          </span>
        </a>

        {isSignedIn ? (
          <button
            type="button"
            className="transition-colors"
            onMouseEnter={() => setIsFeedbackHovered(true)}
            onMouseLeave={() => setIsFeedbackHovered(false)}
            onFocus={() => setIsFeedbackHovered(true)}
            onBlur={() => setIsFeedbackHovered(false)}
            onClick={() => {
              setFeedbackStatus({ type: "idle", message: "" });
              setIsFeedbackOpen(true);
            }}
          >
            <span
              style={{
                color: isFeedbackHovered ? "#3b82f6" : "var(--muted)",
              }}
            >
              {t("Send Feedback")}
            </span>
          </button>
        ) : null}

        <a
          href="https://www.instagram.com/yanlearn/"
          target="_blank"
          rel="noreferrer"
          className="font-bold transition-opacity hover:opacity-80"
        >
          <span
            style={{
              background:
                "linear-gradient(45deg, #f09433, #e6683c, #dc2743, #cc2366, #bc1888)",
              WebkitBackgroundClip: "text",
              WebkitTextFillColor: "transparent",
              backgroundClip: "text",
            }}
          >
            Instagram
          </span>
        </a>

        <span
          className="font-bold"
          style={{
            background: "linear-gradient(45deg, #045c35, #07c160, #2dc100)",
            WebkitBackgroundClip: "text",
            WebkitTextFillColor: "transparent",
            backgroundClip: "text",
          }}
        >
          {t("WeChat: {id}", { id: "helloqujing" })}
        </span>

        <a
          href="mailto:yanlearnorg@gmail.com"
          className="font-medium text-[var(--muted)] transition-colors hover:text-[var(--foreground)]"
        >
          {t("Email: {email}", { email: "yanlearnorg@gmail.com" })}
        </a>
        </div>
      </footer>
      {isFeedbackOpen ? (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 px-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              backdropClickedRef.current = true;
            } else {
              backdropClickedRef.current = false;
            }
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && backdropClickedRef.current) {
              setIsFeedbackOpen(false);
            }
            backdropClickedRef.current = false;
          }}
        >
          <div className="w-full max-w-lg space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-left" onClick={(e) => e.stopPropagation()}>
            <div className="space-y-1">
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--muted)]">
                {t("Feedback")}
              </p>
              <h3 className="text-lg font-semibold text-[var(--foreground)]">
                {t("Send feedback")}
              </h3>
            </div>
            <form className="space-y-4" onSubmit={onSubmitFeedback}>
              <div>
                <label className="text-xs text-[var(--muted)]">{t("Message")}</label>
                <textarea
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                  className="mt-2 min-h-32 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-sm text-[var(--foreground)] outline-none transition focus:border-[var(--foreground)]"
                  placeholder={t("Write your feedback...")}
                  required
                  minLength={10}
                  maxLength={2000}
                />
              </div>
              {feedbackStatus.type !== "idle" ? (
                <p
                  className={
                    feedbackStatus.type === "success"
                      ? "text-xs text-emerald-500"
                      : "text-xs text-red-500"
                  }
                >
                  {feedbackStatus.message}
                </p>
              ) : null}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  className="rounded-full border border-[var(--border)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:border-[var(--foreground)]"
                  onClick={() => setIsFeedbackOpen(false)}
                >
                  {t("Close")}
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingFeedback}
                  className="rounded-full border border-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:bg-[var(--border)] disabled:cursor-not-allowed disabled:opacity-70"
                >
                  {isSubmittingFeedback ? t("Sending...") : t("Send")}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
