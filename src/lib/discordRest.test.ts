import { describe, expect, it } from "vitest";
import { discordFetch, discordMaxAttempts, discordMaxRetryWaitMs, discordMessageNonce, discordRetryDelayMs } from "./discordRest";

describe("discordRetryDelayMs", () => {
  it("waits as long as Discord asks on 429", () => {
    expect(discordRetryDelayMs({ status: 429, retryAfterBody: 1.25, attempt: 1 })).toBe(1250);
    expect(discordRetryDelayMs({ status: 429, retryAfterHeader: "2", attempt: 1 })).toBe(2000);
    expect(discordRetryDelayMs({ status: 429, retryAfterBody: 0.01, attempt: 1 })).toBe(100);
    expect(discordRetryDelayMs({ status: 429, retryAfterBody: 600, attempt: 1 })).toBe(discordMaxRetryWaitMs);
    expect(discordRetryDelayMs({ status: 429, attempt: 2 })).toBe(1000);
  });
  it("retries server errors and lost connections with backoff", () => {
    expect(discordRetryDelayMs({ status: 502, attempt: 1 })).toBe(500);
    expect(discordRetryDelayMs({ status: 0, attempt: 3 })).toBe(2000);
  });
  it("never retries other answers or past the last attempt", () => {
    expect(discordRetryDelayMs({ status: 200, attempt: 1 })).toBeNull();
    expect(discordRetryDelayMs({ status: 403, attempt: 1 })).toBeNull();
    expect(discordRetryDelayMs({ status: 404, attempt: 1 })).toBeNull();
    expect(discordRetryDelayMs({ status: 429, retryAfterBody: 1, attempt: discordMaxAttempts })).toBeNull();
  });
});

describe("discordFetch", () => {
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

  it("gets through after being rate limited", async () => {
    const answers = [json(429, { retry_after: 0.5 }), json(429, { retry_after: 1 }), json(200, [{ id: "1" }])];
    const waits: number[] = [];
    const response = await discordFetch("https://discord.test", {}, {
      fetchImpl: (async () => answers.shift()!) as typeof fetch,
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([{ id: "1" }]);
    expect(waits).toEqual([500, 1000]);
  });

  it("retries a dropped connection, then gives the final answer", async () => {
    let calls = 0;
    const response = await discordFetch("https://discord.test", {}, {
      fetchImpl: (async () => {
        calls += 1;
        if (calls === 1) throw new TypeError("fetch failed");
        return json(403, { message: "Missing Access" });
      }) as typeof fetch,
      sleep: async () => {},
    });
    expect(calls).toBe(2);
    expect(response.status).toBe(403);
  });

  it("stops after the last attempt", async () => {
    let calls = 0;
    const response = await discordFetch("https://discord.test", {}, {
      fetchImpl: (async () => {
        calls += 1;
        return json(429, { retry_after: 0.1 });
      }) as typeof fetch,
      sleep: async () => {},
    });
    expect(calls).toBe(discordMaxAttempts);
    expect(response.status).toBe(429);
  });
});

describe("discordMessageNonce", () => {
  it("fits Discord's 25-character limit and differs each time", () => {
    const a = discordMessageNonce();
    expect(a.length).toBeLessThanOrEqual(25);
    expect(discordMessageNonce()).not.toBe(a);
  });
});
