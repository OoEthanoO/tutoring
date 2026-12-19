import commitsData from "@/generated/commits.json";
import { formatDiscordTimestamp } from "@/lib/discordTimestamp";
import { updatesChannelName } from "@/lib/releaseAnnouncements";
const discordBotToken = process.env.DISCORD_BOT_TOKEN ?? "";
const discordGuildId = process.env.DISCORD_GUILD_ID ?? "";
const githubToken = process.env.GITHUB_TOKEN ?? "";
export const commitsChannelName = "commits";

// Preserve the existing #updates channel and avoid sending in the wrong place
// if more than one channel could be the intended destination.
export function isCommitChannelAlias(name: string): boolean {
  return [commitsChannelName, "updates", updatesChannelName()].includes(name);
}
const repoFullName =
  String(process.env.GITHUB_REPOSITORY_FULL_NAME ?? "").trim() ||
  "OoEthanoO/tutoring";

// Every deployed build contains its own Git history. This keeps notifications
// working without a personal GitHub token or public API rate-limit dependency.
type BundledCommit = {
  hash: string;
  date: string;
  message: string;
  author?: string;
  added: number;
  removed: number;
  files?: number;
};
const bundle: { repository?: string | null; commits: BundledCommit[] } = commitsData;
const bundledCommits = bundle.repository?.toLowerCase() === repoFullName.toLowerCase()
  ? bundle.commits
  : [];

interface GithubCommitNode {
  sha: string;
  commit: {
    message: string;
    author: {
      name: string;
      date?: string;
    };
  };
  author: {
    login: string;
  } | null;
}

interface GithubUserProfile {
  login: string;
  name: string | null;
}

type DiscordGuildChannel = {
  id: string;
  type: number;
  name: string;
};

const listDiscordGuildChannels = async () => {
  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const response = await fetch(
      `https://discord.com/api/v10/guilds/${discordGuildId}/channels`,
      {
        headers: {
          Authorization: `Bot ${discordBotToken}`,
        },
        cache: "no-store",
      }
    );
    if (!response.ok) {
      if (response.status === 429 && attempt < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        continue;
      }
      throw new Error(`Failed to list Discord channels (${response.status})`);
    }
    return response.json() as Promise<DiscordGuildChannel[]>;
  }
  throw new Error("Discord API retry limit exceeded.");
};

const getDiscordChannelMessages = async (channelId: string) => {
  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const response = await fetch(
      `https://discord.com/api/v10/channels/${channelId}/messages?limit=50`,
      {
        headers: {
          Authorization: `Bot ${discordBotToken}`,
        },
        cache: "no-store",
      }
    );
    if (!response.ok) {
      if (response.status === 429 && attempt < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        continue;
      }
      return null;
    }
    return response.json() as Promise<{ content: string }[]>;
  }
  return null;
};

const sendDiscordMessage = async (channelId: string, content: string) => {
  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const response = await fetch(
      `https://discord.com/api/v10/channels/${channelId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bot ${discordBotToken}`,
          "Content-Type": "application/json",
        },
        // Commit messages are free text: they should never ping anyone,
        // least of all @everyone.
        body: JSON.stringify({ content, flags: 4096, allowed_mentions: { parse: [] } }),
      }
    );
    if (!response.ok) {
      if (response.status === 429 && attempt < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        continue;
      }
      throw new Error(`Failed to send Discord message (${response.status})`);
    }
    return;
  }
};

const fetchRecentCommits = async (repo: string) => {
  if (!githubToken) {
    return bundledCommits.map((commit): GithubCommitNode => ({
      sha: commit.hash,
      commit: {
        message: commit.message,
        author: { name: commit.author || "Unknown", date: commit.date },
      },
      author: null,
    }));
  }
  try {
    const response = await fetch(
      `https://api.github.com/repos/${repo}/commits?per_page=15`,
      {
        headers: {
          Authorization: `Bearer ${githubToken}`,
          Accept: "application/vnd.github.v3+json",
        },
        cache: "no-store",
      }
    );
    if (!response.ok) {
      return [];
    }
    return (await response.json()) as GithubCommitNode[];
  } catch {
    return [];
  }
};

