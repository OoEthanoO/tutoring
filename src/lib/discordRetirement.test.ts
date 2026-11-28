import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  countUpcomingDiscordClasses,
  discordClosedTo,
  discordRetiredAt,
  readDiscordRetirement,
  type RetirementCourse,
} from "@/lib/discordRetirement";

const nowMs = Date.parse("2026-12-01T17:00:00Z");
const hour = 60 * 60 * 1000;
const at = (offsetMs: number) => new Date(nowMs + offsetMs).toISOString();

const discordCourse: RetirementCourse = {
  id: "discord-course",
  meetingMethod: "discord",
  founderTaught: false,
  firstClassDate: new Date("2026-10-01T22:00:00Z"),
};
const webCourse: RetirementCourse = { ...discordCourse, id: "web-course", meetingMethod: "web" };

describe("countUpcomingDiscordClasses", () => {
  it("counts a Discord course's class that has not ended", () => {
    expect(
      countUpcomingDiscordClasses({
        classes: [
          { courseId: "discord-course", startsAt: at(24 * hour), durationHours: 1 },
          { courseId: "discord-course", startsAt: at(48 * hour), durationHours: 1 },
        ],
        courses: [discordCourse],
        nowMs,
      })
    ).toBe(2);
  });

  it("counts a class that has started but not ended, and not one that has ended", () => {
    const classes = [
      { courseId: "discord-course", startsAt: at(-0.5 * hour), durationHours: 1 },
      { courseId: "discord-course", startsAt: at(-2 * hour), durationHours: 1 },
    ];
    expect(countUpcomingDiscordClasses({ classes, courses: [discordCourse], nowMs })).toBe(1);
  });

  it("does not count the classes of a course that meets on the website", () => {
    expect(
      countUpcomingDiscordClasses({
        classes: [{ courseId: "web-course", startsAt: at(24 * hour), durationHours: 1 }],
        courses: [webCourse],
        nowMs,
      })
    ).toBe(0);
  });

  it("does not count a legacy Zoom course, which never used Discord voice", () => {
    const zoomCourse = { ...discordCourse, firstClassDate: new Date("2026-03-01T22:00:00Z") };
    const classes = [{ courseId: "discord-course", startsAt: at(24 * hour), durationHours: 1 }];
    expect(countUpcomingDiscordClasses({ classes, courses: [zoomCourse], nowMs })).toBe(0);
    // The same old course taught by the trio moved into Discord voice in September 2026.
    expect(
      countUpcomingDiscordClasses({ classes, courses: [{ ...zoomCourse, founderTaught: true }], nowMs })
    ).toBe(1);
  });

  it("counts a class whose course is unknown, so it holds retirement back", () => {
    expect(
      countUpcomingDiscordClasses({
        classes: [{ courseId: "missing", startsAt: at(24 * hour), durationHours: 1 }],
        courses: [],
        nowMs,
      })
    ).toBe(1);
  });

  it("ignores a class with an unreadable start time", () => {
    expect(
      countUpcomingDiscordClasses({
        classes: [{ courseId: "discord-course", startsAt: "not a date", durationHours: 1 }],
        courses: [discordCourse],
        nowMs,
      })
    ).toBe(0);
  });
});

describe("discordClosedTo", () => {
  it("closes Discord to a student once the retirement is recorded", () => {
    expect(discordClosedTo({ retiredAt: "2026-12-01T00:00:00Z", role: "student" })).toBe(true);
    expect(discordClosedTo({ retiredAt: "2026-12-01T00:00:00Z", role: null })).toBe(true);
  });

  it("stays open to students until then", () => {
    expect(discordClosedTo({ retiredAt: null, role: "student" })).toBe(false);
    expect(discordClosedTo({ retiredAt: undefined, role: "student" })).toBe(false);
    expect(discordClosedTo({ retiredAt: "  ", role: "student" })).toBe(false);
  });

  it("never closes for executives and above", () => {
    for (const role of ["executive", "Chief Executive", "CEO Shadow", "COO", "CEO", "founder"] as const) {
      expect(discordClosedTo({ retiredAt: "2026-12-01T00:00:00Z", role })).toBe(false);
    }
  });
});

/**
 * A stand-in for the database client: every query on a table resolves to that
 * table's canned result, whatever filters were chained onto it.
 */
const fakeDb = (results: Record<string, unknown[]>) => {
  const calls: Record<string, number> = {};
  const db = {
    from: (table: string) => {
      const next = () => {
        // Management's switch is on unless a test says otherwise.
        const queue =
          results[table] ??
          (table === "site_settings" ? [{ data: { discord_retirement_allowed: true }, error: null }] : []);
        const index = calls[table] ?? 0;
        calls[table] = index + 1;
        return queue[Math.min(index, queue.length - 1)] ?? { data: [], error: null };
      };
      const builder: Record<string, unknown> = {};
      for (const method of ["select", "eq", "is", "in", "gte", "order", "range", "maybeSingle"]) {
        builder[method] = () => builder;
      }
      let settled: unknown;
      builder.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => {
        settled ??= next();
        return Promise.resolve(settled).then(resolve, reject);
      };
      return builder;
    },
  };
  return db as unknown as SupabaseClient;
};

