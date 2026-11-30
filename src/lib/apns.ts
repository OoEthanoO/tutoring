import { createPrivateKey, sign, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import http2 from "node:http2";

/**
 * Apple Push Notification service, spoken directly over HTTP/2 with a
 * token-based (.p8) key, so no extra package is needed.
 *
 * Settings (server environment):
 * - APNS_KEY_ID, APNS_TEAM_ID: the key's ID and the Apple developer team.
 * - APNS_KEY_FILE (path to the .p8 file) or APNS_KEY (its contents).
 * - APNS_TOPIC: the app's bundle ID, com.ethanyanxu.yanlearn by default.
 * Without a key nothing is sent and nothing fails: isApnsConfigured() is false.
 */

export type ApnsEnvironment = "sandbox" | "production";
export type ApnsResult = { token: string; status: number; reason?: string };

const hosts: Record<ApnsEnvironment, string> = {
  production: "https://api.push.apple.com",
  sandbox: "https://api.sandbox.push.apple.com",
};

type Config = { keyId: string; teamId: string; key: KeyObject; topic: string };

let cachedConfig: Config | null | undefined;

const readConfig = (): Config | null => {
  if (cachedConfig !== undefined) return cachedConfig;
  const keyId = (process.env.APNS_KEY_ID ?? "").trim();
  const teamId = (process.env.APNS_TEAM_ID ?? "").trim();
  let pem = (process.env.APNS_KEY ?? "").replace(/\\n/g, "\n").trim();
  const file = (process.env.APNS_KEY_FILE ?? "").trim();
  if (!pem && file) {
    try {
      pem = readFileSync(file, "utf8").trim();
    } catch (error) {
      console.error("APNs key file could not be read:", error instanceof Error ? error.message : error);
    }
  }
  if (!keyId || !teamId || !pem) {
    cachedConfig = null;
    return null;
  }
  try {
    cachedConfig = {
      keyId,
      teamId,
      key: createPrivateKey(pem),
      topic: (process.env.APNS_TOPIC ?? "").trim() || "com.ethanyanxu.yanlearn",
    };
  } catch (error) {
    console.error("APNs key is not a valid .p8 key:", error instanceof Error ? error.message : error);
    cachedConfig = null;
  }
  return cachedConfig;
};

export const isApnsConfigured = (): boolean => readConfig() !== null;

const base64url = (value: Buffer | string) => Buffer.from(value).toString("base64url");

/** The provider token: an ES256 JWT, valid for an hour; Apple asks for a new one at most every 20 minutes. */
export const providerToken = (config: Pick<Config, "keyId" | "teamId" | "key">, nowSeconds: number): string => {
  const header = base64url(JSON.stringify({ alg: "ES256", kid: config.keyId }));
  const claims = base64url(JSON.stringify({ iss: config.teamId, iat: nowSeconds }));
  const signature = sign("sha256", Buffer.from(`${header}.${claims}`), { key: config.key, dsaEncoding: "ieee-p1363" });
  return `${header}.${claims}.${base64url(signature)}`;
};

let cachedToken: { value: string; madeAt: number } | null = null;

const bearer = (config: Config): string => {
  const now = Math.floor(Date.now() / 1000);
  if (!cachedToken || now - cachedToken.madeAt > 40 * 60) {
    cachedToken = { value: providerToken(config, now), madeAt: now };
  }
  return cachedToken.value;
};

/**
 * Sends one payload to many devices of one environment over a single
 * connection. Never throws: each token gets its status (0 when unreachable).
 * `origin` is for tests.
 */
export const sendApns = async (
  environment: ApnsEnvironment,
  tokens: string[],
  payload: object,
  options: { origin?: string; config?: Config | null; collapseId?: string } = {}
): Promise<ApnsResult[]> => {
  const config = options.config === undefined ? readConfig() : options.config;
  if (!config || tokens.length === 0) return [];
  const body = JSON.stringify(payload);
  const authorization = `bearer ${bearer(config)}`;

  let session: http2.ClientHttp2Session;
  try {
    session = http2.connect(options.origin ?? hosts[environment]);
  } catch {
    return tokens.map((token) => ({ token, status: 0 }));
  }
  session.on("error", () => undefined);

  const one = (token: string) =>
    new Promise<ApnsResult>((resolve) => {
      let status = 0;
      let text = "";
      const timer = setTimeout(() => {
        request.close();
        resolve({ token, status: 0, reason: "Timeout" });
      }, 10_000);
      const request = session.request({
        ":method": "POST",
        ":path": `/3/device/${token}`,
        authorization,
        "apns-topic": config.topic,
        "apns-push-type": "alert",
        "apns-priority": "10",
        ...(options.collapseId ? { "apns-collapse-id": options.collapseId } : {}),
        "content-type": "application/json",
      });
      request.setEncoding("utf8");
      request.on("response", (headers) => {
        status = Number(headers[":status"]) || 0;
      });
      request.on("data", (chunk: string) => {
        text += chunk;
      });
      request.on("end", () => {
        clearTimeout(timer);
        let reason: string | undefined;
        try {
          reason = text ? (JSON.parse(text) as { reason?: string }).reason : undefined;
        } catch {
          reason = undefined;
        }
        resolve({ token, status, reason });
      });
      request.on("error", () => {
        clearTimeout(timer);
        resolve({ token, status: 0, reason: "Unreachable" });
      });
      request.end(body);
    });

  try {
    // A handful at a time keeps one connection busy without flooding it.
    const results: ApnsResult[] = [];
    for (let index = 0; index < tokens.length; index += 20) {
      results.push(...(await Promise.all(tokens.slice(index, index + 20).map(one))));
    }
    return results;
  } finally {
    session.close();
  }
};
