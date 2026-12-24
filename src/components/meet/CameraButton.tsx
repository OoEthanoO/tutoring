"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n/I18nProvider";

/**
 * Turning a camera on always takes a second, separate press, so that touching the
 * button by accident never shows anyone. Turning it off is immediate.
 */
export default function CameraButton({ on, disabled = false, className, explanation, onToggle }: {
  on: boolean;
  disabled?: boolean;
  className: string;
  explanation: string;
  onToggle: () => void;
}) {
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);
  const titleId = useId();
  const textId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const open = asking && !on && !disabled;
  // A lost connection, or a camera that came on meanwhile, drops the question for good.
  if (asking && !open) setAsking(false);

  // Cancel has the focus, so a repeated Enter or Space does not confirm.
  useEffect(() => {
    if (!open) return;
    cancel.current?.focus();
    // On the document, so Escape works even if a click beside the question took the focus.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setAsking(false);
      button.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const close = () => {
    setAsking(false);
    button.current?.focus();
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className={className}
        disabled={disabled}
        aria-haspopup={on ? undefined : "dialog"}
        onClick={() => (on ? onToggle() : setAsking(true))}
      >
        {on ? t("Stop camera") : t("Camera")}
      </button>
      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          // The second click of a double press lands here; keep the focus on Cancel.
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) event.preventDefault();
          }}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={textId}
            className="w-full max-w-sm rounded-lg border border-neutral-700 bg-neutral-900 p-4 text-left text-neutral-100 shadow-xl"
            onKeyDown={(event) => {
              if (event.key === "Tab") {
                event.preventDefault();
                (document.activeElement === cancel.current ? confirm : cancel).current?.focus();
              }
            }}
          >
            <h2 id={titleId} className="text-base font-semibold">{t("Turn on your camera?")}</h2>
            <p id={textId} className="mt-1 text-sm text-neutral-300">{explanation}</p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                ref={cancel}
                type="button"
                className="rounded-md bg-neutral-800 px-3 py-2 text-sm font-medium text-neutral-100 hover:bg-neutral-700"
                onClick={close}
              >
                {t("Cancel")}
              </button>
              <button
                ref={confirm}
                type="button"
                className="rounded-md bg-emerald-700 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-600"
                onClick={() => {
                  close();
                  onToggle();
                }}
              >
                {t("Turn on camera")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