const configureWebMeetings = () => {
  vi.stubEnv("LIVEKIT_URL", "wss://media.example.test");
  vi.stubEnv("LIVEKIT_API_KEY", "key");
  vi.stubEnv("LIVEKIT_API_SECRET", "secret");
};

const upcomingRow = (meetingMethod: string) => ({
  id: "class-1",
  course_id: "course-1",
  starts_at: at(24 * hour),
  duration_hours: 1,
  course: { id: "course-1", created_by: null, created_by_email: null, meeting_method: meetingMethod },
});
const noMoreRows = { data: [], error: null };

describe("readDiscordRetirement", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("is never retired while management's switch is off", async () => {
    configureWebMeetings();
    const db = fakeDb({
      site_settings: [{ data: { discord_retirement_allowed: false }, error: null }],
      courses: [{ count: 2, error: null }],
      course_classes: [{ data: [upcomingRow("web")], error: null }, noMoreRows],
    });
    expect(await readDiscordRetirement(db, nowMs)).toBe(false);
  });

  it("is retired when a course meets on the website and no Discord class is to come", async () => {
    configureWebMeetings();
    const db = fakeDb({
      courses: [{ count: 2, error: null }],
      course_classes: [{ data: [upcomingRow("web")], error: null }, noMoreRows],
    });
    expect(await readDiscordRetirement(db, nowMs)).toBe(true);
  });

  it("is not retired while a Discord class is still to come", async () => {
    configureWebMeetings();
    const db = fakeDb({
      courses: [{ count: 2, error: null }],
      course_classes: [
        { data: [upcomingRow("discord")], error: null },
        noMoreRows,
        // The first-class lookup for the Discord course.
        { data: [{ course_id: "course-1", starts_at: "2026-10-01T22:00:00Z" }], error: null },
        noMoreRows,
      ],
    });
    expect(await readDiscordRetirement(db, nowMs)).toBe(false);
  });

  it("is not retired when website meetings are not configured", async () => {
    vi.stubEnv("LIVEKIT_URL", "");
    vi.stubEnv("LIVEKIT_API_KEY", "");
    vi.stubEnv("LIVEKIT_API_SECRET", "");
    const db = fakeDb({ courses: [{ count: 2, error: null }], course_classes: [noMoreRows] });
    expect(await readDiscordRetirement(db, nowMs)).toBe(false);
  });

  it("is not retired when no course meets on the website", async () => {
    configureWebMeetings();
    const db = fakeDb({ courses: [{ count: 0, error: null }], course_classes: [noMoreRows] });
    expect(await readDiscordRetirement(db, nowMs)).toBe(false);
  });

  it("is not retired when the web course count cannot be read", async () => {
    configureWebMeetings();
    const db = fakeDb({
      courses: [{ count: null, error: { message: "boom" } }],
      course_classes: [noMoreRows],
    });
    expect(await readDiscordRetirement(db, nowMs)).toBe(false);
  });

  it("is not retired when the upcoming classes cannot be read", async () => {
    configureWebMeetings();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const db = fakeDb({
      courses: [{ count: 2, error: null }],
      course_classes: [{ data: null, error: { message: "boom" } }],
    });
    expect(await readDiscordRetirement(db, nowMs)).toBe(false);
  });

  it("is not retired when the database client throws", async () => {
    configureWebMeetings();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const db = { from: () => { throw new Error("down"); } } as unknown as SupabaseClient;
    expect(await readDiscordRetirement(db, nowMs)).toBe(false);
  });
});

describe("discordRetiredAt", () => {
  it("returns the recorded moment", async () => {
    const db = fakeDb({ site_settings: [{ data: { discord_retired_at: "2026-12-01T00:00:00Z" }, error: null }] });
    expect(await discordRetiredAt(db)).toBe("2026-12-01T00:00:00Z");
  });

  it("is null when never retired, on an error, or when the client throws", async () => {
    expect(await discordRetiredAt(fakeDb({ site_settings: [{ data: { discord_retired_at: null }, error: null }] }))).toBeNull();
    expect(await discordRetiredAt(fakeDb({ site_settings: [{ data: null, error: { message: "boom" } }] }))).toBeNull();
    expect(await discordRetiredAt({ from: () => { throw new Error("down"); } } as unknown as SupabaseClient)).toBeNull();
  });
});