const githubDisplayNameCache = new Map<string, string>();

const fetchGithubDisplayName = async (login?: string | null) => {
  if (!login) {
    return null;
  }

  const cached = githubDisplayNameCache.get(login.toLowerCase());
  if (cached) {
    return cached;
  }

  if (!githubToken) {
    return login;
  }

  try {
    const response = await fetch(`https://api.github.com/users/${login}`, {
      headers: {
        Authorization: `Bearer ${githubToken}`,
        Accept: "application/vnd.github.v3+json",
      },
      cache: "no-store",
    });

    if (!response.ok) {
      return login;
    }

    const profile = (await response.json()) as GithubUserProfile;
    const displayName = profile.name?.trim() || profile.login || login;
    githubDisplayNameCache.set(login.toLowerCase(), displayName);
    return displayName;
  } catch {
    return login;
  }
};

const fetchCommitStats = async (repo: string, sha: string) => {
  if (!githubToken) {
    const commit = bundledCommits.find((entry) => entry.hash === sha);
    return commit ? { additions: commit.added, deletions: commit.removed, files: commit.files } : null;
  }
  try {
    const response = await fetch(
      `https://api.github.com/repos/${repo}/commits/${sha}`,
      {
        headers: {
          Authorization: `Bearer ${githubToken}`,
          Accept: "application/vnd.github.v3+json",
        },
        cache: "no-store",
      }
    );
    if (!response.ok) {
      return null;
    }
    const data = await response.json();
    return {
      additions: data?.stats?.additions,
      deletions: data?.stats?.deletions,
      files: Array.isArray(data?.files) ? data.files.length : undefined
    };
  } catch {
    return null;
  }
};

export type GithubSyncResult = {
  success: boolean;
  processed: number;
  skippedReason: string | null;
  errors: string[];
};

