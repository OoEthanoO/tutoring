import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import pkg from "../../package.json";
import {
  allReleases,
  announcedReleases,
  compareVersions,
  formatRelease,
  releasesToAnnounce,
  runReleaseAnnouncements,
  type Release,
} from "./releaseAnnouncements";

const web = (version: string, date = "2026-12-01"): Release => ({ product: "website", version, date, notes: [`Change in ${version}.`] });
const app = (version: string, date = "2026-12-05"): Release => ({ product: "app", version, date, notes: [`App change in ${version}.`] });

describe("release notes file", () => {
  it("has notes for the website's current version, so a release is never posted empty", () => {
    const current = allReleases().find((release) => release.product === "website" && release.version === pkg.version);
    expect(current?.notes.length).toBeGreaterThan(0);
  });

  it("lists each version once, newest first, with a date and notes", () => {
    const releases = allReleases();
    for (const product of ["website", "app"]) {
      const versions = releases.filter((release) => release.product === product).map((release) => release.version);
      expect(new Set(versions).size).toBe(versions.length);
      expect([...versions].sort((a, b) => compareVersions(b, a))).toEqual(versions);
    }
    for (const release of releases) {
      expect(release.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(release.notes.every((note) => note.trim().length > 0)).toBe(true);
    }
  });
});

describe("compareVersions", () => {
  it("compares numerically", () => {
    expect(compareVersions("1.0.10", "1.0.9")).toBeGreaterThan(0);
    expect(compareVersions("1.2.0", "1.10.0")).toBeLessThan(0);
    expect(compareVersions("2.0.0", "2.0.0")).toBe(0);
  });
});

describe("what to post", () => {
  it("formats a version with its date and notes", () => {
    expect(formatRelease(web("1.0.3"))).toBe("**YanLearn website 1.0.3** · December 1, 2026\n- Change in 1.0.3.");
  });

  it("reads the versions already in the channel, old commit posts ignored", () => {
    const seen = announcedReleases([
      { content: "**YanLearn website 1.0.3** · December 1, 2026\n- x" },
      { content: "**Commit #900:** `abcdef1` by Someone\nfix" },
      { content: "**YanLearn app 1.0.0** · December 5, 2026\n- y" },
    ]);
    expect([...seen].sort()).toEqual(["app 1.0.0", "website 1.0.3"]);
  });

  it("starts a fresh channel at each product's newest version, not its history", () => {
    const pending = releasesToAnnounce([web("1.0.3"), web("1.0.2"), web("1.0.1"), app("1.0.0")], new Set());
    expect(pending.map((release) => `${release.product} ${release.version}`)).toEqual(["website 1.0.3", "app 1.0.0"]);
  });

  it("posts every newer version once, oldest first, and never an older one again", () => {
    const pending = releasesToAnnounce([web("1.0.5", "2026-12-03"), web("1.0.4", "2026-12-02"), web("1.0.3"), web("1.0.2")], new Set(["website 1.0.3"]));
    expect(pending.map((release) => release.version)).toEqual(["1.0.4", "1.0.5"]);
    expect(releasesToAnnounce([web("1.0.3"), web("1.0.2")], new Set(["website 1.0.3"]))).toEqual([]);
  });
});

describe("runReleaseAnnouncements", () => {
  let posts: { content: string; allowed_mentions: { parse: string[] } }[];
  let messages: { content: string }[];
  let failSends: boolean;

  beforeEach(() => {
    vi.stubEnv("DISCORD_BOT_TOKEN", "test-token");
    vi.stubEnv("DISCORD_GUILD_ID", "guild");
    vi.stubEnv("DISCORD_UPDATES_CHANNEL_NAME", "");
    posts = [];
    messages = [{ content: "**YanLearn website 1.0.2** · December 1, 2026\n- old" }];
    failSends = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith("/guilds/guild/channels")) return Response.json([{ id: "u", name: "updates", type: 0 }]);
        if (url.includes("/channels/u/messages")) {
          if (init?.method === "POST") {
            if (failSends) return new Response(null, { status: 403 });
            const body = JSON.parse(String(init.body));
            posts.push(body);
            messages.unshift({ content: body.content });
            return Response.json({ id: "m" });
          }
          return Response.json(messages);
        }
        throw new Error(`Unexpected request ${url}`);
      })
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("posts the new versions in #updates without pinging anyone, then nothing on the next run", async () => {
    const releases = [web("1.0.4", "2026-12-02"), web("1.0.3"), web("1.0.2")];
    const first = await runReleaseAnnouncements(releases);
    expect(first).toMatchObject({ success: true, processed: 2 });
    expect(posts.map((post) => post.content.split("\n")[0])).toEqual([
      "**YanLearn website 1.0.3** · December 1, 2026",
      "**YanLearn website 1.0.4** · December 2, 2026",
    ]);
    expect(posts.every((post) => post.allowed_mentions.parse.length === 0)).toBe(true);
    expect(await runReleaseAnnouncements(releases)).toMatchObject({ success: true, processed: 0 });
  });

  it("stops at a failed post and reports it", async () => {
    failSends = true;
    const result = await runReleaseAnnouncements([web("1.0.4", "2026-12-02"), web("1.0.3"), web("1.0.2")]);
    expect(result.success).toBe(false);
    expect(result.processed).toBe(0);
    expect(result.errors).toHaveLength(1);
  });

  it("does nothing without Discord settings", async () => {
    vi.stubEnv("DISCORD_BOT_TOKEN", "");
    expect(await runReleaseAnnouncements([web("1.0.3")])).toMatchObject({ skippedReason: "Discord credentials missing" });
  });
});
