import { founderEmails } from "./roles";
import {
  findDiscordCourseMessageTarget,
  type DiscordCourseChannel,
  type DiscordCourseRole,
} from "./discordCourseMessages";
import { withoutEveryoneMentions } from "./discordMentions";
import { discordFetch, discordMessageNonce } from "./discordRest";
import { deliverEmail, MAX_RECIPIENTS_PER_EMAIL, type EmailAttachment } from "./mailer";

const discordBotToken = process.env.DISCORD_BOT_TOKEN ?? "";
const discordGuildId = process.env.DISCORD_GUILD_ID ?? "";

type DiscordChannel = {
  id: string;
  type: number;
  name: string;
  topic?: string | null;
  permission_overwrites?: Array<{
    id: string;
    type: number;
    allow?: string;
  }>;
};

type DiscordRole = {
  id: string;
  name: string;
  managed?: boolean;
};

/**
 * The guild's channels, kept for a short while: one notification can need them
 * several times in a row, and every extra read counts against the same Discord
 * rate limit the cron's sync uses (discordRest.ts).
 */
const guildChannelsTtlMs = 30_000;
let guildChannelsCache: { at: number; channels: unknown[] } | null = null;

const loadGuildChannels = async <T>(): Promise<T[] | null> => {
  if (guildChannelsCache && Date.now() - guildChannelsCache.at < guildChannelsTtlMs) {
    return guildChannelsCache.channels as T[];
  }
  const response = await discordFetch(`https://discord.com/api/v10/guilds/${discordGuildId}/channels`, {
    headers: { Authorization: `Bot ${discordBotToken}` },
  });
  if (!response.ok) {
    console.error(`Failed to list Discord channels: ${response.status}`);
    return null;
  }
  const channels = (await response.json()) as unknown[];
  guildChannelsCache = { at: Date.now(), channels };
  return channels as T[];
};

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

export const sendEmail = async (
  to: string,
  subject: string,
  html: string,
  attachments?: EmailAttachment[]
): Promise<boolean> => {
  if (!to) {
    console.warn("Skipping email send: Missing recipient.", { subject });
    return false;
  }
  const result = await deliverEmail({ to, subject, html, attachments });
  return result.ok;
};

export type BccSendResult = {
  sentCount: number;
  failed: { email: string; reason: string }[];
};

/**
 * The visible "To" of every group email, whose real recipients are in Bcc:
 * none by default, so the message shows "undisclosed recipients" and goes only
 * to the Bcc list (see deliverEmail). It must never be a sending-only address:
 * one in To made every group email bounce (43% of all emails in November
 * 2026). From November 2026 to 2026-11-29 it was the organization's inbox,
 * which therefore got a copy of every group email; management asked for that
 * to stop. Set GROUP_EMAIL_TO to an inbox that accepts mail to get copies.
 */
export const groupEmailTo = (): string[] => {
  const address = (process.env.GROUP_EMAIL_TO ?? "").trim();
  return address ? [address] : [];
};

/**
 * Sends ONE email to many recipients via BCC (chunked to respect the mail
 * server's per-message recipient limit) instead of one email per recipient. The
 * visible "to" is groupEmailTo (by default nobody: "undisclosed recipients"),
 * so recipients cannot see each other. Only use this for content that is identical for
 * every recipient.
 */
export const sendBccEmail = async (
  bccEmails: string[],
  subject: string,
  html: string
): Promise<BccSendResult> => {
  const recipients = Array.from(
    new Set(bccEmails.map((email) => email.trim().toLowerCase()).filter(Boolean))
  );
  const result: BccSendResult = { sentCount: 0, failed: [] };
  if (recipients.length === 0) {
    return result;
  }

  // Leave a recipient slot for the visible "to" address, when there is one.
  const to = groupEmailTo();
  const chunkSize = MAX_RECIPIENTS_PER_EMAIL - to.length;
  for (let start = 0; start < recipients.length; start += chunkSize) {
    const chunk = recipients.slice(start, start + chunkSize);
    const outcome = await deliverEmail({
      to,
      bcc: chunk,
      subject,
      html,
    });
    // SMTP can accept the message but refuse individual envelope recipients.
    const rejected = new Set(outcome.rejected?.map(address => address.trim().toLowerCase()));
    for (const email of chunk) {
      if (outcome.ok && !rejected.has(email)) {
        result.sentCount++;
      } else {
        result.failed.push({ email, reason: outcome.error || "Refused by the mail server." });
      }
    }
    // Pace the sends so the mail server never sees a burst.
    await sleep(150);
  }
  return result;
};

/**
 * Notifies all founder emails with a single BCC'd email instead of one
 * send per founder.
 */
export const notifyFounders = async (subject: string, html: string) => {
  if (!founderEmails || founderEmails.length === 0) {
    return;
  }

  const maxAttempts = 5;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const { failed } = await sendBccEmail(founderEmails, subject, html);
    if (failed.length === 0) {
      return;
    }
    // Wait longer on failure before retrying to prevent rate limiting
    await sleep(2000);
  }

  console.error("Failed to notify founders after all retries.");
};

/**
 * Sends a Discord message to a channel by its name. Pass allowedRoleMentionIds to
 * explicitly permit role pings (e.g. <@&roleId> in the content), matching the
 * allowed_mentions pattern used by the class-reminders cron.
 */
