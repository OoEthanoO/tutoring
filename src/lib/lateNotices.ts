/**
 * Late notices (December 2026). A tutor who tells management about a cancelled
 * class less than 24 hours before it starts gets a late notice; management records
 * it in Manage accounts, since the site cannot see when the tutor got in touch.
 * Five late notices make a strike, and the count starts again. Not telling
 * management at all is still a strike on its own (the handbook's Strike system).
 * The count goes back to 0 after 3 months without a new late notice, like a
 * first strike (discordSync.ts runs both decays).
 */

export const lateNoticesPerStrike = 5;

export type LateNoticeState = { lateNoticeCount: number; strikeCount: number };

export type LateNoticeChange = {
  lateNoticeCount: number;
  lastLateNoticeAt: string | null;
  strikeCount: number;
  /** The late notice just recorded was the fifth, so it became a strike. */
  struck: boolean;
};

export const addLateNotice = (state: LateNoticeState, now: Date): LateNoticeChange => {
  const count = Math.max(0, state.lateNoticeCount) + 1;
  if (count >= lateNoticesPerStrike) {
    return { lateNoticeCount: 0, lastLateNoticeAt: null, strikeCount: Math.max(0, state.strikeCount) + 1, struck: true };
  }
  return { lateNoticeCount: count, lastLateNoticeAt: now.toISOString(), strikeCount: state.strikeCount, struck: false };
};

/** Takes back one recorded by mistake; never below 0, and never undoes a strike. */
export const removeLateNotice = (state: LateNoticeState): Pick<LateNoticeChange, "lateNoticeCount"> => ({
  lateNoticeCount: Math.max(0, state.lateNoticeCount - 1),
});

/** A count whose latest late notice is at or before this moment goes back to 0. */
export const lateNoticeDecayCutoff = (now: Date): Date => {
  const cutoff = new Date(now);
  cutoff.setMonth(cutoff.getMonth() - 3);
  return cutoff;
};

/** YanBot's post in the executives channel; `who` is a mention or a bold name. */
export const lateNoticeAnnouncement = (who: string, change: LateNoticeChange): string =>
  change.struck
    ? [
        `${who} You have been given a strike for **${lateNoticesPerStrike} late notices**: telling management about a cancelled class less than 24 hours before it starts. You now have **${change.strikeCount} ${change.strikeCount === 1 ? "strike" : "strikes"}**.`,
        "**Two strikes means permanent removal from the organization.** If you believe this is a mistake, contact a founder.",
      ].join("\n")
    : [
        `${who} A late notice has been recorded: you told management about a cancelled class less than 24 hours before it started. You now have **${change.lateNoticeCount} of ${lateNoticesPerStrike}**; the ${lateNoticesPerStrike === 5 ? "fifth" : `${lateNoticesPerStrike}th`} becomes a strike.`,
        "Late notices go back to 0 after 3 months without a new one. Please tell management at least 24 hours before a class you cannot teach.",
      ].join("\n");
