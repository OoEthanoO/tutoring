import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const auth = vi.hoisted(() => ({
  getRequestUser: vi.fn(),
  getAdminClient: vi.fn(),
  roomService: vi.fn(),
  createRoom: vi.fn(),
}));
vi.mock("@/lib/authServer", () => ({ getRequestUser: auth.getRequestUser, getAdminClient: auth.getAdminClient }));
vi.mock("@/lib/meetNudge", () => ({ nudgeClassRooms: vi.fn(), roomService: auth.roomService }));

const site = "https://practice.example.test";
const user = { id: "00000000-0000-4000-8000-000000000001", full_name: "Test Tutor" };
const request = (body: object, origin = site) => new NextRequest(`${site}/api/meet/test`, {
  method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body),
});
const claims = (token: string) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", site);
  vi.stubEnv("LIVEKIT_URL", "wss://media.example.test");
  vi.stubEnv("LIVEKIT_API_KEY", "mock-test-key");
  vi.stubEnv("LIVEKIT_API_SECRET", "only-a-local-test-value-not-a-real-key-123456");
  auth.getRequestUser.mockResolvedValue(user);
  auth.roomService.mockReturnValue({ createRoom: auth.createRoom });
  auth.createRoom.mockResolvedValue({});
});
afterEach(() => vi.unstubAllEnvs());

describe("practice classroom token endpoint", () => {
  it("ignores a supplied room or account and confines silent annotation to the caller's room", async () => {
    const r = await POST(request({ device: "tablet01", companion: true, room: "class_real", userId: "somebody-else" }));
    expect(r.status).toBe(200);
    const result = await r.json();
    const room = `practice_${user.id}`;
    expect(result.room).toBe(room);
    expect(claims(result.token)).toMatchObject({
      sub: `u_${user.id}.tablet01`,
      video: { roomJoin: true, room, canPublish: false, canPublishData: true, canSubscribe: true },
    });
    expect(auth.createRoom).toHaveBeenCalledWith({ name: room, emptyTimeout: 60, departureTimeout: 60, maxParticipants: 4 });
    expect(auth.getAdminClient).not.toHaveBeenCalled();
  });

  it("keeps the normal practice device able to test media and data", async () => {
    const r = await POST(request({ device: "laptop01", companion: false }));
    expect(r.status).toBe(200);
    const result = await r.json();
    expect(claims(result.token).video).toMatchObject({
      room: `practice_${user.id}`, canPublish: true, canPublishData: true, canSubscribe: true,
      canPublishSources: ["camera", "microphone", "screen_share", "screen_share_audio"],
    });
  });

  it("denies signed-out and foreign-origin token requests before a room is opened", async () => {
    auth.getRequestUser.mockResolvedValueOnce(null);
    expect((await POST(request({ device: "tablet01" }))).status).toBe(401);
    expect((await POST(request({ device: "tablet01" }, "https://elsewhere.example.test"))).status).toBe(403);
    expect(auth.createRoom).not.toHaveBeenCalled();
  });
});
