import { describe, expect, it } from "vitest";
import { reportAlert, reportRefusal, reportReasonMaxLength, validateReportReason } from "@/lib/chatReports";

describe("validateReportReason", () => {
  it("trims and collapses spaces", () => {
    expect(validateReportReason("  Bullying \n or   harassment ")).toEqual({ ok: true, reason: "Bullying or harassment" });
  });
  it.each([undefined, null, 3, "", "   "])("requires a reason (%s)", (value) => {
    expect(validateReportReason(value).ok).toBe(false);
  });
  it("caps the length", () => {
    expect(validateReportReason("x".repeat(reportReasonMaxLength)).ok).toBe(true);
    expect(validateReportReason("x".repeat(reportReasonMaxLength + 1)).ok).toBe(false);
  });
});

describe("reportRefusal", () => {
  const message = { kind: "message", authorId: "a", deleted: false };
  it("lets someone report another person's message", () => {
    expect(reportRefusal(message, "b")).toBeNull();
  });
  it("refuses your own message, YanBot's, and deleted ones", () => {
    expect(reportRefusal(message, "a")).toMatch(/your own/);
    expect(reportRefusal({ ...message, kind: "system", authorId: null }, "b")).toMatch(/Automatic notices/);
    expect(reportRefusal({ ...message, authorId: null }, "b")).toMatch(/Automatic notices/);
    expect(reportRefusal({ ...message, deleted: true }, "b")).toMatch(/deleted/);
  });
});

describe("reportAlert", () => {
  it("quotes every line and cannot ping anyone", () => {
    const text = reportAlert({ courseTitle: "Math *9*", authorName: "A_B", reason: "spam", body: "hi\n@everyone look" });
    expect(text).toContain("Math \\*9\\*");
    expect(text).toContain("> hi\n> @​everyone look");
    expect(text).not.toMatch(/@everyone/);
  });
  it("shortens long messages", () => {
    const text = reportAlert({ courseTitle: "C", authorName: "A", reason: "r", body: "y".repeat(1000) });
    expect(text).toContain("…");
    expect(text.length).toBeLessThan(600);
  });
});
