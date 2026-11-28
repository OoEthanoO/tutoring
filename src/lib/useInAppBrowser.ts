"use client";

import { useSyncExternalStore } from "react";
import { detectInAppBrowser, type InAppBrowser } from "@/lib/inAppBrowser";

// The user agent never changes while a page is open, so there is nothing to
// subscribe to. Reading it through useSyncExternalStore keeps the server render
// and the first client render the same (null), then fills it in.
const subscribe = () => () => {};

let cachedAgent: string | null = null;
let cachedResult: InAppBrowser | null = null;

const read = (): InAppBrowser | null => {
  const agent = typeof navigator === "undefined" ? "" : navigator.userAgent;
  // The same object for the same agent, so React sees no change between reads.
  if (agent !== cachedAgent) {
    cachedAgent = agent;
    cachedResult = detectInAppBrowser(agent);
  }
  return cachedResult;
};

/** The app whose built-in browser this page is open in, or null in a normal browser. */
export const useInAppBrowser = (): InAppBrowser | null =>
  useSyncExternalStore(subscribe, read, () => null);

/** Copies this page's address so it can be pasted into a real browser. False if the browser refuses. */
export const copyPageLink = async (): Promise<boolean> => {
  const link = window.location.origin + window.location.pathname;
  try {
    await navigator.clipboard.writeText(link);
    return true;
  } catch {
    // Older built-in browsers have no clipboard API: fall back to a selection copy.
    try {
      const field = document.createElement("textarea");
      field.value = link;
      field.setAttribute("readonly", "");
      field.style.position = "fixed";
      field.style.opacity = "0";
      document.body.appendChild(field);
      field.select();
      const copied = document.execCommand("copy");
      field.remove();
      return copied;
    } catch {
      return false;
    }
  }
};
