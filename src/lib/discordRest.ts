/**
 * Calls to Discord's API from the site's notifications (notificationsServer.ts).
 *
 * Discord answers 429 when a bot calls too often, and the class-reminders cron's
 * Discord sync reads the same guild endpoints every tick, so a notification sent at
 * the same moment was often refused, and the message was simply lost (the live logs
 * showed many "Failed to list Discord channels: 429"; tutors missed "New enrollment"
 * messages that way in November 2026). Every call here waits as long as Discord asks
 * and tries again, and a brief server error or dropped connection is retried too.
 */

export const discordMaxAttempts = 5;
/** Never wait longer than this for one retry, whatever Discord asks. */
export const discordMaxRetryWaitMs = 15_000;

/**
 * How long to wait before trying again, or null when the answer is final.
 * `status` 0 stands for a request that never got an answer (network error).
 */
export const discordRetryDelayMs = ({
  status,
  retryAfterBody,
  retryAfterHeader,
  attempt,
}: {
  status: number;
  retryAfterBody?: unknown;
  retryAfterHeader?: string | null;
  attempt: number;
}): number | null => {
  if (attempt >= discordMaxAttempts) return null;
  const backoff = 500 * 2 ** (attempt - 1);
  if (status === 429) {
    const fromBody = Number(retryAfterBody);
    const fromHeader = Number(retryAfterHeader);
    const seconds = Number.isFinite(fromBody) && fromBody > 0 ? fromBody : Number.isFinite(fromHeader) && fromHeader > 0 ? fromHeader : null;
    const wanted = seconds === null ? backoff : Math.ceil(seconds * 1000);
    return Math.min(discordMaxRetryWaitMs, Math.max(100, wanted));
  }
  if (status === 0 || status >= 500) return backoff;
  return null;
};

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * fetch() for Discord with the retries above. Returns the last answer (which may
 * still be an error); throws only if no attempt got an answer at all.
 */
export const discordFetch = async (
  url: string,
  init: RequestInit,
  { fetchImpl = fetch, sleep = realSleep }: { fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void> } = {}
): Promise<Response> => {
  for (let attempt = 1; ; attempt += 1) {
    let response: Response | null = null;
    let failure: unknown = null;
    try {
      response = await fetchImpl(url, init);
    } catch (error) {
      failure = error;
    }
    let retryAfterBody: unknown;
    if (response?.status === 429) {
      retryAfterBody = ((await response.clone().json().catch(() => null)) as { retry_after?: unknown } | null)?.retry_after;
    }
    const delay = discordRetryDelayMs({
      status: response?.status ?? 0,
      retryAfterBody,
      retryAfterHeader: response?.headers.get("retry-after") ?? null,
      attempt,
    });
    if (delay === null) {
      if (response) return response;
      throw failure;
    }
    await sleep(delay);
  }
};

/** A nonce for one message, so a retried send can never post it twice (enforce_nonce). */
export const discordMessageNonce = (): string =>
  `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`.slice(0, 25);
