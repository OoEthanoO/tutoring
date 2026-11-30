import { generateKeyPairSync, verify } from "node:crypto";
import http2 from "node:http2";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { providerToken, sendApns } from "@/lib/apns";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const config = { keyId: "KEY1234567", teamId: "TEAM123456", key: privateKey, topic: "com.ethanyanxu.yanlearn" };

type Seen = { path: string; headers: http2.IncomingHttpHeaders; body: string };
const seen: Seen[] = [];
// Apple's service, played by a plain-text HTTP/2 server.
const server = http2.createServer((request, response) => {
  let body = "";
  request.on("data", (chunk) => (body += chunk));
  request.on("end", () => {
    seen.push({ path: String(request.headers[":path"]), headers: request.headers, body });
    if (String(request.headers[":path"]).endsWith("/dead")) {
      response.writeHead(410).end(JSON.stringify({ reason: "Unregistered" }));
    } else {
      response.writeHead(200).end();
    }
  });
});
let origin = "";

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

describe("providerToken", () => {
  it("is an ES256 JWT that verifies with the key", () => {
    const [header, claims, signature] = providerToken(config, 1_800_000_000).split(".");
    expect(JSON.parse(Buffer.from(header, "base64url").toString())).toEqual({ alg: "ES256", kid: "KEY1234567" });
    expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toEqual({ iss: "TEAM123456", iat: 1_800_000_000 });
    expect(
      verify("sha256", Buffer.from(`${header}.${claims}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"))
    ).toBe(true);
  });
});

describe("sendApns", () => {
  it("posts the payload to each device with Apple's headers and reports each status", async () => {
    const results = await sendApns("sandbox", ["aaaa", "dead"], { aps: { alert: "hi" } }, { origin, config });
    expect(results).toEqual([
      { token: "aaaa", status: 200, reason: undefined },
      { token: "dead", status: 410, reason: "Unregistered" },
    ]);
    const first = seen.find((request) => request.path === "/3/device/aaaa")!;
    expect(first.headers["apns-topic"]).toBe("com.ethanyanxu.yanlearn");
    expect(first.headers["apns-push-type"]).toBe("alert");
    expect(String(first.headers.authorization)).toMatch(/^bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    expect(JSON.parse(first.body)).toEqual({ aps: { alert: "hi" } });
  });
  it("sends nothing without a key", async () => {
    expect(await sendApns("production", ["aaaa"], {}, { origin, config: null })).toEqual([]);
  });
  it("reports an unreachable service instead of throwing", async () => {
    const results = await sendApns("production", ["aaaa"], {}, { origin: "http://127.0.0.1:1", config });
    expect(results[0].status).toBe(0);
  });
});
