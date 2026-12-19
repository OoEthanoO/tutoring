import { describe, expect, it } from "vitest";
import { chatSchedules, groupChatChannels } from "./courseChatOrdering";
import type { ChatChannel } from "./courseChat";

const now = Date.parse("2026-12-19T16:00:00Z");
const at = (hours: number) => new Date(now + hours * 3600_000).toISOString();

const item = (title: string, patch: Partial<ChatChannel> = {}): ChatChannel =>
  ({ courseId: title, title, role: "tutor", unread: 0, lastMessage: null, ...patch });
const upcoming = (hours: number) => ({ liveStart: null, nextStart: at(hours), lastEnd: null });
const finished = { liveStart: null, nextStart: null, lastEnd: at(-1) };

describe("course chat sidebar ordering", () => {
  it("puts live first, then the next 24 hours by class time, including Python with no messages", () => {
    const python = item("Python - Intermediate (Level 2)", { schedule: upcoming(9) });
    const live = item("Live Algebra", { schedule: { ...upcoming(60), liveStart: at(-0.5) } });
    const later = item("Tomorrow", { schedule: upcoming(24) });
    const bot = item("Recent recording", { unread: 9, schedule: finished });
    const active = item("Next week", { schedule: upcoming(25) });
    const r = groupChatChannels([bot, active, later, python, live], "", now);
    expect(r.upcoming).toEqual([live, python, later]);
    expect(r.active).toEqual([active]);
    expect(r.past).toEqual([bot]);
  });

  it("prioritizes other people's unread chat over schedule and ignores routine bot activity for ranking", () => {
    const person = item("Someone asked a question", { hasUnreadHumanMessage: true, schedule: upcoming(72) });
    const sooner = item("A sooner course", { schedule: upcoming(30) });
    const bot = item("Recording", { unread: 9, schedule: upcoming(48) });
    expect(groupChatChannels([bot, sooner, person], "", now).active).toEqual([person, sooner, bot]);
  });

  it("keeps an unread schedule change visible even if the last class was cancelled", () => {
    const alert = item("Cancelled", { schedule: finished, hasUnreadScheduleUpdate: true });
    const old = item("Finished", { courseCompleted: true });
    expect(groupChatChannels([alert, old], "", now)).toMatchObject({ active: [alert], past: [old] });
  });

  it("finds past and current courses by words, regardless of hyphens, accents and case", () => {
    const a = item("Python - Intermediate (Level 2)", { schedule: upcoming(9) });
    const b = item("Pythón – Intermediate", { schedule: finished });
    const other = item("Python Beginner");
    expect(groupChatChannels([a, b, other], "INTERMEDIATE python", now)).toEqual({
      upcoming: [a], active: [], past: [b],
    });
  });

  it("uses real class duration and the earliest future date, ignoring invalid dates", () => {
    const rows = [
      { course_id: "x", starts_at: at(25), duration_hours: 1 },
      { course_id: "x", starts_at: at(-2), duration_hours: 2 },
      { course_id: "x", starts_at: at(-0.5), duration_hours: 1 },
      { course_id: "x", starts_at: at(1), duration_hours: 1 },
      { course_id: "z", starts_at: "unparseable", duration_hours: 1 },
    ];
    const result = chatSchedules(rows, now);
    expect(result.get("x")).toEqual({ liveStart: at(-0.5), nextStart: at(1), lastEnd: at(0) });
    expect(result.has("z")).toBe(false);
  });
});
