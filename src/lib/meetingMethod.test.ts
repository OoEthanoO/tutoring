import { describe, expect, it } from "vitest";
import {
  discordIsRetired,
  meetingMethodForNewCourse,
  readMeetingMethod,
  usesWebMeetings,
  webMeetingsInviteLine,
} from "@/lib/meetingMethod";

describe("readMeetingMethod", () => {
  it("reads web only from exactly \"web\"", () => {
    expect(readMeetingMethod("web")).toBe("web");
  });

  it("treats everything else as the legacy Discord method", () => {
    for (const value of ["discord", "", "Web", " web", "WEB", null, undefined, 1, true, {}]) {
      expect(readMeetingMethod(value)).toBe("discord");
    }
  });
});

describe("usesWebMeetings", () => {
  it("is true only for a course whose method is web", () => {
    expect(usesWebMeetings({ meeting_method: "web" })).toBe(true);
    expect(usesWebMeetings({ meeting_method: "discord" })).toBe(false);
  });

  it("is false when the column was not loaded or the course is missing", () => {
    expect(usesWebMeetings({})).toBe(false);
    expect(usesWebMeetings({ meeting_method: null })).toBe(false);
    expect(usesWebMeetings(null)).toBe(false);
    expect(usesWebMeetings(undefined)).toBe(false);
  });
});

describe("meetingMethodForNewCourse", () => {
  it("puts a new course on the website once the media server is configured", () => {
    expect(meetingMethodForNewCourse(true)).toBe("web");
  });

  it("keeps a new course on Discord until then", () => {
    expect(meetingMethodForNewCourse(false)).toBe("discord");
  });
});

describe("discordIsRetired", () => {
  const retired = { retirementAllowed: true, webMeetingsConfigured: true, webCourseCount: 1, upcomingDiscordClassCount: 0 };

  it("retires Discord when nothing upcoming uses it and a course meets on the website", () => {
    expect(discordIsRetired(retired)).toBe(true);
    expect(discordIsRetired({ ...retired, webCourseCount: 12 })).toBe(true);
  });

  it("never retires while a Discord class is still to come", () => {
    expect(discordIsRetired({ ...retired, upcomingDiscordClassCount: 1 })).toBe(false);
    expect(discordIsRetired({ ...retired, upcomingDiscordClassCount: 40 })).toBe(false);
  });

  it("never retires without website meetings configured", () => {
    expect(discordIsRetired({ ...retired, webMeetingsConfigured: false })).toBe(false);
  });

  it("never retires before any course meets on the website", () => {
    expect(discordIsRetired({ ...retired, webCourseCount: 0 })).toBe(false);
  });

  it("never retires on a count that could not be read", () => {
    expect(discordIsRetired({ ...retired, upcomingDiscordClassCount: null })).toBe(false);
    expect(discordIsRetired({ ...retired, webCourseCount: null })).toBe(false);
  });
});

describe("discordIsRetired needs management's switch", () => {
  it("never retires with the switch off, whatever else is true", () => {
    expect(
      discordIsRetired({ retirementAllowed: false, webMeetingsConfigured: true, webCourseCount: 12, upcomingDiscordClassCount: 0 })
    ).toBe(false);
  });
});

describe("the Discord channel's grace period after a move", () => {
  const moved = "2026-11-29T15:00:00.000Z";
  const movedMs = new Date(moved).getTime();
  it("keeps a moved course's channel for a week", async () => {
    const { inDiscordChannelGrace, discordChannelGraceMs, discordChannelRemovalMs } = await import("@/lib/meetingMethod");
    const course = { meeting_method: "web", meeting_method_changed_at: moved };
    expect(inDiscordChannelGrace(course, movedMs + 1000)).toBe(true);
    expect(inDiscordChannelGrace(course, movedMs + discordChannelGraceMs - 1)).toBe(true);
    expect(inDiscordChannelGrace(course, movedMs + discordChannelGraceMs)).toBe(false);
    expect(discordChannelRemovalMs(course)).toBe(movedMs + discordChannelGraceMs);
  });
  it("gives none to a course created on the website, or one still on Discord", async () => {
    const { inDiscordChannelGrace } = await import("@/lib/meetingMethod");
    expect(inDiscordChannelGrace({ meeting_method: "web", meeting_method_changed_at: null }, movedMs)).toBe(false);
    expect(inDiscordChannelGrace({ meeting_method: "web" }, movedMs)).toBe(false);
    expect(inDiscordChannelGrace({ meeting_method: "discord", meeting_method_changed_at: moved }, movedMs + 1)).toBe(false);
    expect(inDiscordChannelGrace({ meeting_method: "web", meeting_method_changed_at: "nonsense" }, movedMs)).toBe(false);
  });
});

describe("webMeetingsInviteLine", () => {
  const base = { isWebClass: false, founderTaught: false };
  it("invites tutors of Discord courses on the 24-hour and 1-hour reminders", () => {
    expect(webMeetingsInviteLine({ ...base, reminderType: "twenty_four_hours" })).toContain("Let Ethan know");
    expect(webMeetingsInviteLine({ ...base, reminderType: "one_hour" })).toContain("website class rooms");
  });
  it("stays quiet on the other reminders", () => {
    for (const reminderType of ["six_hours", "fifteen_minutes", "five_minutes", "ten_minutes"]) {
      expect(webMeetingsInviteLine({ ...base, reminderType })).toBe("");
    }
  });
  it("never invites a website course or a founder-taught class", () => {
    expect(webMeetingsInviteLine({ ...base, isWebClass: true, reminderType: "one_hour" })).toBe("");
    expect(webMeetingsInviteLine({ ...base, founderTaught: true, reminderType: "one_hour" })).toBe("");
  });
});