export const runGithubSync = async (
  { sinceCommit }: { sinceCommit?: string } = {},
): Promise<GithubSyncResult> => {
  const result: GithubSyncResult = {
    success: false,
    processed: 0,
    skippedReason: null,
    errors: [],
  };

  if (!discordBotToken || !discordGuildId) {
    result.skippedReason = "Discord credentials missing";
    return result;
  }

  if (!githubToken && bundledCommits.length === 0) {
    result.skippedReason = "No bundled commits for this repository and no GitHub token";
    return result;
  }

  let channels;
  try {
    channels = await listDiscordGuildChannels();
  } catch (err) {
    result.errors.push(
      `Failed to load guild channels: ${err instanceof Error ? err.message : "Unknown error."}`
    );
    return result;
  }

  const candidates = channels.filter((ch) => ch.type === 0 && isCommitChannelAlias(ch.name));
  const commitsChannel = candidates.length === 1 && candidates[0].name === commitsChannelName
    ? candidates[0]
    : null;

  if (!commitsChannel) {
    result.skippedReason = candidates.length > 1 ? "Commit channel name conflict" : "Waiting for #commits";
    return result;
  }

  // Find the last handled commit by looking through the channel messages
  const recentMessages = await getDiscordChannelMessages(commitsChannel.id);
  if (recentMessages === null) {
    result.errors.push("Failed to fetch recent messages from Discord channel; skipping sync to avoid duplicates.");
    return result;
  }

  const syncedShas = new Set<string>();

  for (const msg of recentMessages) {
    // Robust regex to find the commit SHA (7-40 hex chars) in various bolding formats
    const match = msg.content.match(/(?:New Commit:|Commit #\d+:|\*\*New Commit:\*\*|\*\*Commit #\d+:\*\*)\s*\`([a-f0-9]{7,40})\`/i);
    if (match && match[1]) {
      syncedShas.add(match[1].toLowerCase());
    }
  }

  const recent = await fetchRecentCommits(repoFullName);
  const deployedHistory = new Set(bundledCommits.map((entry) => entry.hash));
  const githubCommits = sinceCommit
    ? recent.filter((entry) => deployedHistory.has(entry.sha))
    : recent;

  if (githubCommits.length === 0) {
    result.skippedReason = "No commits available";
    result.success = true;
    return result;
  }

  // We loop backward so we push older commits before newer commits
  const unseenCommits = [];
  let foundSyncedCommit = false;
  const boundaryIndex = sinceCommit ? bundledCommits.findIndex((entry) => entry.hash === sinceCommit) : -1;
  const archived = new Set(boundaryIndex >= 0 ? bundledCommits.slice(boundaryIndex).map((entry) => entry.hash) : []);
  for (const gc of githubCommits) {
    if (gc.sha === sinceCommit || archived.has(gc.sha) || [...syncedShas].some((sha) => gc.sha.toLowerCase().startsWith(sha))) {
      foundSyncedCommit = true;
      break;
    }
    unseenCommits.push(gc);
  }

  // Reverse so the oldest unseen commit pushes first!
  unseenCommits.reverse();

  // Bound each tick, processing the oldest pending commits first. The next
  // tick continues from the newest successfully announced commit. A new or
  // unrelated channel starts at the latest commit, never the whole history.
  let commitsToProcess = unseenCommits.slice(0, 15);
  if (!foundSyncedCommit && unseenCommits.length > 0) {
    commitsToProcess = [unseenCommits[unseenCommits.length - 1]];
  }

  let successfulPushes = 0;

    const getCommitNumber = (sha: string) => {
      const foundIdx = commitsData.commits.findIndex((c: { hash: string }) => c.hash === sha);
      if (foundIdx !== -1) {
        return commitsData.total - foundIdx;
      }
      const githubIdx = githubCommits.findIndex(c => c.sha === sha);
      if (githubIdx !== -1) {
        for (let i = githubIdx + 1; i < githubCommits.length; i++) {
          const knownIdx = commitsData.commits.findIndex((c: { hash: string }) => c.hash === githubCommits[i].sha);
          if (knownIdx !== -1) {
            return commitsData.total - knownIdx + (i - githubIdx);
          }
        }
        return commitsData.total + (githubCommits.length - githubIdx);
      }
      return "?";
    };

    for (const commit of commitsToProcess) {
    const stats = await fetchCommitStats(repoFullName, commit.sha);
    const shortId = commit.sha.substring(0, 7);
    const authorName = (await fetchGithubDisplayName(commit.author?.login)) || commit.commit.author.name || "Unknown";

    const commitDate = commit.commit.author.date
      ? formatDiscordTimestamp(commit.commit.author.date, "f")
      : null;

    const commitNumber = getCommitNumber(commit.sha);
      const fullMessage = commit.commit.message.trim();
      let text = `**Commit #${commitNumber}:** \`${shortId}\` by ${authorName}\n${fullMessage}`;
    if (commitDate) {
      text += `\n${commitDate}`;
    }
    if (stats) {
      const added = stats.additions ?? 0;
      const removed = stats.deletions ?? 0;
      const filesChanged = stats.files;

        const filesText = filesChanged === 1 ? "file" : "files";
        const insertionsText = added === 1 ? "insertion" : "insertions";
        const deletionsText = removed === 1 ? "deletion" : "deletions";

        const fileSummary = filesChanged === undefined ? "" : `**${filesChanged}** ${filesText} changed, `;
        text += `\n${fileSummary}**${added}** ${insertionsText}(+), **${removed}** ${deletionsText}(-)`;
      }

      try {
        await sendDiscordMessage(commitsChannel.id, text.length > 2000 ? text.slice(0, 1999) + "…" : text);
        successfulPushes += 1;
      // Sleep slightly longer inside background sync
      await new Promise((resolve) => setTimeout(resolve, 1000));
    } catch (err) {
      result.errors.push(
        `Failed to stream commit ${shortId}: ${err instanceof Error ? err.message : "Unknown error."}`
      );
      // Do not advance past a failed announcement: doing so would hide the
      // failed commit behind the next tick's already-sent watermark.
      break;
    }
  }

  result.processed = successfulPushes;
  result.success = result.errors.length === 0;
  return result;
};
