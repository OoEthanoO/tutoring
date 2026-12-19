import { classEndMs } from "@/lib/classTiming";
import type { ChatChannel } from "@/lib/courseChat";

const dayMs = 24 * 60 * 60 * 1000;

export type ChatSchedule = {
  liveStart: string | null;
  nextStart: string | null;
  lastEnd: string | null;
};

export type ChatClassRow = { course_id: string; starts_at: string; duration_hours: unknown };

/** Only dates are exposed, not class titles, meeting links, or rosters. */
export function chatSchedules(rows: ChatClassRow[], now: number): Map<string, ChatSchedule> {
  const schedules = new Map<string, ChatSchedule>();
  for (const row of rows) {
    const start = Date.parse(row.starts_at);
    if (!Number.isFinite(start)) continue;
    const end = classEndMs(start, row.duration_hours);
    if (!Number.isFinite(end)) continue;
    const info = schedules.get(row.course_id) ?? { liveStart: null, nextStart: null, lastEnd: null };
    if (start <= now && end > now) {
      if (!info.liveStart || start < Date.parse(info.liveStart)) info.liveStart = row.starts_at;
    } else if (start > now) {
      if (!info.nextStart || start < Date.parse(info.nextStart)) info.nextStart = row.starts_at;
    } else if (!info.lastEnd || end > Date.parse(info.lastEnd)) {
      info.lastEnd = new Date(end).toISOString();
    }
    schedules.set(row.course_id, info);
  }
  return schedules;
}

const searchKey = (value: string): string =>
  value.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const ascendingStart = (value: string | null | undefined): number => value ? Date.parse(value) : Infinity;
const descendingEnd = (value: string | null | undefined): number => value ? Date.parse(value) : 0;

export function groupChatChannels(channels: ChatChannel[], search: string, now: number, locale = "en") {
  const groups = { upcoming: [] as ChatChannel[], active: [] as ChatChannel[], past: [] as ChatChannel[] };
  const terms = searchKey(search).split(" ").filter(Boolean);
  const asTitle = (a: ChatChannel, b: ChatChannel) =>
    a.title.localeCompare(b.title, locale) || a.courseId.localeCompare(b.courseId);
  for (const channel of channels) {
    if (terms.length && !terms.every((term) => searchKey(channel.title).includes(term))) continue;
    const schedule = channel.schedule;
    if (schedule?.liveStart || ascendingStart(schedule?.nextStart) - now <= dayMs) {
      groups.upcoming.push(channel);
    } else if (!channel.hasUnreadScheduleUpdate && !schedule?.nextStart && (channel.courseCompleted || schedule?.lastEnd)) {
      groups.past.push(channel);
    } else {
      groups.active.push(channel);
    }
  }
  groups.upcoming.sort((a, b) =>
    Number(Boolean(b.schedule?.liveStart)) - Number(Boolean(a.schedule?.liveStart)) ||
    ascendingStart(a.schedule?.liveStart ?? a.schedule?.nextStart) -
      ascendingStart(b.schedule?.liveStart ?? b.schedule?.nextStart) ||
    asTitle(a, b)
  );
  groups.active.sort((a, b) =>
    Number(Boolean(b.hasUnreadHumanMessage)) - Number(Boolean(a.hasUnreadHumanMessage)) ||
    ascendingStart(a.schedule?.nextStart) - ascendingStart(b.schedule?.nextStart) || asTitle(a, b)
  );
  groups.past.sort((a, b) => descendingEnd(b.schedule?.lastEnd) - descendingEnd(a.schedule?.lastEnd) || asTitle(a, b));
  return groups;
}
