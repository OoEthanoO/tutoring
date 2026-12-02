import { describe, expect, it } from "vitest";
import { addLateNotice, lateNoticeAnnouncement, lateNoticeDecayCutoff, removeLateNotice } from "./lateNotices";

const now = new Date("2026-12-02T15:00:00Z");

describe("late notices", () => {
  it("counts up to four without a strike", () => {
    let state = { lateNoticeCount: 0, strikeCount: 0 };
    for (let i = 1; i <= 4; i += 1) {
      const change = addLateNotice(state, now);
      expect(change).toEqual({ lateNoticeCount: i, lastLateNoticeAt: now.toISOString(), strikeCount: 0, struck: false });
      state = change;
    }
  });

  it("turns the fifth into a strike and starts the count again", () => {
    expect(addLateNotice({ lateNoticeCount: 4, strikeCount: 0 }, now)).toEqual({
      lateNoticeCount: 0,
      lastLateNoticeAt: null,
      strikeCount: 1,
      struck: true,
    });
    expect(addLateNotice({ lateNoticeCount: 4, strikeCount: 1 }, now).strikeCount).toBe(2);
  });

  it("takes one back without going below 0", () => {
    expect(removeLateNotice({ lateNoticeCount: 3, strikeCount: 0 })).toEqual({ lateNoticeCount: 2 });
    expect(removeLateNotice({ lateNoticeCount: 0, strikeCount: 1 })).toEqual({ lateNoticeCount: 0 });
  });

  it("resets after 3 months, like a first strike", () => {
    // Same calendar day three months earlier, like the strike decay (local time, so DST may move the hour).
    const cutoff = lateNoticeDecayCutoff(now);
    expect([cutoff.getFullYear(), cutoff.getMonth(), cutoff.getDate()]).toEqual([now.getFullYear(), now.getMonth() - 3, now.getDate()]);
  });

  it("tells the tutor the count, or the strike", () => {
    const counted = lateNoticeAnnouncement("<@1>", addLateNotice({ lateNoticeCount: 1, strikeCount: 0 }, now));
    expect(counted).toContain("**2 of 5**");
    const struck = lateNoticeAnnouncement("<@1>", addLateNotice({ lateNoticeCount: 4, strikeCount: 0 }, now));
    expect(struck).toContain("You now have **1 strike**");
    expect(struck).toContain("Two strikes means permanent removal");
  });
});
