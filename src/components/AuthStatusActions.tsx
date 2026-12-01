"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { inAppBrowserAdvice } from "@/lib/inAppBrowser";
import { copyPageLink, useInAppBrowser } from "@/lib/useInAppBrowser";
import {
  getAuthContext,
  getCurrentUser,
  onAuthChange,
  broadcastAuthChange,
} from "@/lib/authClient";
import { isExecutive, isFounder, resolveUserRole } from "@/lib/roles";
import AccountCard from "@/components/AccountCard";
import { useI18n } from "@/lib/i18n/I18nProvider";

const discordServerInviteUrl = "https://discord.gg/yDMdWcs64R";

export default function AuthStatusActions() {
  const { t } = useI18n();
  const [isSignedIn, setIsSignedIn] = useState<boolean | null>(null);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isActorFounder, setIsActorFounder] = useState(false);
  const [isUserExecutive, setIsUserExecutive] = useState(false);
  // Executive or above (CEO, COO, shadows, founder): they keep using Discord.
  const [usesDiscordAsExecutive, setUsesDiscordAsExecutive] = useState(false);
  const [isImpersonating, setIsImpersonating] = useState(false);
  const [isStoppingImpersonation, setIsStoppingImpersonation] = useState(false);
  const [isDiscordLinked, setIsDiscordLinked] = useState(false);
  // Discord retired for students: no Connect Discord, no Join Discord Server.
  const [isDiscordRetired, setIsDiscordRetired] = useState(false);
  // Class reminder emails: tutors may opt out, students always receive them.
  // Whether the option is offered comes from the server so the client can never
  // disagree with who is actually allowed to change it.
  const [canToggleReminderEmails, setCanToggleReminderEmails] = useState(false);
  const [reminderEmailsOn, setReminderEmailsOn] = useState(true);
  const [isSavingReminderEmails, setIsSavingReminderEmails] = useState(false);
  const [reminderEmailsError, setReminderEmailsError] = useState("");
  const [isDisconnectingDiscord, setIsDisconnectingDiscord] = useState(false);
  const [isDisconnectConfirmOpen, setIsDisconnectConfirmOpen] = useState(false);
  const [isConnectConfirmOpen, setIsConnectConfirmOpen] = useState(false);
  // In a chat app's built-in browser (WeChat) the Discord round trip cannot
  // finish, so Connect Discord explains how to move to a real browser instead.
  const inAppBrowser = useInAppBrowser();
  const [isInAppNoticeOpen, setIsInAppNoticeOpen] = useState(false);
  const [linkCopy, setLinkCopy] = useState<"idle" | "copied" | "failed">("idle");
  const [isCheckingEnrollment, setIsCheckingEnrollment] = useState(false);
  const [isJoinGuidanceActive, setIsJoinGuidanceActive] = useState(false);
  const [isEditNameOpen, setIsEditNameOpen] = useState(false);
  const [fullNameDraft, setFullNameDraft] = useState("");
  const [isSavingName, setIsSavingName] = useState(false);
  const [nameStatus, setNameStatus] = useState<{
    type: "idle" | "error" | "success";
    message: string;
  }>({ type: "idle", message: "" });
  const [isEditLegalNameOpen, setIsEditLegalNameOpen] = useState(false);
  const [legalNameDraft, setLegalNameDraft] = useState("");
  const [isSavingLegalName, setIsSavingLegalName] = useState(false);
  const [legalNameStatus, setLegalNameStatus] = useState<{
    type: "idle" | "error" | "success";
    message: string;
  }>({ type: "idle", message: "" });
  const [discordStatus, setDiscordStatus] = useState<{
    type: "idle" | "error" | "success";
    message: string;
  }>({ type: "idle", message: "" });
  const menuRef = useRef<HTMLDivElement | null>(null);
  const backdropClickedRef = useRef(false);

  useEffect(() => {
    let isMounted = true;
    let previousSignedIn: boolean | null = null;

    const load = async () => {
      const auth = await getAuthContext();
      if (!isMounted) return;

      const currentSignedIn = Boolean(auth.user);

      // If transition from signed in to signed out, force reload/redirect
      if (previousSignedIn === true && currentSignedIn === false) {
        window.location.assign("/");
        return;
      }

      previousSignedIn = currentSignedIn;
      setIsSignedIn(currentSignedIn);
      setIsImpersonating(auth.isImpersonating);
      setIsDiscordLinked(Boolean(auth.user?.discord_user_id));
      setIsDiscordRetired(auth.discordRetired === true);

      const actorRole = resolveUserRole(
        auth.actor?.email ?? null,
        auth.actor?.role ?? null
      );
      setIsActorFounder(isFounder(actorRole));

      const userRole = resolveUserRole(
        auth.user?.email ?? null,
        auth.user?.role ?? null
      );
      setIsUserExecutive(userRole === "executive" || userRole === "founder");
      setUsesDiscordAsExecutive(isExecutive(userRole));
    };

    load();

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        load();
      }
    };

    const intervalId = window.setInterval(load, 2 * 60 * 1000); // 2 minute heartbeat
    window.addEventListener("visibilitychange", handleVisibilityChange);
    const removeAuthListener = onAuthChange(load);

    return () => {
      isMounted = false;
      window.clearInterval(intervalId);
      window.removeEventListener("visibilitychange", handleVisibilityChange);
      removeAuthListener();
    };
  }, []);

  useEffect(() => {
    if (!isMenuOpen) {
      return;
    }

    const handleClick = (event: MouseEvent) => {
      if (!menuRef.current) {
        return;
      }

      if (!menuRef.current.contains(event.target as Node)) {
        setIsMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClick);
    return () => {
      document.removeEventListener("mousedown", handleClick);
    };
  }, [isMenuOpen]);

  // Load notification preferences when the menu opens, so the toggle shows the
  // real current value rather than an optimistic guess.
  useEffect(() => {
    if (!isMenuOpen) {
      return;
    }

    let cancelled = false;
    const loadPreferences = async () => {
      try {
        const response = await fetch("/api/auth/profile");
        if (!response.ok) {
          return;
        }
        const payload = (await response.json()) as {
          canToggleClassReminderEmails?: boolean;
          classReminderEmails?: boolean;
        };
        if (cancelled) {
          return;
        }
        setCanToggleReminderEmails(payload.canToggleClassReminderEmails === true);
        setReminderEmailsOn(payload.classReminderEmails !== false);
      } catch {
        // Leave the option hidden if preferences cannot be read.
      }
    };

    void loadPreferences();
    return () => {
      cancelled = true;
    };
  }, [isMenuOpen]);

  useEffect(() => {
    if (discordStatus.type !== "success") {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      setDiscordStatus({ type: "idle", message: "" });
    }, 3500);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [discordStatus.type]);

  if (isSignedIn === null) {
    return null;
  }

  if (isSignedIn) {
    const onSignOut = async () => {
      setIsSigningOut(true);
      await fetch("/api/auth/logout", { method: "POST" });
      broadcastAuthChange();
      window.location.assign("/");
    };

    const onStopImpersonation = async () => {
      setIsStoppingImpersonation(true);
      await fetch("/api/auth/impersonation", { method: "DELETE" });
      broadcastAuthChange();
      setIsStoppingImpersonation(false);
      setIsMenuOpen(false);
    };

    const openNameEditor = async () => {
      setNameStatus({ type: "idle", message: "" });
      const user = await getCurrentUser();
      const fullName = String(user?.full_name ?? "").trim();
      setFullNameDraft(fullName);
      setIsMenuOpen(false);
      setIsEditNameOpen(true);
    };

    const closeNameEditor = () => {
      setNameStatus({ type: "idle", message: "" });
      setIsEditNameOpen(false);
    };

    const saveName = async () => {
      const nextName = fullNameDraft.trim();
      if (!nextName) {
        setNameStatus({ type: "error", message: t("Name cannot be empty.") });
        return;
      }

      setIsSavingName(true);
      setNameStatus({ type: "idle", message: "" });

      const response = await fetch("/api/auth/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fullName: nextName }),
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: string }
          | null;
        setNameStatus({
          type: "error",
          message: payload?.error ?? t("Unable to update name."),
        });
        setIsSavingName(false);
        return;
      }

      setNameStatus({ type: "success", message: t("Name updated.") });
      setTimeout(() => {
        setIsEditNameOpen(false);
        setIsSavingName(false);
        broadcastAuthChange();
      }, 500);
    };

    const toggleReminderEmails = async () => {
      const next = !reminderEmailsOn;
      setIsSavingReminderEmails(true);
      setReminderEmailsError("");
      // Optimistic, reverted below if the server rejects it.
      setReminderEmailsOn(next);

      try {
        const response = await fetch("/api/auth/profile", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ classReminderEmails: next }),
        });
        if (!response.ok) {
          const payload = (await response.json().catch(() => null)) as
            | { error?: string }
            | null;
          // Reverting without saying why reads as the click doing nothing.
          setReminderEmailsOn(!next);
          setReminderEmailsError(payload?.error ?? t("Could not save (HTTP {status}).", { status: response.status }));
        }
      } catch (error) {
        setReminderEmailsOn(!next);
        setReminderEmailsError(
          error instanceof Error ? error.message : t("Could not reach the server.")
        );
      } finally {
        setIsSavingReminderEmails(false);
      }
    };

    const openLegalNameEditor = async () => {
      setLegalNameStatus({ type: "idle", message: "" });
      const user = await getCurrentUser();
      const legalName = String(user?.legal_name ?? "").trim();
      setLegalNameDraft(legalName);
      setIsMenuOpen(false);
      setIsEditLegalNameOpen(true);
    };

    const closeLegalNameEditor = () => {
      setLegalNameStatus({ type: "idle", message: "" });
      setIsEditLegalNameOpen(false);
    };

    const saveLegalName = async () => {
      const nextName = legalNameDraft.trim();

      setIsSavingLegalName(true);
      setLegalNameStatus({ type: "idle", message: "" });

      const response = await fetch("/api/auth/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ legalName: nextName }),
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null;
        setLegalNameStatus({
          type: "error",
          message: payload?.error ?? t("Unable to update legal name."),
        });
        setIsSavingLegalName(false);
        return;
      }

      setLegalNameStatus({ type: "success", message: t("Legal name updated.") });
      setTimeout(() => {
        setIsEditLegalNameOpen(false);
        setIsSavingLegalName(false);
        broadcastAuthChange();
      }, 500);
    };

    const onConnectDiscord = async () => {
      setDiscordStatus({ type: "idle", message: "" });
      setIsJoinGuidanceActive(false);
      setIsMenuOpen(false);
      if (inAppBrowser) {
        setLinkCopy("idle");
        setIsInAppNoticeOpen(true);
        return;
      }

      // Executives use the Discord server whatever they are enrolled in, so
      // the "not enrolled in any courses" warning is for students only.
      if (usesDiscordAsExecutive) {
        window.location.assign("/api/auth/discord/connect");
        return;
      }

      setIsCheckingEnrollment(true);
      try {
        const response = await fetch("/api/enrolled");
        if (response.ok) {
          const data = await response.json();
          const courses = data.courses || [];
          if (courses.length === 0) {
            setIsConnectConfirmOpen(true);
            setIsCheckingEnrollment(false);
            return;
          }
        }
      } catch (err) {
        console.error("Failed to check enrollment", err);
      } finally {
        setIsCheckingEnrollment(false);
      }

      window.location.assign("/api/auth/discord/connect");
    };

    const proceedWithDiscordConnection = () => {
      setIsConnectConfirmOpen(false);
      window.location.assign("/api/auth/discord/connect");
    };

    const onJoinDiscordServer = () => {
      if (!isDiscordLinked) {
        return;
      }
      setIsMenuOpen(false);
      window.open(discordServerInviteUrl, "_blank", "noopener,noreferrer");
    };

    const requestDisconnectDiscord = () => {
      setDiscordStatus({ type: "idle", message: "" });
      setIsMenuOpen(false);
      setIsDisconnectConfirmOpen(true);
    };

    const onDisconnectDiscord = async () => {
      setIsDisconnectConfirmOpen(false);

      setIsDisconnectingDiscord(true);
      setDiscordStatus({ type: "idle", message: "" });

      const response = await fetch("/api/auth/discord/disconnect", {
        method: "POST",
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: string }
          | null;
        setDiscordStatus({
          type: "error",
          message: payload?.error ?? t("Unable to disconnect Discord account."),
        });
        setIsDisconnectingDiscord(false);
        return;
      }

      setDiscordStatus({ type: "success", message: t("Discord account disconnected.") });
      setIsDisconnectingDiscord(false);
      setIsMenuOpen(false);
      broadcastAuthChange();
    };

    return (
      <div className="relative" ref={menuRef}>
        <AccountCard onClick={() => setIsMenuOpen((open) => !open)} />
        {isMenuOpen ? (
          <div className="absolute right-0 z-30 mt-2 w-52 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2 shadow-lg">
            {isActorFounder && isImpersonating ? (
              <button
                type="button"
                onClick={onStopImpersonation}
                disabled={isStoppingImpersonation}
                className="w-full rounded-lg px-3 py-2 text-left text-sm text-[var(--foreground)] transition hover:bg-[var(--border)] disabled:cursor-not-allowed disabled:opacity-70"
              >
                {isStoppingImpersonation ? t("Stopping...") : t("Stop impersonating")}
              </button>
            ) : null}
            <button
              type="button"
              onClick={openNameEditor}
              className="w-full rounded-lg px-3 py-2 text-left text-sm text-[var(--foreground)] transition hover:bg-[var(--border)]"
            >
              {t("Edit name")}
            </button>
            {isUserExecutive ? (
              <button
                type="button"
                onClick={openLegalNameEditor}
                className="w-full rounded-lg px-3 py-2 text-left text-sm text-[var(--foreground)] transition hover:bg-[var(--border)]"
              >
                {t("Edit legal name")}
              </button>
            ) : null}
            {canToggleReminderEmails ? (
              <button
                type="button"
                onClick={toggleReminderEmails}
                disabled={isSavingReminderEmails}
                title={t("The 24-hour, 1-hour and 15-minute reminder emails for classes you teach. Your students always receive theirs.")}
                className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm text-[var(--foreground)] transition hover:bg-[var(--border)] disabled:cursor-not-allowed disabled:opacity-70"
              >
                <span className="whitespace-nowrap">{t("Reminder emails")}</span>
                <span
                  className={`shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold ${reminderEmailsOn
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-500"
                    : "border-[var(--border)] text-[var(--muted)]"
                    }`}
                >
                  {isSavingReminderEmails ? "..." : reminderEmailsOn ? t("On") : t("Off")}
                </span>
              </button>
            ) : null}
            {reminderEmailsError ? (
              <p className="px-3 pb-1 text-xs leading-snug text-red-500">
                {reminderEmailsError}
              </p>
            ) : null}
            {isDiscordLinked ? (
              <button
                type="button"
                onClick={requestDisconnectDiscord}
                disabled={isDisconnectingDiscord}
                className="w-full rounded-lg px-3 py-2 text-left text-sm text-[var(--foreground)] transition hover:bg-[var(--border)] disabled:cursor-not-allowed disabled:opacity-70"
              >
                {isDisconnectingDiscord ? t("Disconnecting...") : t("Disconnect Discord")}
              </button>
            ) : isDiscordRetired ? null : (
              <button
                type="button"
                onClick={onConnectDiscord}
                disabled={isCheckingEnrollment}
                className={`w-full rounded-lg px-3 py-2 text-left text-sm transition ${isJoinGuidanceActive
                  ? "text-red-600 animate-pulse"
                  : "text-[var(--foreground)] hover:bg-[var(--border)]"
                  } ${isCheckingEnrollment ? "opacity-50 cursor-not-allowed" : ""}`}
              >
                {isCheckingEnrollment ? t("Checking...") : t("Connect Discord")}
              </button>
            )}
            {isDiscordRetired ? null : (
            <div
              className="relative"
              onMouseEnter={() => {
                if (!isDiscordLinked) {
                  setIsJoinGuidanceActive(true);
                }
              }}
              onMouseLeave={() => {
                if (!isDiscordLinked) {
                  setIsJoinGuidanceActive(false);
                }
              }}
              onFocusCapture={() => {
                if (!isDiscordLinked) {
                  setIsJoinGuidanceActive(true);
                }
              }}
              onBlurCapture={() => setIsJoinGuidanceActive(false)}
            >
              <button
                type="button"
                onClick={onJoinDiscordServer}
                disabled={!isDiscordLinked}
                className={`w-full rounded-lg px-3 py-2 text-left text-sm transition ${isDiscordLinked
                  ? "text-[var(--foreground)] hover:bg-[var(--border)]"
                  : "cursor-not-allowed text-[var(--muted)] opacity-50"
                  }`}
              >
                {t("Join Discord Server")}
              </button>
            </div>
            )}
            <button
              type="button"
              onClick={onSignOut}
              disabled={isSigningOut}
              className="w-full rounded-lg px-3 py-2 text-left text-sm text-[var(--foreground)] transition hover:bg-[var(--border)] disabled:cursor-not-allowed disabled:opacity-70"
            >
              {isSigningOut ? t("Signing out...") : t("Sign out")}
            </button>
          </div>
        ) : null}
        {discordStatus.type !== "idle" ? (
          <p
            className={`mt-2 text-right text-xs ${discordStatus.type === "error" ? "text-red-500" : "text-emerald-500"
              }`}
          >
            {discordStatus.message}
          </p>
        ) : null}
        {isDisconnectConfirmOpen ? (
          <div
            className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 px-4"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) {
                backdropClickedRef.current = true;
              } else {
                backdropClickedRef.current = false;
              }
            }}
            onClick={(e) => {
              if (e.target === e.currentTarget && backdropClickedRef.current) {
                setIsDisconnectConfirmOpen(false);
              }
              backdropClickedRef.current = false;
            }}
          >
            <div className="w-full max-w-sm space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
              <div className="space-y-1">
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--muted)]">
                  {t("Confirm")}
                </p>
                <h3 className="text-lg font-semibold text-[var(--foreground)]">
                  {t("Disconnect Discord?")}
                </h3>
                <p className="text-sm text-[var(--muted)]">
                  {t("If you disconnect, you will be kicked from the YanLearn Discord server.")}
                </p>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsDisconnectConfirmOpen(false)}
                  disabled={isDisconnectingDiscord}
                  className="rounded-full border border-[var(--border)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:border-[var(--foreground)] disabled:cursor-not-allowed disabled:opacity-70"
                >
                  {t("Cancel")}
                </button>
                <button
                  type="button"
                  onClick={onDisconnectDiscord}
                  disabled={isDisconnectingDiscord}
                  className={`rounded-full border px-4 py-2 text-xs font-semibold transition ${isDisconnectingDiscord
                    ? "cursor-not-allowed border-[var(--border)] text-[var(--muted)] opacity-70"
                    : "border-red-500 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                    }`}
                >
                  {isDisconnectingDiscord ? t("Disconnecting...") : t("Disconnect")}
                </button>
              </div>
            </div>
          </div>
        ) : null}
        {isInAppNoticeOpen && inAppBrowser ? (
          <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 px-4">
            <div
              role="alertdialog"
              aria-labelledby="in-app-notice-title"
              className="w-full max-w-sm space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-left shadow-xl"
            >
              <div className="space-y-2">
                <h3 id="in-app-notice-title" className="text-lg font-semibold text-[var(--foreground)]">
                  请在浏览器中打开 · Open in your browser
                </h3>
                <p lang="zh-Hans" className="text-sm text-[var(--foreground)]">
                  <strong>{inAppBrowserAdvice(inAppBrowser).problemZh}</strong>{" "}
                  {inAppBrowserAdvice(inAppBrowser).stepsZh}
                </p>
                <p className="text-sm text-[var(--muted)]">
                  <strong>{inAppBrowserAdvice(inAppBrowser).problem}</strong>{" "}
                  {inAppBrowserAdvice(inAppBrowser).steps}
                </p>
                {linkCopy === "failed" ? (
                  <p className="text-sm font-semibold text-[var(--foreground)]">
                    无法自动复制，请手动输入网址：learn.ethanyanxu.com · Could not copy. Type this address into your browser: learn.ethanyanxu.com
                  </p>
                ) : null}
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsInAppNoticeOpen(false)}
                  className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-semibold text-[var(--foreground)] transition hover:border-[var(--foreground)]"
                >
                  关闭 Close
                </button>
                <button
                  type="button"
                  onClick={async () => setLinkCopy((await copyPageLink()) ? "copied" : "failed")}
                  className="rounded-full border border-[var(--foreground)] bg-[var(--foreground)] px-4 py-2 text-sm font-semibold text-[var(--background)] transition hover:opacity-90"
                >
                  {linkCopy === "copied" ? "已复制 Copied" : "复制链接 Copy link"}
                </button>
              </div>
            </div>
          </div>
        ) : null}
        {isConnectConfirmOpen ? (
          <div
            className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 px-4"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) {
                backdropClickedRef.current = true;
              } else {
                backdropClickedRef.current = false;
              }
            }}
            onClick={(e) => {
              if (e.target === e.currentTarget && backdropClickedRef.current) {
                setIsConnectConfirmOpen(false);
              }
              backdropClickedRef.current = false;
            }}
          >
            <div className="w-full max-w-sm space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
              <div className="space-y-1">
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--muted)]">
                  {t("Confirm")}
                </p>
                <h3 className="text-lg font-semibold text-[var(--foreground)]">
                  {t("Connect to Discord?")}
                </h3>
                <p className="text-sm text-[var(--muted)]">
                  {t("You are not currently enrolled in any courses. Do you still want to connect to Discord?")}
                </p>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsConnectConfirmOpen(false)}
                  className="rounded-full border border-[var(--border)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:border-[var(--foreground)]"
                >
                  {t("Cancel")}
                </button>
                <button
                  type="button"
                  onClick={proceedWithDiscordConnection}
                  className="rounded-full border border-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:bg-[var(--border)]"
                >
                  {t("Connect Anyway")}
                </button>
              </div>
            </div>
          </div>
        ) : null}
        {isEditNameOpen ? (
          <div
            className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 px-4"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) {
                backdropClickedRef.current = true;
              } else {
                backdropClickedRef.current = false;
              }
            }}
            onClick={(e) => {
              if (e.target === e.currentTarget && backdropClickedRef.current) {
                closeNameEditor();
              }
              backdropClickedRef.current = false;
            }}
          >
            <div className="w-full max-w-sm space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
              <div className="space-y-1">
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--muted)]">
                  {t("Account")}
                </p>
                <h3 className="text-lg font-semibold text-[var(--foreground)]">
                  {t("Update your name")}
                </h3>
              </div>
              <input
                type="text"
                value={fullNameDraft}
                onChange={(event) => setFullNameDraft(event.target.value)}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-sm text-[var(--foreground)] outline-none transition focus:border-[var(--foreground)]"
              />
              {nameStatus.type !== "idle" ? (
                <p
                  className={
                    nameStatus.type === "error"
                      ? "text-xs text-red-500"
                      : "text-xs text-emerald-500"
                  }
                >
                  {nameStatus.message}
                </p>
              ) : null}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={closeNameEditor}
                  className="rounded-full border border-[var(--border)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:border-[var(--foreground)]"
                >
                  {t("Cancel")}
                </button>
                <button
                  type="button"
                  onClick={saveName}
                  disabled={isSavingName}
                  className={`rounded-full border border-[var(--foreground)] px-4 py-2 text-xs font-semibold transition ${isSavingName
                    ? "opacity-70 text-[var(--muted)] border-[var(--border)] cursor-not-allowed"
                    : "text-[var(--foreground)] hover:bg-[var(--border)]"
                    }`}
                >
                  {isSavingName ? t("Saving...") : t("Save")}
                </button>
              </div>
            </div>
          </div>
        ) : null}
        {isEditLegalNameOpen ? (
          <div
            className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 px-4"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) {
                backdropClickedRef.current = true;
              } else {
                backdropClickedRef.current = false;
              }
            }}
            onClick={(e) => {
              if (e.target === e.currentTarget && backdropClickedRef.current) {
                closeLegalNameEditor();
              }
              backdropClickedRef.current = false;
            }}
          >
            <div className="w-full max-w-sm space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
              <div className="space-y-1">
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--muted)]">
                  {t("Account")}
                </p>
                <h3 className="text-lg font-semibold text-[var(--foreground)]">
                  {t("Update your legal name")}
                </h3>
              </div>
              <input
                type="text"
                value={legalNameDraft}
                onChange={(event) => setLegalNameDraft(event.target.value)}
                placeholder={t("Optional")}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-sm text-[var(--foreground)] outline-none transition focus:border-[var(--foreground)]"
              />
              {legalNameStatus.type !== "idle" ? (
                <p
                  className={
                    legalNameStatus.type === "error"
                      ? "text-xs text-red-500"
                      : "text-xs text-emerald-500"
                  }
                >
                  {legalNameStatus.message}
                </p>
              ) : null}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={closeLegalNameEditor}
                  className="rounded-full border border-[var(--border)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:border-[var(--foreground)]"
                >
                  {t("Cancel")}
                </button>
                <button
                  type="button"
                  onClick={saveLegalName}
                  disabled={isSavingLegalName}
                  className={`rounded-full border border-[var(--foreground)] px-4 py-2 text-xs font-semibold transition ${isSavingLegalName
                    ? "opacity-70 text-[var(--muted)] border-[var(--border)] cursor-not-allowed"
                    : "text-[var(--foreground)] hover:bg-[var(--border)]"
                    }`}
                >
                  {isSavingLegalName ? t("Saving...") : t("Save")}
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <Link
      href="/login"
      className="rounded border border-[var(--border)] px-3 py-2 text-sm transition hover:border-[var(--foreground)]"
    >
      {t("Sign in")}
    </Link>
  );
}

export function AuthStatusLink() {
  const { t } = useI18n();
  const [isSignedIn, setIsSignedIn] = useState<boolean | null>(null);

  useEffect(() => {
    const load = async () => {
      const user = await getCurrentUser();
      setIsSignedIn(Boolean(user));
    };

    load();

    return onAuthChange(load);
  }, []);

  if (isSignedIn === null || isSignedIn) {
    return null;
  }

  return (
    <Link href="/login" className="transition hover:text-[#1b140f]">
      {t("Login")}
    </Link>
  );
}
