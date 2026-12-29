"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { chatRefreshEvent, chatUnreadEvent, type ChatMessage, type ChatMessagesResponse } from "@/lib/courseChat";
import { useLiveRefresh } from "@/lib/useLiveRefresh";

/**
 * How many course chat messages from other people are waiting while the meeting's
 * chat panel is closed. The server's own read marker decides what is new, so
 * reading the chat here, or on another device, clears it. Automatic notices do
 * not count. An empty `courseId` (not in the class yet) asks for nothing.
 */
export function useChatUnread(courseId: string, chatOpen: boolean): number {
  const [unread, setUnread] = useState(0);
  const seen = useRef({ courseId: "", cursor: "", lastReadAt: 0, messages: new Map<string, ChatMessage>() });

  const refresh = useCallback(async () => {
    if (!courseId) return;
    if (seen.current.courseId !== courseId) {
      seen.current = { courseId, cursor: "", lastReadAt: 0, messages: new Map() };
    }
    const known = seen.current;
    const after = known.cursor ? `?after=${encodeURIComponent(known.cursor)}` : "";
    const response = await fetch(`/api/chat/${courseId}/messages${after}`, { cache: "no-store" });
    if (!response.ok) return;
    const data = (await response.json()) as ChatMessagesResponse;
    if (known !== seen.current || !Array.isArray(data.messages)) return;
    // A poll and a nudge can overlap: an older answer never moves these back.
    if (data.cursor > known.cursor) known.cursor = data.cursor;
    known.lastReadAt = Math.max(known.lastReadAt, Date.parse(data.lastReadAt ?? "") || 0);
    for (const message of data.messages) known.messages.set(message.id, message);
    let count = 0;
    for (const message of known.messages.values()) {
      if (message.deleted || message.kind !== "message" || message.author.id === data.viewer.id) continue;
      if (Date.parse(message.createdAt) > known.lastReadAt) count += 1;
    }
    setUnread(count);
  }, [courseId]);

  useEffect(() => {
    const now = () => void refresh().catch(() => undefined);
    now();
    // A message was sent, or this person has just read the chat.
    window.addEventListener(chatRefreshEvent, now);
    window.addEventListener(chatUnreadEvent, now);
    return () => {
      window.removeEventListener(chatRefreshEvent, now);
      window.removeEventListener(chatUnreadEvent, now);
    };
  }, [refresh]);
  useLiveRefresh(refresh, { enabled: Boolean(courseId) && !chatOpen });

  return courseId && !chatOpen ? unread : 0;
}
