import { describe, expect, it } from "vitest";
import {
  identityUserId,
  practicePermissions,
  practiceRoomName,
  meetingPermissions,
  meetingWindow,
  recordingIsDue,
  recordingStartsAtMs,
  participantIdentity,
  readDeviceId,
  readRoomKey,
  canJoinDiscreetly,
  discreetPermissions,
} from "@/lib/meetRules";

const minute = 60 * 1000;
const start = Date.UTC(2026, 11, 1, 22, 0);
const end = start + 60 * minute;
const user = "0b7f6f0e-1c2d-4e3f-8a9b-0c1d2e3f4a5b";

describe("meetingWindow", () => {
  it("lets staff in 15 minutes early and students 5", () => {
    expect(meetingWindow({ nowMs: start - 16 * minute, startsAtMs: start, endMs: end, staff: true })).toBe("early");
    expect(meetingWindow({ nowMs: start - 15 * minute, startsAtMs: start, endMs: end, staff: true })).toBe("open");
    expect(meetingWindow({ nowMs: start - 15 * minute, startsAtMs: start, endMs: end, staff: false })).toBe("early");
    expect(meetingWindow({ nowMs: start - 5 * minute, startsAtMs: start, endMs: end, staff: false })).toBe("open");
  });
  it("closes 30 minutes after the end, and on unreadable times", () => {
    expect(meetingWindow({ nowMs: end + 29 * minute, startsAtMs: start, endMs: end, staff: false })).toBe("open");
    expect(meetingWindow({ nowMs: end + 30 * minute, startsAtMs: start, endMs: end, staff: true })).toBe("closed");
    expect(meetingWindow({ nowMs: start, startsAtMs: Number.NaN, endMs: end, staff: true })).toBe("closed");
  });
});

describe("recordingIsDue", () => {
  it("waits until 5 minutes before the start, though staff may already be in", () => {
    expect(recordingStartsAtMs(start)).toBe(start - 5 * minute);
    expect(recordingIsDue(start - 15 * minute, start)).toBe(false);
    expect(recordingIsDue(start - 5 * minute - 1, start)).toBe(false);
    expect(recordingIsDue(start - 5 * minute, start)).toBe(true);
    expect(recordingIsDue(start + 20 * minute, start)).toBe(true);
  });
  it("never starts on an unreadable time", () => {
    expect(recordingIsDue(start, Number.NaN)).toBe(false);
  });
});

describe("meetingPermissions", () => {
  it("gives only staff a camera, a screen share and data (the whiteboard)", () => {
    const staff = meetingPermissions({ staff: true, zen: true });
    expect(staff.canPublishSources).toEqual(["camera", "microphone", "screen_share", "screen_share_audio"]);
    expect(staff.canPublishData).toBe(true);
    expect(staff.canPublish).toBe(true);
  });
  it("gives a student a microphone and nothing else", () => {
    const student = meetingPermissions({ staff: false, zen: false });
    expect(student.canPublish).toBe(true);
    expect(student.canPublishSources).toEqual(["microphone"]);
    expect(student.canPublishData).toBe(false);
  });
  it("takes the microphone away in Zen mode", () => {
    const student = meetingPermissions({ staff: false, zen: true });
    expect(student.canPublish).toBe(false);
    expect(student.canPublishData).toBe(false);
    expect(student.canSubscribe).toBe(true);
  });
});

describe("identities", () => {
  it("round-trips a student and a tutor's device", () => {
    expect(identityUserId(participantIdentity(user, null))).toBe(user);
    expect(identityUserId(participantIdentity(user, "tablet01"))).toBe(user);
    expect(participantIdentity(user, "tablet01")).not.toBe(participantIdentity(user, "laptop01"));
  });
  it("does not take the recorder or anything else for a person", () => {
    expect(identityUserId("EG_abc123")).toBeNull();
    expect(identityUserId(`u_${user}.x`)).toBeNull();
    expect(identityUserId(null)).toBeNull();
  });
  it("accepts only plain device ids", () => {
    expect(readDeviceId("abcd1234")).toBe("abcd1234");
    expect(readDeviceId("a.b")).toBeNull();
    expect(readDeviceId("abc")).toBeNull();
    expect(readDeviceId(7)).toBeNull();
  });
});

describe("readRoomKey", () => {
  it("reads the main room and numbered rooms", () => {
    expect(readRoomKey(undefined)).toEqual({ key: "main", number: null });
    expect(readRoomKey("main")).toEqual({ key: "main", number: null });
    expect(readRoomKey("b3")).toEqual({ key: "b3", number: 3 });
  });
  it("refuses anything else", () => {
    expect(readRoomKey("b0")).toBeNull();
    expect(readRoomKey("b100")).toBeNull();
    expect(readRoomKey("../x")).toBeNull();
  });
});

describe("discreet visits", () => {
  it("are for management only", () => {
    expect(canJoinDiscreetly("management")).toBe(true);
    expect(canJoinDiscreetly("tutor")).toBe(false);
    expect(canJoinDiscreetly("student")).toBe(false);
    expect(canJoinDiscreetly(null)).toBe(false);
  });

  it("are hidden and can send nothing", () => {
    const grant = discreetPermissions();
    expect(grant.hidden).toBe(true);
    expect(grant.canPublish).toBe(false);
    expect(grant.canPublishSources).toEqual([]);
    expect(grant.canPublishData).toBe(false);
    expect(grant.canSubscribe).toBe(true);
  });
});

describe("practice room", () => {
  it("is one private room per account", () => {
    expect(practiceRoomName("0b0c4e2a-1111-4222-8333-944455556666")).toBe("practice_0b0c4e2a-1111-4222-8333-944455556666");
  });
  it("lets anyone try a microphone, camera and screen, but never send data", () => {
    expect(practicePermissions()).toEqual({
      canPublish: true,
      canPublishSources: ["camera", "microphone", "screen_share", "screen_share_audio"],
      canPublishData: false,
      canSubscribe: true,
    });
  });
});
