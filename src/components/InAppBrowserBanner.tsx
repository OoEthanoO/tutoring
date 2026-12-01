"use client";

import { useState } from "react";
import { inAppBrowserAdvice } from "@/lib/inAppBrowser";
import { copyPageLink, useInAppBrowser } from "@/lib/useInAppBrowser";
import { useI18n } from "@/lib/i18n/I18nProvider";

/**
 * Shown at the top of every page opened inside a chat app's built-in browser
 * (WeChat above all). Connecting Discord cannot work there, and people who
 * sign in there end up unable to join their classes, so they are told how to
 * move to a real browser before they start.
 */
export default function InAppBrowserBanner() {
  const browser = useInAppBrowser();
  const { t } = useI18n();
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const [dismissed, setDismissed] = useState(false);

  if (!browser || dismissed) {
    return null;
  }

  const advice = inAppBrowserAdvice(browser);

  return (
    <div role="alert" className="bg-amber-400 px-4 py-3 text-black sm:px-6 lg:px-8">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1 text-sm">
          <p lang="zh-Hans">
            <strong>{advice.problemZh}</strong> {advice.stepsZh}
          </p>
          <p>
            <strong>{advice.problem}</strong> {advice.steps}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={async () => setCopied((await copyPageLink()) ? "copied" : "failed")}
            className="rounded-full bg-black px-4 py-2 text-sm font-semibold text-white transition hover:opacity-90"
          >
            {copied === "copied" ? "已复制 Copied" : "复制链接 Copy link"}
          </button>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            aria-label={t("Dismiss")}
            className="rounded-full border border-black/40 px-3 py-2 text-sm font-semibold text-black transition hover:bg-black/10"
          >
            关闭 Close
          </button>
        </div>
      </div>
      {copied === "failed" ? (
        <p className="mx-auto mt-2 w-full max-w-6xl text-sm font-semibold">
          无法自动复制，请手动输入网址：learn.ethanyanxu.com · Could not copy. Type this address into your browser:
          learn.ethanyanxu.com
        </p>
      ) : null}
    </div>
  );
}
