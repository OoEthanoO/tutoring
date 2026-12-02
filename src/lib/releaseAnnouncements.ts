import releaseData from "@/data/releases.json";
import { discordFetch } from "@/lib/discordRest";

/**
 * #updates on Discord (December 2026; #commits until then, renamed by discordSync.ts):
 * YanBot posts each new version of the website or the app with its release notes,
 * from src/data/releases.json, which ships with every deploy. It replaced the
 * per-commit posts. The channel itself is the memory of what was posted: a version
 * whose header appears in its last 50 messages is never posted again.
 */

export const defaultUpdatesChannelName = "updates";
export const updatesChannelName = (): string =>
  String(process.env.DISCORD_UPDATES_CHANNEL_NAME ?? "").trim() || defaultUpdatesChannelName;

export type ReleaseProduct = "website" | "app";
export type Release = {
  product: ReleaseProduct;
  version: string;
  date: string;
  notes: string[];
  /** The same notes in Simplified Chinese, for /updates; YanBot posts the English. */
  notes_zh?: string[];
};

const productLabel: Record<ReleaseProduct, string> = {
  website: "YanLearn website",
  app: "YanLearn app",
};

export const allReleases = (): Release[] => (releaseData.releases as Release[]).slice();

/** Every version of both products, newest first (by date, then version), for /updates. */
export const releaseHistory = (): Release[] =>
  allReleases().sort(
    (a, b) => b.date.localeCompare(a.date) || (a.product === b.product ? compareVersions(b.version, a.version) : 0)
  );

const releaseKey = (release: Pick<Release, "product" | "version">) => `${release.product} ${release.version}`;

/** Compares "1.2.10" and "1.2.9" as versions, not as text. */
export const compareVersions = (a: string, b: string): number => {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
};

const header = (release: Release) => `**${productLabel[release.product]} ${release.version}**`;
const headerPattern = /\*\*YanLearn (website|app) (\d+(?:\.\d+)*)\*\*/g;

const longDate = (isoDate: string) =>
  new Date(`${isoDate}T12:00:00Z`).toLocaleDateString("en-CA", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });

export const formatRelease = (release: Release): string => {
  const text = [`${header(release)} · ${longDate(release.date)}`, ...release.notes.map((note) => `- ${note}`)].join("\n");
  return text.length > 2000 ? `${text.slice(0, 1999)}…` : text;
};

/** The versions the channel already shows, read from its recent messages. */
export const announcedReleases = (messages: { content: string }[]): Set<string> => {
  const seen = new Set<string>();
  for (const message of messages) {
    for (const match of message.content.matchAll(headerPattern)) {
      seen.add(`${match[1]} ${match[2]}`);
    }
  }
  return seen;
};

/**
 * What to post, oldest first. A product the channel has never announced starts at
 * its newest version, so a fresh channel gets one post per product, not the history.
 */
export const releasesToAnnounce = (releases: Release[], announced: Set<string>): Release[] => {
  const pending: Release[] = [];
  for (const product of ["website", "app"] as ReleaseProduct[]) {
    const own = releases
      .filter((release) => release.product === product)
      .sort((a, b) => compareVersions(a.version, b.version));
    if (own.length === 0) continue;
    const everAnnounced = own.some((release) => announced.has(releaseKey(release)));
    const unposted = own.filter((release) => !announced.has(releaseKey(release)));
    if (everAnnounced) {
      const newestPosted = own.filter((release) => announced.has(releaseKey(release))).at(-1)!;
      pending.push(...unposted.filter((release) => compareVersions(release.version, newestPosted.version) > 0));
    } else {
      pending.push(own.at(-1)!);
    }
  }
  return pending.sort((a, b) => a.date.localeCompare(b.date) || (a.product === b.product ? compareVersions(a.version, b.version) : 0));
};

export type ReleaseAnnouncementResult = {
  success: boolean;
  processed: number;
  skippedReason: string | null;
  errors: string[];
};

export const runReleaseAnnouncements = async (
  releases: Release[] = allReleases()
): Promise<ReleaseAnnouncementResult> => {
  const result: ReleaseAnnouncementResult = { success: false, processed: 0, skippedReason: null, errors: [] };
  const token = process.env.DISCORD_BOT_TOKEN ?? "";
  const guildId = process.env.DISCORD_GUILD_ID ?? "";
  if (!token || !guildId) {
    result.skippedReason = "Discord credentials missing";
    return result;
  }
  const headers = { Authorization: `Bot ${token}` };
  const channelName = updatesChannelName();

  const channelsResponse = await discordFetch(`https://discord.com/api/v10/guilds/${guildId}/channels`, {
    headers,
    cache: "no-store",
  });
  if (!channelsResponse.ok) {
    result.errors.push(`Failed to list Discord channels (${channelsResponse.status})`);
    return result;
  }
  const channels = (await channelsResponse.json()) as { id: string; type: number; name: string }[];
  const channel = channels.find((entry) => entry.type === 0 && entry.name === channelName);
  if (!channel) {
    result.errors.push(`Channel #${channelName} not found`);
    return result;
  }

  const messagesResponse = await discordFetch(`https://discord.com/api/v10/channels/${channel.id}/messages?limit=50`, {
    headers,
    cache: "no-store",
  });
  if (!messagesResponse.ok) {
    // Without the channel's recent posts there is no telling what was already sent.
    result.errors.push(`Failed to read #${channelName} (${messagesResponse.status}); skipped to avoid duplicates.`);
    return result;
  }
  const announced = announcedReleases((await messagesResponse.json()) as { content: string }[]);

  for (const release of releasesToAnnounce(releases, announced)) {
    const response = await discordFetch(`https://discord.com/api/v10/channels/${channel.id}/messages`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      // Release notes never ping anyone.
      body: JSON.stringify({ content: formatRelease(release), allowed_mentions: { parse: [] } }),
    });
    if (!response.ok) {
      result.errors.push(`Failed to post ${releaseKey(release)} (${response.status})`);
      // Stop here: a later version posted first would hide this one behind it.
      break;
    }
    result.processed += 1;
  }
  result.success = result.errors.length === 0;
  return result;
};
