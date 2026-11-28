import { describe, expect, it } from "vitest";
import {
  discordIsRetired,
  meetingMethodForNewCourse,
  readMeetingMethod,
  usesWebMeetings,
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
  const retired = { webMeetingsConfigured: true, webCourseCount: 1, upcomingDiscordClassCount: 0 };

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
