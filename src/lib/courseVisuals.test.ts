import { describe, expect, it } from "vitest";
import { courseSchedule, courseSubject, initials, seatInfo, seatLabel } from "./courseVisuals";

const hour = 3600000;
const end = (start: number, duration?: number | null) => start + (duration ?? 1) * hour;
const at = (ms: number) => ({ starts_at: new Date(ms).toISOString(), duration_hours: 1 });

describe("courseSubject", () => {
  it("reads the subject from the title", () => {
    expect(courseSubject("Python - Beginner (Level 1)").key).toBe("coding");
    expect(courseSubject("Algebra Foundations").key).toBe("math");
    expect(courseSubject("Grade 11 Chemistry: Stoichiometry").key).toBe("science");
    expect(courseSubject("Essay Writing Workshop").key).toBe("writing");
    expect(courseSubject("French Conversation").key).toBe("languages");
    expect(courseSubject("Piano for Beginners").key).toBe("arts");
  });

  it("calls computer science coding, not science", () => {
    expect(courseSubject("Intro to Computer Science").key).toBe("coding");
  });

  it("does not find a subject inside another word", () => {
    // "art" in "Start", "ai" in "Train", "lab" in "Syllabus".
    expect(courseSubject("Start Here").key).toBe("other");
    expect(courseSubject("Train Your Memory").key).toBe("other");
  });

  it("falls back to a plain course for anything else, and for no title", () => {
    expect(courseSubject("Study Skills").key).toBe("other");
    expect(courseSubject(null).key).toBe("other");
  });
});

describe("initials", () => {
  it("takes the first and last name", () => {
    expect(initials("Avery Stone")).toBe("AS");
    expect(initials("Avery Lee Stone")).toBe("AS");
    expect(initials("avery")).toBe("A");
  });

  it("uses the part of an email before the @, and ? for nobody", () => {
    expect(initials("avery.stone@example.test")).toBe("AS");
    expect(initials("")).toBe("?");
    expect(initials(null)).toBe("?");
  });
});

describe("courseSchedule", () => {
  const now = Date.UTC(2026, 10, 28, 18, 0, 0);

  it("is live while a class is on", () => {
    expect(courseSchedule([at(now - hour / 2), at(now + 7 * 24 * hour)], now, end)).toEqual({ kind: "live" });
  });

  it("starts on its first class when none has happened yet", () => {
    const result = courseSchedule([at(now + 48 * hour), at(now + 24 * hour)], now, end);
    expect(result).toEqual({ kind: "starts", at: new Date(now + 24 * hour), classCount: 2 });
  });

  it("gives the next class and how many are left once it has begun", () => {
    const result = courseSchedule([at(now - 48 * hour), at(now + 24 * hour), at(now + 72 * hour)], now, end);
    expect(result).toEqual({ kind: "next", at: new Date(now + 24 * hour), left: 2, classCount: 3 });
  });

  it("has ended when every class is over, and has nothing with no classes", () => {
    expect(courseSchedule([at(now - 48 * hour)], now, end)).toEqual({ kind: "ended", classCount: 1 });
    expect(courseSchedule([], now, end)).toEqual({ kind: "none" });
    expect(courseSchedule(null, now, end)).toEqual({ kind: "none" });
    expect(courseSchedule([{ starts_at: "not a date" }], now, end)).toEqual({ kind: "none" });
  });
});

describe("seats", () => {
  it("counts the spots left against a limit", () => {
    const seats = seatInfo(5, 8);
    expect(seats).toEqual({ enrolled: 5, max: 8, left: 3, isFull: false, fill: 5 / 8 });
    expect(seatLabel(seats)).toBe("3 spots left");
    expect(seatLabel(seatInfo(7, 8))).toBe("1 spot left");
  });

  it("is full at the limit and never over 100%", () => {
    const seats = seatInfo(9, 8);
    expect(seats.isFull).toBe(true);
    expect(seats.left).toBe(0);
    expect(seats.fill).toBe(1);
    expect(seatLabel(seats)).toBe("Full");
  });

  it("just counts who is enrolled when there is no limit", () => {
    expect(seatLabel(seatInfo(4, null))).toBe("4 enrolled");
    expect(seatInfo(undefined, 0)).toEqual({ enrolled: 0, max: null, left: null, isFull: false, fill: 0 });
  });
});
