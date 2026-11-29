/**
 * Where a course's classes meet: in Discord voice channels (the legacy method)
 * or in the website's own class room. Pure rules; the media server side is in
 * meetConfig.ts and meetServer.ts.
 */

export type MeetingMethod = "discord" | "web";

/** Anything that is not exactly "web" is the legacy method. */
export const readMeetingMethod = (value: unknown): MeetingMethod => (value === "web" ? "web" : "discord");

export const usesWebMeetings = (course: { meeting_method?: unknown } | null | undefined): boolean =>
  readMeetingMethod(course?.meeting_method) === "web";

/**
 * The method a course created now gets. Website meetings need the media
 * server, so until it is configured new courses stay on Discord.
 */
export const meetingMethodForNewCourse = (webMeetingsConfigured: boolean): MeetingMethod =>
  webMeetingsConfigured ? "web" : "discord";

/**
 * Discord is retired for students once no upcoming class uses it. Deliberately
 * hard to reach by accident, because acting on it removes every student from
 * the server: management must have allowed it (until the YanLearn app exists,
 * Discord is where students and tutors reach each other quickly), website meetings must be configured, at least one course must
 * already meet on the website, and the count of upcoming Discord classes must
 * be a real zero (a failed query passes null and never retires anything).
 */
export const discordIsRetired = ({
  retirementAllowed,
  webMeetingsConfigured,
  webCourseCount,
  upcomingDiscordClassCount,
}: {
  /** Management has switched retirement on (Site Settings). Off by default. */
  retirementAllowed: boolean;
  webMeetingsConfigured: boolean;
  webCourseCount: number | null;
  upcomingDiscordClassCount: number | null;
}): boolean =>
  retirementAllowed === true &&
  webMeetingsConfigured &&
  typeof webCourseCount === "number" &&
  webCourseCount > 0 &&
  upcomingDiscordClassCount === 0;

/**
 * A course moved to the website keeps its Discord channel and role this long,
 * so its tutor can tell the students where the class now meets before the
 * channel goes. The channel gets a notice with the date when the move happens.
 */
export const discordChannelGraceMs = 7 * 24 * 60 * 60 * 1000;

/** When a moved course's Discord channel is removed, or null if it was never moved. */
export const discordChannelRemovalMs = (course: { meeting_method_changed_at?: unknown } | null | undefined): number | null => {
  const changedAt = course?.meeting_method_changed_at;
  if (typeof changedAt !== "string" || !changedAt) return null;
  const changedMs = new Date(changedAt).getTime();
  return Number.isFinite(changedMs) ? changedMs + discordChannelGraceMs : null;
};

/** A website course that was moved from Discord less than the grace period ago. */
export const inDiscordChannelGrace = (
  course: { meeting_method?: unknown; meeting_method_changed_at?: unknown } | null | undefined,
  nowMs: number
): boolean => {
  if (!usesWebMeetings(course)) return false;
  const removalMs = discordChannelRemovalMs(course);
  return removalMs !== null && nowMs < removalMs;
};

/**
 * The line added to a tutor's class reminder (executives channel) when the
 * course still meets on Discord: an invitation to try the website's class
 * rooms. Only on the 24-hour and 1-hour reminders, so it isn't repeated five
 * times a class or sent when the tutor needs to act; never for a course
 * already on the website, and never for founder-taught classes (November 2026).
 */
export const webMeetingsInviteLine = ({
  isWebClass,
  founderTaught,
  reminderType,
}: {
  isWebClass: boolean;
  founderTaught: boolean;
  reminderType: string;
}): string =>
  !isWebClass && !founderTaught && (reminderType === "twenty_four_hours" || reminderType === "one_hour")
    ? "Want to try YanLearn's new website class rooms instead of Discord (camera, screen share with sound, whiteboard, breakout rooms and automatic recordings)? Let Ethan know and he'll move your course over."
    : "";