/** The channels the site posts to, resolved the same way discordSync names them. */
// The Founder/CEO/COO channel: #management, named #founders until November
// 2026 (the env name keeps its old spelling).
export const managementChannelName = (): string =>
  String(process.env.DISCORD_FOUNDERS_ONLY_CHANNEL_NAME ?? "").trim() || "management";

export const executivesChannelName = (): string =>
  String(process.env.DISCORD_EXECUTIVES_ONLY_CHANNEL_NAME ?? "").trim() || "executives";

export const sendDiscordMessageByChannelName = async (
  channelName: string,
  content: string,
  allowedRoleMentionIds?: string[],
  allowedUserMentionIds?: string[]
): Promise<boolean> => {
  if (!discordBotToken || !discordGuildId || !channelName || !content) {
    console.warn("Skipping Discord message: Missing configuration, channel name, or content.");
    return false;
  }

  try {
    // 1. List channels to find the ID
    const channels = await loadGuildChannels<DiscordChannel>();
    if (!channels) return false;
    const targetChannel = channels.find(
      (ch) => (ch.type === 0 || ch.type === 5) && ch.name === channelName
    );

    if (!targetChannel) {
      console.error(`Discord channel #${channelName} not found. Available channels:`, channels.map(ch => ch.name).join(', '));
      return false;
    }

    // Discord rejects the whole message over 2000 characters, and some of
    // these carry a full class list. Better a trimmed announcement than none.
    const body = content.length > 2000 ? `${content.slice(0, 1999)}…` : content;

    // 2. Send the message (the nonce keeps a retried send from posting twice)
    const messageRes = await discordFetch(
      `https://discord.com/api/v10/channels/${targetChannel.id}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bot ${discordBotToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          content: body,
          nonce: discordMessageNonce(),
          enforce_nonce: true,
          // With no allowlist this used to fall back to Discord's default
          // parsing, which pings @everyone if the text contains it — and some
          // of that text is typed by tutors. Only the founder trio may ping
          // everyone, and never through the bot (see discordMentions.ts).
          allowed_mentions:
            allowedRoleMentionIds?.length || allowedUserMentionIds?.length
              ? {
                  parse: [],
                  roles: allowedRoleMentionIds ?? [],
                  users: allowedUserMentionIds ?? [],
                }
              : withoutEveryoneMentions,
        }),
      }
    );

    if (!messageRes.ok) {
      const errorText = await messageRes.text().catch(() => "Unknown error");
      console.error(`Failed to send Discord message to #${channelName}:`, errorText);
      return false;
    }

    return true;
  } catch (error) {
    console.error(`Error sending Discord message to #${channelName}:`, error);
    return false;
  }
};

/** Send to the channel managed for one course and permit only its role ping. */
export const sendDiscordCourseRoleMessage = async (
  courseId: string,
  contentForRole: (roleId: string) => string,
  options?: { nonce: string }
): Promise<boolean> => {
  if (!discordBotToken || !discordGuildId || !courseId) {
    console.warn("Skipping course Discord message: Missing configuration or course id.");
    return false;
  }

  try {
    const [channels, rolesRes] = await Promise.all([
      loadGuildChannels<DiscordCourseChannel>(),
      discordFetch(`https://discord.com/api/v10/guilds/${discordGuildId}/roles`, {
        headers: { Authorization: `Bot ${discordBotToken}` },
      }),
    ]);
    if (!channels || !rolesRes.ok) {
      console.error(`Failed to resolve Discord course target: channels ${channels ? "ok" : "failed"}, roles ${rolesRes.status}`);
      return false;
    }

    const roles = (await rolesRes.json()) as DiscordCourseRole[];
    const target = findDiscordCourseMessageTarget({
      courseId,
      guildId: discordGuildId,
      channels,
      roles,
    });
    if (!target) {
      console.error(`Discord course channel or role not found for course ${courseId}.`);
      return false;
    }

    const content = contentForRole(target.roleId);
    const body = content.length > 2000 ? `${content.slice(0, 1999)}…` : content;
    const messageRes = await discordFetch(
      `https://discord.com/api/v10/channels/${target.channelId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bot ${discordBotToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          content: body,
          // The nonce keeps a retried send from posting twice.
          nonce: options?.nonce ?? discordMessageNonce(),
          enforce_nonce: true,
          allowed_mentions: {
            parse: [],
            roles: [target.roleId],
            users: [],
          },
        }),
      }
    );
    if (!messageRes.ok) {
      const errorText = await messageRes.text().catch(() => "Unknown error");
      console.error(`Failed to send course announcement: ${errorText}`);
      return false;
    }
    return true;
  } catch (error) {
    console.error("Error sending course announcement:", error);
    return false;
  }
};

export const getDiscordRoleIdByName = async (roleName: string): Promise<string | null> => {
  if (!discordBotToken || !discordGuildId) return null;
  try {
    const res = await discordFetch(`https://discord.com/api/v10/guilds/${discordGuildId}/roles`, {
      headers: { Authorization: `Bot ${discordBotToken}` }
    });
    if (!res.ok) return null;
    const roles = await res.json() as DiscordRole[];
    const role = roles.find(r => r.name.toLowerCase() === roleName.toLowerCase());
    return role ? role.id : null;
  } catch {
    return null;
  }
};
