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
 * the server: website meetings must be configured, at least one course must
 * already meet on the website, and the count of upcoming Discord classes must
 * be a real zero (a failed query passes null and never retires anything).
 */
export const discordIsRetired = ({
  webMeetingsConfigured,
  webCourseCount,
  upcomingDiscordClassCount,
}: {
  webMeetingsConfigured: boolean;
  webCourseCount: number | null;
  upcomingDiscordClassCount: number | null;
}): boolean =>
  webMeetingsConfigured &&
  typeof webCourseCount === "number" &&
  webCourseCount > 0 &&
  upcomingDiscordClassCount === 0;
