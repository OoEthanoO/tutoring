"use client";

import { useState, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import { readStorage, writeStorage } from "@/lib/browserStorage";
import { useI18n } from "@/lib/i18n/I18nProvider";

const DISMISSED_KEY = "yanlearn_migration_banner_dismissed";

function subscribeToStorage(callback: () => void) {
    window.addEventListener("storage", callback);
    return () => window.removeEventListener("storage", callback);
}

export default function MigrationBanner() {
    const searchParams = useSearchParams();
    const { t } = useI18n();
    const [dismissedNow, setDismissedNow] = useState(false);
    // Reads as dismissed during SSR/hydration, so the banner only appears
    // after mount — avoids a layout jump on initial paint.
    const dismissedStored = useSyncExternalStore(
        subscribeToStorage,
        () => readStorage(DISMISSED_KEY) === "true",
        () => true
    );

    const redirected = searchParams.get("redirected") === "true";

    const handleDismiss = () => {
        writeStorage(DISMISSED_KEY, "true");
        setDismissedNow(true);
    };

    if (!redirected || dismissedStored || dismissedNow) {
        return null;
    }

    return (
        <div className="bg-blue-600 px-4 py-3 text-white sm:flex sm:items-center sm:justify-center sm:px-6 lg:px-8">
            <div className="flex w-full max-w-7xl items-center justify-between gap-4">
                <p className="text-sm font-medium">
                    <strong>{t("Notice:")}</strong> {t("We've moved! Ethan's Coding Class is now")} <strong>YanLearn</strong>{t(".")}{" "}
                    {t("Please update your bookmarks to")} <a href="https://learn.ethanyanxu.com" className="underline font-semibold hover:text-blue-100 transition-colors">learn.ethanyanxu.com</a>{t(".")}
                </p>
                <button
                    type="button"
                    className="-m-1.5 flex flex-none items-center justify-center p-1.5 rounded-full hover:bg-blue-500 hover:text-white transition-colors focus:outline-none focus:ring-2 focus:ring-white"
                    onClick={handleDismiss}
                    aria-label={t("Dismiss")}
                >
                    <svg
                        className="h-5 w-5 text-white"
                        viewBox="0 0 20 20"
                        fill="currentColor"
                        aria-hidden="true"
                    >
                        <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
                    </svg>
                </button>
            </div>
        </div>
    );
}
