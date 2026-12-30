import { settleTutorChatStrikes } from "@/lib/tutorChatPolicy";
import { NextResponse, type NextRequest } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  fetchDiscordGuildMembersWithRoles,
  runDiscordSync,
  type DiscordSyncResult,
} from "@/lib/discordSync";
import {
  classOnSchoolhouse,
  classUsesDiscordVoiceSystem,
  buildLiveVoicePermissionOverwrites,
  decideLiveChannelCleanup,
  liveChannelEndMs,
  observeLiveChannelPresence,
  normalizeVoiceChannelName,
} from "@/lib/discordLiveChannels";
import { deleteEmptyLiveCategories, deleteFinishedLiveChannel } from "@/lib/liveChannelCleanup";
import { formatDiscordTimestampWithRelative } from "@/lib/discordTimestamp";
import {
  buildScheduleSnapshot,
  diffSchedules,
  formatScheduleChangeLines,
  hasSettled,
  parseScheduleSnapshot,
  schedulesMatch,
} from "@/lib/courseScheduleDigest";
import {
  floorToMinuteBoundary,
  formatOrdinalClass,
  getReminderWindow,
  reminderTargets,
  type ReminderType,
} from "@/lib/reminderSchedule";
import { runGithubSync, type GithubSyncResult } from "@/lib/githubSync";
import { fetchFundraisingRaisedAmount } from "@/lib/fundraising";
import {
  isFounder as isFounderRole,
  resolveRoleByEmail,
  resolveUserRole,
  type UserRole,
} from "@/lib/roles";
import { deleteZoomMeeting } from "@/lib/zoom";
import { classDurationMinutes, classEndDate, classEndMs } from "@/lib/classTiming";
import {
  shouldWarnStudentsNotJoined,
  shouldWarnTutorLeftEarly,
  studentsExpectedJoinBeforeStartMs,
  studentsNotJoinedReminderType,
  tutorExpectedJoinBeforeStartMs,
  tutorIdealJoinBeforeStartMs,
  tutorJoinWarning,
  tutorLeftEarlyReminderType,
  tutorNotJoinedReminderType,
  tutorPresenceRequiredUntilBeforeEndMs,
  tutorStillNotJoinedReminderType,
  tutorStrikeDeadlineAfterStartMs,
} from "@/lib/tutorPresence";
import { managementChannelName, sendBccEmail } from "@/lib/notificationsServer";
import { deliverEmail, isEmailConfigured, MISSING_EMAIL_CONFIG } from "@/lib/mailer";
import { sendFeedbackInvites, type FeedbackInviteResult } from "@/lib/courseFeedbackServer";
import { runScheduleReports, type ScheduleReportResult } from "@/lib/scheduleReportServer";
import { demoteExpiredPendingExecutives, type PendingDemotionResult } from "@/lib/pendingExecutivesServer";
import { expireClassRecordings, type RecordingExpiryResult } from "@/lib/recordings";
import { recorderDiagnosticsRetentionMs } from "@/lib/recorderDiagnostics";
import {
  retryPendingRecordingAnnouncements,
  type RecordingAnnouncementRetryResult,
} from "@/lib/recordingAnnouncements";
import { recorderNotOpenReminderType, recorderRequiredOpenBeforeStartMs, shouldWarnRecorderNotOpen } from "@/lib/recorderPolicy";
import { classCallChannelIds, isInClassCall } from "@/lib/breakoutRooms";
import { usesWebMeetings, webMeetingsInviteLine } from "@/lib/meetingMethod";
import { postSystemChatMessage } from "@/lib/courseChatServer";
import { discordRetiredAt, readDiscordRetirement } from "@/lib/discordRetirement";
import { isUnlistedCourse } from "@/lib/unlistedCourses";
import { trialGuestsForClass, trialStatus, type ClassTrial } from "@/lib/classTrials";
import { loadClassTrials } from "@/lib/classTrialsServer";
import { prepareZenVoice, syncZenMode, ZenBusyError } from "@/lib/zenModeServer";
import {
  deleteBreakoutRoomsForLiveChannel,
  loadBreakoutChannelIdsByLiveChannelId,
  loadBreakoutChannelIdsByClassId,
  sweepOrphanBreakoutRooms,
} from "@/lib/breakoutRoomsServer";

const supabaseUrl = process.env.SUPABASE_URL ?? "";
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
const cronSecret = process.env.CRON_SECRET ?? "";
const discordBotToken = process.env.DISCORD_BOT_TOKEN ?? "";
const discordGuildId = process.env.DISCORD_GUILD_ID ?? "";
const discordApiBase = "https://discord.com/api/v10";
const courseTopicPrefix = "yanlearn-course-id:";
const discordTextChannelType = 0;
const discordVoiceChannelType = 2;
const discordCategoryChannelType = 4;
const defaultExecutivesChannelName = "executives";
const defaultTextCategoryName = "Text";
const defaultLiveCategoryName = "Live";
const torontoTimeZone = "America/Toronto";
const defaultZoomId = "822 9677 5321";
const defaultZoomPassword = "youth";

type CourseRow = {
  id: string;
  title: string;
  short_name?: string | null;
  created_by?: string | null;
  created_by_name?: string | null;
  created_by_email?: string | null;
  first_class_date?: string | null;
  /** "web": the classes meet on the website, never in Discord voice. */
  meeting_method?: string | null;
  unlisted?: boolean | null;
};

type ClassRow = {
  id: string;
  title: string;
  starts_at: string;
  duration_hours: number | string;
  course_id: string;
  course: CourseRow | CourseRow[] | null;
};

/** An unlisted course (the App Store review demo) gets no reminders or follow-ups (src/lib/unlistedCourses.ts). */
const isUnlistedClass = (classRow: ClassRow): boolean => {
  const course = Array.isArray(classRow.course) ? classRow.course[0] : classRow.course;
  return Boolean(course && isUnlistedCourse(course));
};

type CandidateReminder = {
  reminderType: ReminderType;
  reminderLabel: string;
  classRow: ClassRow;
};

type DiscordPermissionOverwrite = {
  id: string;
  type: 0 | 1;
  allow: string;
  deny: string;
};

type DiscordGuildChannel = {
  id: string;
  name: string;
  type: number;
  position?: number;
  parent_id?: string | null;
  topic?: string | null;
  permission_overwrites?: DiscordPermissionOverwrite[];
};

type DiscordRole = {
  id: string;
  name: string;
};

type DiscordCurrentUser = {
  id: string;
};

type DiscordCourseReminderTarget = {
  channelId: string;
  roleId: string;
};

// Whether any of a course's classes has not finished yet — i.e. the course is
// still running and its students still care about its schedule.
const courseHasFutureClass = (
  classRows: { starts_at: string; duration_hours?: number | string | null }[],
  nowMs: number
) =>
  classRows.some((classRow) => {
    const startsMs = new Date(classRow.starts_at).getTime();
    if (Number.isNaN(startsMs)) {
      return false;
    }
    return classEndMs(startsMs, classRow.duration_hours) > nowMs;
  });

const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const escapeDiscordText = (value: string) => value.replaceAll("@", "@\u200b");

const readCourse = (value: ClassRow["course"]): CourseRow | null => {
  if (Array.isArray(value)) {
    return value[0] ?? null;
  }
  return value ?? null;
};

/**
 * Build a map of course IDs to their first class date
 */
const buildFirstClassDateMap = async (
  adminClient: SupabaseClient,
  courseIds: string[]
): Promise<Map<string, Date>> => {
  const map = new Map<string, Date>();
  
  if (courseIds.length === 0) {
    return map;
  }

  const { data: classes } = await adminClient
    .from("course_classes")
    .select("course_id, starts_at")
    .in("course_id", courseIds)
    .order("starts_at", { ascending: true });

  if (classes) {
    for (const cls of classes) {
      if (!map.has(cls.course_id)) {
        map.set(cls.course_id, new Date(cls.starts_at));
      }
    }
  }

  return map;
};

const formatTorontoDateTime = (value: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: torontoTimeZone,
    weekday: "short",
    month: "short",
    day: "2-digit",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(value));

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

const readCourseIdFromTopic = (topic?: string | null) => {
  const value = String(topic ?? "").trim();
  if (!value.startsWith(courseTopicPrefix)) {
    return "";
  }
  const content = value.slice(courseTopicPrefix.length).trim();
  const [id] = content.split("|");
  return id ?? "";
};

const baseRoleNames = new Set([
  "Student",
  "Executive",
  "Pending",
  "CEO",
  "CEO Shadow",
  "COO Shadow",
  "COO",
  "Chief Executive",
  "Founder",
  "Strike",
]);

const getCourseRoleIdsFromOverwrites = (
  channel: DiscordGuildChannel,
  guildId: string,
  guildRoles: { id: string; name: string }[]
) => {
  const roleById = new Map(guildRoles.map((r) => [r.id, r]));
  return (channel.permission_overwrites ?? [])
    .filter((overwrite) => {
      if (overwrite.type !== 0 || overwrite.id === guildId) {
        return false;
      }
      const role = roleById.get(overwrite.id);
      if (!role) {
        return false;
      }
      return !baseRoleNames.has(role.name);
    })
    .map((overwrite) => overwrite.id)
    .sort((left, right) => left.localeCompare(right));
};

const buildDiscordCourseTargetMap = (
  channels: DiscordGuildChannel[],
  guildId: string,
  guildRoles: { id: string; name: string }[]
) => {
  const map = new Map<string, DiscordCourseReminderTarget>();

  for (const channel of channels) {
    if (channel.type !== discordTextChannelType) {
      continue;
    }

    const courseId = readCourseIdFromTopic(channel.topic);
    if (!courseId) {
      continue;
    }

    const roleId = getCourseRoleIdsFromOverwrites(channel, guildId, guildRoles)[0];
    if (!roleId) {
      continue;
    }

    const current = map.get(courseId);
    if (!current || channel.id.localeCompare(current.channelId) < 0) {
      map.set(courseId, { channelId: channel.id, roleId });
    }
  }

  return map;
};

const requestDiscord = async <T>({
  method,
  path,
  body,
}: {
  method: string;
  path: string;
  body?: unknown;
}) => {
  if (!discordBotToken) {
    throw new Error("Missing DISCORD_BOT_TOKEN.");
  }

  const url = `${discordApiBase}${path}`;
  const maxAttempts = 6;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bot ${discordBotToken}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    const textPayload = await response.text().catch(() => "");
    let jsonPayload: Record<string, unknown> | null = null;
    if (textPayload) {
      try {
        jsonPayload = JSON.parse(textPayload) as Record<string, unknown>;
      } catch {
        jsonPayload = null;
      }
    }

    if (response.status === 429 && attempt < maxAttempts) {
      const retryAfterFromBody = Number(jsonPayload?.retry_after);
      const retryAfterHeader = Number(response.headers.get("retry-after"));
      const retryAfterMs = Number.isFinite(retryAfterFromBody)
        ? Math.ceil(retryAfterFromBody * 1000)
        : Number.isFinite(retryAfterHeader)
          ? Math.ceil(retryAfterHeader * 1000)
          : 500 * 2 ** (attempt - 1);
      await sleep(Math.max(100, retryAfterMs));
      continue;
    }

    if (!response.ok) {
      const errorMessage =
        (jsonPayload?.message as string | undefined)?.trim() ||
        textPayload.trim() ||
        `Discord API error (${response.status}).`;
      throw new Error(errorMessage);
    }

    if (response.status === 204 || !textPayload) {
      return undefined as T;
    }

    return jsonPayload as T;
  }

  throw new Error("Discord API request retry attempts exceeded.");
};

const listDiscordGuildChannels = async (guildId: string) =>
  requestDiscord<DiscordGuildChannel[]>({
    method: "GET",
    path: `/guilds/${guildId}/channels`,
  });

const listDiscordGuildRoles = async (guildId: string) =>
  requestDiscord<DiscordRole[]>({
    method: "GET",
    path: `/guilds/${guildId}/roles`,
  });

const sendDiscordChannelMessage = async (channelId: string, content: string) =>
  requestDiscord<void>({
    method: "POST",
    path: `/channels/${channelId}/messages`,
    body: {
      content,
      allowed_mentions: { parse: [], roles: [], users: [] },
    },
  });

const sendDiscordCourseReminderMessage = async (
  channelId: string,
  roleId: string,
  content: string
) =>
  requestDiscord<void>({
    method: "POST",
    path: `/channels/${channelId}/messages`,
    body: {
      content,
      allowed_mentions: {
        parse: [],
        roles: [roleId],
        users: [],
      },
    },
  });

const sendDiscordUserMentionMessage = async (
  channelId: string,
  userId: string,
  content: string
) =>
  requestDiscord<void>({
    method: "POST",
    path: `/channels/${channelId}/messages`,
    body: {
      content,
      allowed_mentions: {
        parse: [],
        roles: [],
        users: [userId],
      },
    },
  });

const createDiscordGuildChannel = async (
  guildId: string,
  payload: Record<string, unknown>
) =>
  requestDiscord<DiscordGuildChannel>({
    method: "POST",
    path: `/guilds/${guildId}/channels`,
    body: payload,
  });

const updateDiscordChannel = async (
  channelId: string,
  payload: Record<string, unknown>
) =>
  requestDiscord<DiscordGuildChannel>({
    method: "PATCH",
    path: `/channels/${channelId}`,
    body: payload,
  });

const deleteDiscordChannel = async (channelId: string) =>
  requestDiscord<void>({
    method: "DELETE",
    path: `/channels/${channelId}`,
  });

const reorderDiscordChannels = async (
  guildId: string,
  positions: { id: string; position: number }[]
) =>
  requestDiscord<void>({
    method: "PATCH",
    path: `/guilds/${guildId}/channels`,
    body: positions,
  });

const getDiscordCurrentUser = async () =>
  requestDiscord<DiscordCurrentUser>({
    method: "GET",
    path: `/users/@me`,
  });

const getDiscordUserVoiceChannelId = async (
  guildId: string,
  userId: string
): Promise<string | null> => {
  try {
    const voiceState = await requestDiscord<{ channel_id?: string | null }>({
      method: "GET",
      path: `/guilds/${guildId}/voice-states/${userId}`,
    });
    return String(voiceState?.channel_id ?? "").trim() || null;
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.toLowerCase().includes("unknown voice state")) {
      return null;
    }
    throw error;
  }
};

// Throws on failure: the reminder loop records the reason per recipient.
const sendEmail = async (to: string, subject: string, html: string) => {
  const result = await deliverEmail({ to, subject, html });
  if (!result.ok) {
    throw new Error(result.error || "Failed to send email.");
  }
};

const runAutoCloseMeetings = async (
  adminClient: SupabaseClient
): Promise<{ closedCount: number; errors: string[] }> => {
  const errors: string[] = [];
  const now = new Date();
  let closedCount = 0;

  const { data: activeSessions, error: sessionsError } = await adminClient
    .from("zoom_meeting_sessions")
    .select(
      `
      id,
      course_class_id,
      zoom_meeting_id,
      course_class:course_classes(starts_at, duration_hours)
    `
    )
    .is("ended_at", null);

  if (sessionsError) {
    return {
      closedCount,
      errors: [`Failed to load meetings for auto-close: ${sessionsError.message}`],
    };
  }

  for (const session of activeSessions ?? []) {
    const courseClass = Array.isArray(session.course_class)
      ? session.course_class[0]
      : session.course_class;

    if (!courseClass) {
      continue;
    }

    const startsAt = new Date(String(courseClass.starts_at));
    const endsAt = classEndDate(startsAt, courseClass.duration_hours);

    if (now <= endsAt) {
      continue;
    }

    try {
      await deleteZoomMeeting(String(session.zoom_meeting_id));
    } catch (error) {
      errors.push(
        `Failed to delete Zoom meeting ${String(session.zoom_meeting_id)}: ${
          error instanceof Error ? error.message : "Unknown Zoom delete error"
        }`
      );
    }

    const endedAt = now.toISOString();
    const { error: markEndedError } = await adminClient
      .from("zoom_meeting_sessions")
      .update({ ended_at: endedAt })
      .eq("id", String(session.id));

    if (markEndedError) {
      errors.push(
        `Failed to mark meeting session ended (${String(session.id)}): ${
          markEndedError.message
        }`
      );
      continue;
    }

    const { error: clearClassError } = await adminClient
      .from("course_classes")
      .update({
        zoom_meeting_id: null,
        zoom_start_url: null,
        zoom_join_url: null,
      })
      .eq("id", String(session.course_class_id));

    if (clearClassError) {
      errors.push(
        `Failed to clear class Zoom fields (${String(session.course_class_id)}): ${
          clearClassError.message
        }`
      );
      continue;
    }

    closedCount += 1;
  }

  return { closedCount, errors };
};


export async function POST(request: NextRequest) {
  if (!cronSecret) {
    return NextResponse.json(
      { error: "Missing CRON_SECRET." },
      { status: 500 }
    );
  }

  const authHeader = request.headers.get("authorization") ?? "";
  const bearerToken = authHeader.startsWith("Bearer ")
    ? authHeader.slice("Bearer ".length).trim()
    : "";
  const headerSecret = request.headers.get("x-cron-secret")?.trim() ?? "";
  const providedSecret = bearerToken || headerSecret;

  if (!providedSecret || providedSecret !== cronSecret) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  if (!supabaseUrl || !serviceRoleKey) {
    return NextResponse.json(
      { error: "Missing Supabase server configuration." },
      { status: 500 }
    );
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  // Do not rebuild access from a partial guest list during a database outage.
  let trialGuests: ClassTrial[];
  try {
    trialGuests = await loadClassTrials(adminClient);
  } catch {
    return NextResponse.json({ error: "Could not load trial-class access. No Discord access changes were made." }, { status: 503 });
  }
  const tutorChatHalfStrikes = await settleTutorChatStrikes(adminClient).catch(() => {
    console.error("Tutor chat policy settlement failed; will retry on the next scheduled run.");
    return null;
  });
  const autoCloseResult = await runAutoCloseMeetings(adminClient);

  let discordSync: DiscordSyncResult;
  try {
    discordSync = await runDiscordSync({ adminClient });
  } catch (error) {
    discordSync = {
      enabled: true,
      skippedReason: null,
      kickedMemberCount: 0,
      createdCategoryCount: 0,
      createdRoleCount: 0,
      createdCourseRoleCount: 0,
      baseRoleAddedCount: 0,
      baseRoleRemovedCount: 0,
      courseRoleAddedCount: 0,
      courseRoleRemovedCount: 0,
      createdChannelCount: 0,
      updatedChannelCount: 0,
      deletedChannelCount: 0,
      deletedCourseRoleCount: 0,
      updatedMemberNickCount: 0,
      updatedDiscordUsernameCount: 0,
      errors: [
        error instanceof Error
          ? error.message
          : "Unknown Discord sync failure.",
      ],
    };
  }

  const emailRemindersEnabled = isEmailConfigured();
  const reminderSkippedReason = emailRemindersEnabled ? null : MISSING_EMAIL_CONFIG;

  const discordRemindersEnabled = Boolean(discordBotToken && discordGuildId);
  let discordReminderSkippedReason: string | null = null;
  let discordCourseTargetByCourseId = new Map<string, DiscordCourseReminderTarget>();
  let guildChannels: DiscordGuildChannel[] = [];
  let guildRoles: DiscordRole[] = [];
  let botUserId: string | null = null;

  const executivesChannelName =
    String(process.env.DISCORD_EXECUTIVES_ONLY_CHANNEL_NAME ?? "").trim() ||
    defaultExecutivesChannelName;
  let executivesChannelId: string | null = null;
  let managementChannelId: string | null = null;
  let founderRoleId: string | null = null;
  let ceoRoleId: string | null = null;
  let cooRoleId: string | null = null;
  let shadowRoleIds: string[] = [];

  if (!discordRemindersEnabled) {
    discordReminderSkippedReason =
      "Missing DISCORD_BOT_TOKEN or DISCORD_GUILD_ID.";
  } else {
    try {
      guildChannels = await listDiscordGuildChannels(discordGuildId);
      guildRoles = await listDiscordGuildRoles(discordGuildId);
      const botUser = await getDiscordCurrentUser();
      botUserId = botUser.id;
      discordCourseTargetByCourseId = buildDiscordCourseTargetMap(
        guildChannels,
        discordGuildId,
        guildRoles
      );
      const execChannel = guildChannels.find(
        (ch) => ch.type === discordTextChannelType && ch.name === executivesChannelName
      );
      executivesChannelId = execChannel?.id ?? null;
      const managementChannel = guildChannels.find(
        (ch) => ch.type === discordTextChannelType && ch.name === managementChannelName()
      );
      managementChannelId = managementChannel?.id ?? null;
      const founderRole = guildRoles.find((r) => r.name === "Founder");
      founderRoleId = founderRole?.id ?? null;
      const ceoRole = guildRoles.find((r) => r.name === "CEO");
      ceoRoleId = ceoRole?.id ?? null;
      const cooRole = guildRoles.find((r) => r.name === "COO");
      cooRoleId = cooRole?.id ?? null;
      shadowRoleIds = guildRoles.filter((r) => r.name === "CEO Shadow" || r.name === "COO Shadow").map((r) => r.id);
    } catch (error) {
      discordReminderSkippedReason =
        error instanceof Error
          ? `Failed to load Discord channels: ${error.message}`
          : "Failed to load Discord channels.";
    }
  }

  // Persist a compact Discord sync health snapshot for the admin panel — the
  // cron response body is not surfaced anywhere. Best-effort: this must never
  // break the reminder run (it also no-ops until the discord_sync_status
  // migration is applied).
  try {
    const syncOk =
      discordSync.errors.length === 0 && discordSync.skippedReason === null;

    await adminClient
      .from("site_settings")
      .update({
        discord_sync_status: {
          ran_at: new Date().toISOString(),
          ok: syncOk,
          skipped_reason: discordSync.skippedReason,
          error_count: discordSync.errors.length,
          errors: discordSync.errors.slice(0, 10),
          kicked_member_count: discordSync.kickedMemberCount,
        },
      })
      .eq("id", true);
  } catch {
    // Sync health reporting is best-effort only.
  }

  // Discord's retirement for students: the first time no upcoming class uses
  // Discord any more (discordRetirement.ts), the moment is written to
  // site_settings.discord_retired_at. From then on the website stops offering
  // "Connect Discord" to students, and the next tick's Discord sync removes
  // them from the server (the sync wants both this timestamp and a retirement
  // that is still true when it runs, so two ticks have to agree).
  // The timestamp is never cleared here. If a Discord class is scheduled again
  // later, the sync sees "not retired" and goes back to keeping students and
  // granting course roles, while the timestamp stays as the record of the
  // first retirement; the trio clears it by hand if students should be asked
  // to connect Discord again.
  const discordRetirement: { retired: boolean; retiredAt: string | null; error: string | null } = {
    retired: false,
    retiredAt: null,
    error: null,
  };
  try {
    discordRetirement.retired = await readDiscordRetirement(adminClient);
    discordRetirement.retiredAt = await discordRetiredAt(adminClient);
    if (discordRetirement.retired && !discordRetirement.retiredAt) {
      const retiredAt = new Date().toISOString();
      const { error: retireError } = await adminClient
        .from("site_settings")
        .update({ discord_retired_at: retiredAt })
        .eq("id", true)
        .is("discord_retired_at", null);
      if (retireError) {
        discordRetirement.error = retireError.message;
      } else {
        discordRetirement.retiredAt = retiredAt;
      }
    }
  } catch (error) {
    discordRetirement.error = error instanceof Error ? error.message : "Unknown error.";
  }

  const base = floorToMinuteBoundary(new Date());
  let candidates: CandidateReminder[] = [];

  for (const target of reminderTargets) {
    const { windowStart, windowEnd } = getReminderWindow(base, target);

    const { data: classes, error: classError } = await adminClient
      .from("course_classes")
      .select(
        "id, title, starts_at, duration_hours, course_id, course:courses!inner(id, title, short_name, created_by, created_by_name, created_by_email, meeting_method, unlisted)"
      )
      .is("courses.deleted_at", null)
      .gte("starts_at", windowStart.toISOString())
      .lt("starts_at", windowEnd.toISOString());

    if (classError) {
      return NextResponse.json(
        {
          error: classError.message ?? "Failed to load classes.",
          discordSync,
        },
        { status: 500 }
      );
    }

    for (const classRow of (classes ?? []) as ClassRow[]) {
      if (isUnlistedClass(classRow)) continue;
      const course = readCourse(classRow.course);
      if (course && !course.created_by_name && !course.created_by_email) {
        continue;
      }
      candidates.push({
        reminderType: target.type,
        reminderLabel: target.label,
        classRow,
      });
    }
  }

  // Deduplicate reminders using logs to prevent multiple sends during the drift window
  const candidateClassIdsForLogs = Array.from(
    new Set(candidates.map((c) => c.classRow.id))
  );
  if (candidateClassIdsForLogs.length > 0) {
    const { data: existingLogs } = await adminClient
      .from("class_reminder_logs")
      .select("class_id, reminder_type")
      .in("class_id", candidateClassIdsForLogs);

    if (existingLogs) {
      const logSet = new Set(
        existingLogs.map((l) => `${l.class_id}:${l.reminder_type}`)
      );
      candidates = candidates.filter(
        (c) => !logSet.has(`${c.classRow.id}:${c.reminderType}`)
      );
    }
  }

  const liveRecoveryNow = floorToMinuteBoundary(new Date());
  const liveRecoverySearchStart = new Date(liveRecoveryNow.getTime() - 8 * 60 * 60 * 1000);
  const liveRecoverySearchEnd = new Date(liveRecoveryNow.getTime() + 15 * 60 * 1000);
  const { data: potentialLiveClasses, error: potentialLiveClassesError } = await adminClient
    .from("course_classes")
    .select(
      "id, title, starts_at, duration_hours, course_id, course:courses!inner(id, title, short_name, created_by, created_by_name, created_by_email, meeting_method, unlisted)"
    )
    .is("courses.deleted_at", null)
    .gte("starts_at", liveRecoverySearchStart.toISOString())
    .lt("starts_at", liveRecoverySearchEnd.toISOString())
    .order("starts_at", { ascending: true });

  if (potentialLiveClassesError) {
    return NextResponse.json(
      {
        error: potentialLiveClassesError.message ?? "Failed to load active classes for live channel recovery.",
        discordSync,
      },
      { status: 500 }
    );
  }

  const classesInLiveWindow = ((potentialLiveClasses ?? []) as ClassRow[]).filter((classRow) => {
    if (isUnlistedClass(classRow)) return false;
    const startsAt = new Date(classRow.starts_at);
    const startsMs = startsAt.getTime();
    const endsMs = classEndMs(startsMs, classRow.duration_hours);
    const earlyAccessMs = 15 * 60 * 1000;
    return (
      Number.isFinite(startsMs) &&
      liveRecoveryNow.getTime() >= startsMs - earlyAccessMs &&
      liveRecoveryNow.getTime() <= endsMs
    );
  });

  // Absence follow-ups: classes whose computed end fell 10-60 minutes ago. The
  // 10-minute grace lets the attendance trail and stragglers settle; the 60-minute
  // lookback tolerates cron hiccups; the dedupe log prevents double sends.
  const followUpNowMs = liveRecoveryNow.getTime();
  const followUpEndWindowStartMs = followUpNowMs - 60 * 60 * 1000;
  const followUpEndWindowEndMs = followUpNowMs - 10 * 60 * 1000;

  let recentlyEndedClasses: ClassRow[] = [];
  {
    const { data: potentialEndedClasses, error: endedClassesError } = await adminClient
      .from("course_classes")
      .select(
        "id, title, starts_at, duration_hours, course_id, course:courses!inner(id, title, short_name, created_by, created_by_name, created_by_email, meeting_method, unlisted)"
      )
      .is("courses.deleted_at", null)
      .gte("starts_at", new Date(followUpEndWindowStartMs - 8 * 60 * 60 * 1000).toISOString())
      .lt("starts_at", new Date(followUpEndWindowEndMs).toISOString());

    if (endedClassesError) {
      // Absence follow-ups are best-effort; never fail the whole cron for them.
      console.error("Failed to load ended classes for absence follow-ups:", endedClassesError);
    } else {
      recentlyEndedClasses = ((potentialEndedClasses ?? []) as ClassRow[]).filter((classRow) => {
        if (isUnlistedClass(classRow)) return false;
        const startsMs = new Date(classRow.starts_at).getTime();
        const endsMs = classEndMs(startsMs, classRow.duration_hours);
        return (
          Number.isFinite(startsMs) &&
          endsMs >= followUpEndWindowStartMs &&
          endsMs <= followUpEndWindowEndMs
        );
      });
    }
  }

  // Build first class date map for all courses that might need reminders, live
  // recovery, or absence follow-ups.
  const courseIdsInCandidates = Array.from(
    new Set([
      ...candidates.map((c) => c.classRow.course_id),
      ...classesInLiveWindow.map((classRow) => classRow.course_id),
      ...recentlyEndedClasses.map((classRow) => classRow.course_id),
    ])
  );
  const firstClassDateByCourseId = await buildFirstClassDateMap(
    adminClient,
    courseIdsInCandidates
  );

  const courseIds = Array.from(
    new Set([
      ...candidates.map((item) => item.classRow.course_id),
      ...classesInLiveWindow.map((classRow) => classRow.course_id),
      ...recentlyEndedClasses.map((classRow) => classRow.course_id),
    ])
  );
  const { data: enrollments, error: enrollmentError } = courseIds.length > 0
    ? await adminClient
      .from("course_enrollments")
      .select("course_id, student_id, student_email")
      .in("course_id", courseIds)
    : { data: [], error: null };

  if (enrollmentError) {
    return NextResponse.json(
      {
        error: enrollmentError.message ?? "Failed to load enrollments.",
        discordSync,
      },
      { status: 500 }
    );
  }

  const enrollmentsByCourseId = new Map<string, string[]>();
  const studentIds = new Set<string>();
  for (const enrollment of enrollments ?? []) {
    const courseId = String(enrollment.course_id ?? "").trim();
    if (!courseId) {
      continue;
    }
    const studentId = String(enrollment.student_id ?? "").trim();
    if (studentId) {
      studentIds.add(studentId);
    }
    const email = String(enrollment.student_email ?? "").trim();
    if (!email) {
      continue;
    }
    const current = enrollmentsByCourseId.get(courseId) ?? [];
    current.push(email);
    enrollmentsByCourseId.set(courseId, current);
  }

  const studentEmailById = new Map<string, string>();
  const studentDiscordById = new Map<string, string>();
  const studentNameById = new Map<string, string>();
  if (studentIds.size > 0) {
    const { data: studentRows } = await adminClient
      .from("app_users")
      .select("id, email, full_name, discord_user_id")
      .in("id", Array.from(studentIds));
    for (const student of studentRows ?? []) {
      const studentId = String(student.id ?? "").trim();
      const email = String(student.email ?? "").trim();
      if (studentId && email) {
        studentEmailById.set(studentId, email);
      }
      const fullName = String(student.full_name ?? "").trim();
      if (studentId && fullName) {
        studentNameById.set(studentId, fullName);
      }
      const discordUserId = String(student.discord_user_id ?? "").trim();
      if (studentId && discordUserId) {
        studentDiscordById.set(studentId, discordUserId);
      }
    }

    for (const enrollment of enrollments ?? []) {
      const courseId = String(enrollment.course_id ?? "").trim();
      const studentId = String(enrollment.student_id ?? "").trim();
      if (!courseId || !studentId) {
        continue;
      }
      const canonicalEmail = studentEmailById.get(studentId);
      if (!canonicalEmail) {
        continue;
      }
      const current = enrollmentsByCourseId.get(courseId) ?? [];
      current.push(canonicalEmail);
      enrollmentsByCourseId.set(courseId, current);
    }

  }

  // Per-student enrollment details for absence classification. Built from ALL
  // enrollment rows: rows without an app_users match still land here (as
  // unverifiable, since no Discord link can exist for them).
  type EnrolledStudentDetail = {
    userId: string | null;
    email: string;
    fullName: string;
    discordUserId: string | null;
  };
  const studentDetailByCourseId = new Map<string, EnrolledStudentDetail[]>();
  {
    const seenByCourse = new Map<string, Set<string>>();
    for (const enrollment of enrollments ?? []) {
      const courseId = String(enrollment.course_id ?? "").trim();
      if (!courseId) {
        continue;
      }
      const studentId = String(enrollment.student_id ?? "").trim();
      const email =
        (studentId ? studentEmailById.get(studentId) : undefined) ??
        String(enrollment.student_email ?? "").trim();
      if (!email) {
        continue;
      }
      const dedupeKey = studentId || email.toLowerCase();
      const seen = seenByCourse.get(courseId) ?? new Set<string>();
      if (seen.has(dedupeKey)) {
        continue;
      }
      seen.add(dedupeKey);
      seenByCourse.set(courseId, seen);

      const details = studentDetailByCourseId.get(courseId) ?? [];
      details.push({
        userId: studentId || null,
        email,
        fullName: (studentId ? studentNameById.get(studentId) : undefined) ?? "",
        discordUserId: (studentId ? studentDiscordById.get(studentId) : undefined) ?? null,
      });
      studentDetailByCourseId.set(courseId, details);
    }
  }

  const missingTutorIds = Array.from(
    new Set(
      [
        ...candidates.map((item) => item.classRow),
        ...classesInLiveWindow,
        ...recentlyEndedClasses,
      ]
        .map((classRow) => readCourse(classRow.course))
        .filter(Boolean)
        .filter((course) => !course?.created_by_email && course?.created_by)
        .map((course) => course!.created_by as string)
    )
  );

  const tutorEmailById = new Map<string, string>();
  if (missingTutorIds.length > 0) {
    const { data: tutorRows } = await adminClient
      .from("app_users")
      .select("id, email")
      .in("id", missingTutorIds);
    for (const tutor of tutorRows ?? []) {
      const email = String(tutor.email ?? "").trim();
      if (email) {
        tutorEmailById.set(tutor.id as string, email);
      }
    }
  }

  // Look up tutor Discord IDs for follow-up messages.
  const allTutorIds = Array.from(
    new Set(
      [
        ...candidates.map((item) => item.classRow),
        ...classesInLiveWindow,
        ...recentlyEndedClasses,
      ]
        .map((classRow) => readCourse(classRow.course))
        .filter(Boolean)
        .filter((course) => course?.created_by)
        .map((course) => course!.created_by as string)
    )
  );
  const tutorDiscordIdById = new Map<string, string>();
  const tutorStrikeCountById = new Map<string, number>();
  const tutorRoleById = new Map<string, UserRole>();
  // Tutors who have turned class reminder emails off. Queried on its own rather
  // than joined into the tutor lookup below: if the column is missing the query
  // fails in isolation, leaving this set empty so everyone still gets reminders,
  // instead of taking tutor emails, roles and Discord ids down with it.
  const reminderEmailOptOutTutorIds = new Set<string>();
  const reminderEmailOptOutEmails = new Set<string>();
  if (allTutorIds.length > 0) {
    const { data: tutorDiscordRows } = await adminClient
      .from("app_users")
      .select("id, email, role, discord_user_id, strike_count")
      .in("id", allTutorIds);
    for (const tutor of tutorDiscordRows ?? []) {
      const tutorId = String(tutor.id ?? "").trim();
      const email = String(tutor.email ?? "").trim();
      if (tutorId && email) {
        tutorEmailById.set(tutorId, email);
      }
      if (tutorId) {
        tutorRoleById.set(
          tutorId,
          resolveUserRole(email || tutorEmailById.get(tutorId) || null, String(tutor.role ?? "") || null)
        );
      }
      const discordId = String(tutor.discord_user_id ?? "").trim();
      if (tutorId && discordId) {
        tutorDiscordIdById.set(tutorId, discordId);
      }
      const strikeCount = Number(tutor.strike_count) || 0;
      if (tutorId && strikeCount > 0) {
        tutorStrikeCountById.set(tutorId, strikeCount);
      }
    }

    const { data: reminderPrefRows } = await adminClient
      .from("app_users")
      .select("id, email, class_reminder_emails")
      .in("id", allTutorIds)
      .eq("class_reminder_emails", false);
    for (const row of reminderPrefRows ?? []) {
      const tutorId = String(row.id ?? "").trim();
      const email = String(row.email ?? "").trim().toLowerCase();
      if (tutorId) {
        reminderEmailOptOutTutorIds.add(tutorId);
      }
      if (email) {
        reminderEmailOptOutEmails.add(email);
      }
    }
  }

  // Approved extra Discord accounts (e.g. a tutor's second account for lesson
  // calls) keyed by the owner's main Discord id, so live voice channels can
  // grant them the same access as the tutor. Missing table or query failure
  // degrades to "no extra accounts" rather than blocking reminders.
  const approvedExtraIdsByOwnerDiscordId = new Map<string, string[]>();
  let approvedAccountsLookupFailed = false;
  {
    const { data: approvedRows, error: approvedError } = await adminClient
      .from("approved_discord_accounts")
      .select("discord_user_id, owner_user_id");
    approvedAccountsLookupFailed = Boolean(approvedError);
    const ownerIds = Array.from(
      new Set(
        (approvedRows ?? [])
          .map((row) => String(row.owner_user_id ?? "").trim())
          .filter(Boolean)
      )
    );
    if (ownerIds.length > 0) {
      const { data: ownerRows, error: ownerError } = await adminClient
        .from("app_users")
        .select("id, discord_user_id")
        .in("id", ownerIds);
      approvedAccountsLookupFailed ||= Boolean(ownerError);
      const ownerDiscordIdById = new Map<string, string>();
      for (const owner of ownerRows ?? []) {
        const ownerId = String(owner.id ?? "").trim();
        const ownerDiscordId = String(owner.discord_user_id ?? "").trim();
        if (ownerId && ownerDiscordId) {
          ownerDiscordIdById.set(ownerId, ownerDiscordId);
        }
      }
      for (const row of approvedRows ?? []) {
        if (trialGuests.some(t => t.discord_user_id === row.discord_user_id && ["scheduled", "open"].includes(trialStatus(t, Date.now())))) continue;
        const ownerDiscordId =
          ownerDiscordIdById.get(String(row.owner_user_id ?? "").trim()) ?? "";
        const extraDiscordId = String(row.discord_user_id ?? "").trim();
        if (!ownerDiscordId || !extraDiscordId) {
          continue;
        }
        const extraIds = approvedExtraIdsByOwnerDiscordId.get(ownerDiscordId) ?? [];
        extraIds.push(extraDiscordId);
        approvedExtraIdsByOwnerDiscordId.set(ownerDiscordId, extraIds);
      }
    }
  }

  // Never throws: a Discord failure here must degrade to "no live category"
  // (callers already handle null) rather than aborting the whole tick and
  // dropping every remaining reminder for the minute.
  const ensureLiveCategory = async (): Promise<string | null> => {
    if (!discordRemindersEnabled || discordReminderSkippedReason || !discordGuildId) {
      return null;
    }

    try {
      let liveCategory = guildChannels.find(
        (ch) => ch.type === discordCategoryChannelType && ch.name === defaultLiveCategoryName
      );

      if (!liveCategory) {
        liveCategory = await createDiscordGuildChannel(discordGuildId, {
          name: defaultLiveCategoryName,
          type: discordCategoryChannelType,
        });
        guildChannels.push(liveCategory);
      }

      const textCategory = guildChannels.find(
        (ch) => ch.type === discordCategoryChannelType && ch.name === defaultTextCategoryName
      );

      const topLevelChannels = guildChannels
        .filter((ch) => !ch.parent_id)
        .sort((left, right) => {
          const positionDiff = Number(left.position ?? 0) - Number(right.position ?? 0);
          return positionDiff || left.id.localeCompare(right.id);
        });
      const liveIndex = topLevelChannels.findIndex((ch) => ch.id === liveCategory.id);
      const textIndex = textCategory
        ? topLevelChannels.findIndex((ch) => ch.id === textCategory.id)
        : -1;
      const isLiveDirectlyAboveText = liveIndex >= 0 && textIndex >= 0 && liveIndex + 1 === textIndex;

      if (textCategory && !isLiveDirectlyAboveText) {
        const textPos = Number(textCategory.position ?? 1);
        await reorderDiscordChannels(discordGuildId, [
          { id: liveCategory.id, position: Math.max(0, textPos) },
          { id: textCategory.id, position: Math.max(1, textPos + 1) },
        ]);
        guildChannels = await listDiscordGuildChannels(discordGuildId);
      }

      return liveCategory.id;
    } catch {
      return null;
    }
  };

  const liveChannelCleanupErrors: string[] = [];
  if (discordRemindersEnabled && !discordReminderSkippedReason && discordGuildId) {
    const { data: activeLiveChannels, error: activeLiveChannelsError } = await adminClient
      .from("discord_live_class_channels")
      .select(
        "id, class_id, course_id, discord_channel_id, tutor_discord_user_id, starts_at, ends_at, empty_since, tutor_absent_since, class:course_classes(starts_at, duration_hours)"
      )
      .is("deleted_at", null);
    if (activeLiveChannelsError) liveChannelCleanupErrors.push(activeLiveChannelsError.message);
    // A class is its live channel plus any open breakout rooms: a channel whose
    // students are all in rooms is not empty.
    let breakoutChannelIdsByLiveChannelId: Map<string, string[]> | null = null;
    try {
      breakoutChannelIdsByLiveChannelId = await loadBreakoutChannelIdsByLiveChannelId(
        adminClient, (activeLiveChannels ?? []).map(row => String(row.discord_channel_id))
      );
    } catch (error) { liveChannelCleanupErrors.push(String(error)); }

    // Everyone who could legitimately still be in a live channel. The stored
    // tutor_discord_user_id is only ever the course's primary tutor, so on a
    // co-taught course the person actually running the lesson was invisible to
    // this check and the channel was torn down on top of them.
    const occupantIdsByCourseId = new Map<string, string[]>();
    const tutorDiscordIdsByCourseId = new Map<string, Set<string>>();
    let guildMembersForOccupancy: { id: string; roles: string[] }[] | null = null;
    let tutorRosterFailed = approvedAccountsLookupFailed;
    // Only rows past their scheduled end can be deleted, so a class that is
    // simply in progress costs no extra queries and no extra Discord calls —
    // nothing here runs until there is something that could be cleaned up.
    const rowsPastEnd = (activeLiveChannels ?? []).filter((row) => {
      const endsAtMs = liveChannelEndMs(row);
      return endsAtMs !== null && Date.now() > endsAtMs;
    });
    const courseIdsToResolve = Array.from(
      new Set(rowsPastEnd.map((row) => String(row.course_id ?? "")).filter(Boolean))
    );

    if (rowsPastEnd.length > 0) {
      const { data: liveCourseRows, error: liveCourseError } = await adminClient
        .from("courses")
        .select("id, created_by, co_tutor_id")
        .in("id", courseIdsToResolve);
      tutorRosterFailed ||= Boolean(liveCourseError) || (liveCourseRows ?? []).length !== courseIdsToResolve.length;
      const { data: liveEnrollmentRows } = await adminClient
        .from("course_enrollments")
        .select("course_id, student_id")
        .in("course_id", courseIdsToResolve);

      const memberIdsByCourseId = new Map<string, Set<string>>();
      const tutorUserIdsByCourseId = new Map<string, Set<string>>();
      for (const row of liveCourseRows ?? []) {
        const set = new Set<string>();
        for (const id of [row.created_by, row.co_tutor_id]) {
          if (id) {
            set.add(String(id));
          }
        }
        memberIdsByCourseId.set(String(row.id), set);
        tutorUserIdsByCourseId.set(String(row.id), new Set(set));
      }
      for (const row of liveEnrollmentRows ?? []) {
        if (!row.student_id) {
          continue;
        }
        const set = memberIdsByCourseId.get(String(row.course_id)) ?? new Set<string>();
        set.add(String(row.student_id));
        memberIdsByCourseId.set(String(row.course_id), set);
      }

      const allMemberIds = Array.from(
        new Set([...memberIdsByCourseId.values()].flatMap((set) => [...set]))
      );
      const discordIdByUserId = new Map<string, string>();
      if (allMemberIds.length > 0) {
        const { data: memberRows, error: memberError } = await adminClient
          .from("app_users")
          .select("id, discord_user_id")
          .in("id", allMemberIds)
          .not("discord_user_id", "is", null);
        tutorRosterFailed ||= Boolean(memberError);
        for (const row of memberRows ?? []) {
          const discordId = String(row.discord_user_id ?? "").trim();
          if (discordId) {
            discordIdByUserId.set(String(row.id), discordId);
          }
        }
      }

      // Whoever could be teaching, not just the stored primary tutor: a
      // co-tutor sitting in the call has to count as the tutor being there.
      for (const [courseId, tutorUserIds] of tutorUserIdsByCourseId) {
        const discordIds = new Set<string>();
        for (const tutorUserId of tutorUserIds) {
          const discordId = discordIdByUserId.get(tutorUserId);
          if (!discordId) {
            continue;
          }
          discordIds.add(discordId);
          for (const extraId of approvedExtraIdsByOwnerDiscordId.get(discordId) ?? []) {
            discordIds.add(extraId);
          }
        }
        tutorDiscordIdsByCourseId.set(courseId, discordIds);
      }

      for (const [courseId, memberIds] of memberIdsByCourseId) {
        const discordIds = new Set<string>();
        for (const memberId of memberIds) {
          const discordId = discordIdByUserId.get(memberId);
          if (!discordId) {
            continue;
          }
          discordIds.add(discordId);
          // An approved second account counts as that person being present.
          for (const extraId of approvedExtraIdsByOwnerDiscordId.get(discordId) ?? []) {
            discordIds.add(extraId);
          }
        }
        occupantIdsByCourseId.set(courseId, [...discordIds]);
      }

      // "Absolutely nobody" has to mean nobody at all, not merely nobody we
      // expected. Anyone holding the course role, or the CEO/COO roles that the
      // live-channel overwrites also admit, can be sitting in the call without
      // appearing in the enrollment table — so fold the guild's actual role
      // holders into the candidate list. A null here means the member list could
      // not be read, which must count as "unknown", never as "empty".
      guildMembersForOccupancy = await fetchDiscordGuildMembersWithRoles();
      if (guildMembersForOccupancy) {
        for (const [courseId, discordIds] of occupantIdsByCourseId) {
          const target = discordCourseTargetByCourseId.get(courseId);
          const admittedRoleIds = new Set(
            [target?.roleId, ceoRoleId, cooRoleId, ...shadowRoleIds].filter((id): id is string => Boolean(id))
          );
          if (admittedRoleIds.size === 0) {
            continue;
          }
          const merged = new Set(discordIds);
          for (const member of guildMembersForOccupancy) {
            if (member.roles.some((roleId) => admittedRoleIds.has(roleId))) {
              merged.add(member.id);
            }
          }
          occupantIdsByCourseId.set(courseId, [...merged]);
        }
      }
    }

    for (const liveChannel of activeLiveChannels ?? []) {
      const endsAtMs = liveChannelEndMs(liveChannel);
      // Nothing before the scheduled end is ever a candidate. Past it, deletion
      // still requires proving either that the call is empty or that the tutor
      // has been out of it for half an hour (see decideLiveChannelCleanup).
      if (endsAtMs === null || Date.now() <= endsAtMs) {
        // Also discard clocks from a former schedule if the class was extended.
        if (liveChannel.empty_since || liveChannel.tutor_absent_since) {
          await adminClient.from("discord_live_class_channels")
            .update({ empty_since: null, tutor_absent_since: null })
            .eq("id", String(liveChannel.id)).eq("discord_channel_id", liveChannel.discord_channel_id);
        }
        continue;
      }

      const channelId = String(liveChannel.discord_channel_id);
      const callChannelIds = classCallChannelIds(
        channelId,
        breakoutChannelIdsByLiveChannelId?.get(channelId) ?? []
      );
      const storedTutorId = String(liveChannel.tutor_discord_user_id ?? "").trim();
      // Every account that could be the person teaching — the stored tutor, the
      // course's tutor and co-tutor, and their approved extra accounts — polled
      // separately from everyone else because a tutor's absence is grounds for
      // deletion on its own.
      const tutorCandidateIds = new Set<string>(
        tutorDiscordIdsByCourseId.get(String(liveChannel.course_id)) ?? []
      );
      if (storedTutorId) {
        tutorCandidateIds.add(storedTutorId);
        for (const extraId of approvedExtraIdsByOwnerDiscordId.get(storedTutorId) ?? []) {
          tutorCandidateIds.add(extraId);
        }
      }

      let tutorPresent = false;
      let tutorPollFailed = tutorRosterFailed;
      for (const candidateId of tutorCandidateIds) {
        try {
          const voiceChannelId = await getDiscordUserVoiceChannelId(discordGuildId, candidateId);
          if (isInClassCall(voiceChannelId, callChannelIds)) {
            tutorPresent = true;
            break;
          }
        } catch {
          tutorPollFailed = true;
          break;
        }
      }

      const candidateIds = new Set<string>([
        ...(occupantIdsByCourseId.get(String(liveChannel.course_id)) ?? []),
        ...tutorCandidateIds,
        // After permanent course deletion, roles/enrollments no longer tell us
        // who could be inside. Check every member before calling it empty.
        ...(liveChannel.course_id === null ? (guildMembersForOccupancy ?? []).map(member => member.id) : []),
      ]);

      // Any single voice-state read failing means we do not know whether the
      // channel is empty, and "unknown" must never lead to deleting it. The same
      // applies if the guild member list was unreadable: without it we cannot
      // claim the candidate list is complete.
      let someonePresent = tutorPresent;
      let lookupFailed = guildMembersForOccupancy === null || tutorPollFailed || breakoutChannelIdsByLiveChannelId === null;
      for (const candidateId of (lookupFailed || someonePresent) ? [] : candidateIds) {
        // Already polled above; do not spend a second Discord call on it.
        if (tutorCandidateIds.has(candidateId)) {
          continue;
        }
        try {
          const voiceChannelId = await getDiscordUserVoiceChannelId(discordGuildId, candidateId);
          if (isInClassCall(voiceChannelId, callChannelIds)) {
            someonePresent = true;
            break;
          }
        } catch {
          lookupFailed = true;
          break;
        }
      }

      const presence = {
        nowMs: Date.now(),
        endsAtMs,
        someonePresent,
        lookupFailed,
        tutorPresent,
        tutorLookupFailed: liveChannel.course_id === null || tutorCandidateIds.size === 0 || tutorPollFailed || breakoutChannelIdsByLiveChannelId === null,
        emptySinceMs: liveChannel.empty_since ? Date.parse(liveChannel.empty_since) : null,
        tutorAbsentSinceMs: liveChannel.tutor_absent_since ? Date.parse(liveChannel.tutor_absent_since) : null,
      };
      const clocks = observeLiveChannelPresence(presence);
      const { error: clockError } = await adminClient.from("discord_live_class_channels")
        .update({
          empty_since: clocks.emptySinceMs === null ? null : new Date(clocks.emptySinceMs).toISOString(),
          tutor_absent_since: clocks.tutorAbsentSinceMs === null ? null : new Date(clocks.tutorAbsentSinceMs).toISOString(),
        })
        .eq("id", String(liveChannel.id)).eq("discord_channel_id", channelId).is("deleted_at", null);
      if (clockError) {
        liveChannelCleanupErrors.push(clockError.message);
        continue;
      }
      if (decideLiveChannelCleanup({ ...presence, ...clocks }) !== "delete") continue;

      try {
        const deleted = await deleteFinishedLiveChannel({
          adminClient, rowId: String(liveChannel.id), channelId, presence,
          deleteChannel: deleteDiscordChannel,
        });
        // Its breakout rooms go with it.
        if (deleted) {
          liveChannelCleanupErrors.push(
            ...(await deleteBreakoutRoomsForLiveChannel(adminClient, channelId))
          );
        }
      } catch (error) {
        liveChannelCleanupErrors.push(error instanceof Error ? error.message : "Live channel cleanup failed.");
      }
    }

    // Rooms whose class channel is gone for any other reason. They sit in the
    // Live category, which the Discord sync never sweeps.
    liveChannelCleanupErrors.push(...(await sweepOrphanBreakoutRooms(adminClient)));

    // An untracked channel has no trustworthy class end time. Never delete it
    // based on channel age or a missing row; it may be a lesson being recovered.
  }

  let sentDiscordFollowUpCount = 0;

  let sentClassCount = 0;
  let sentEmailCount = 0;
  let sentDiscordReminderCount = 0;
  let sentCourseChatReminderCount = 0;
  // Where emails and chat notices send people for a class on the website.
  const siteBaseUrl =
    String(process.env.NEXT_PUBLIC_SITE_URL ?? "").trim().replace(/\/+$/, "") ||
    "https://learn.ethanyanxu.com";
  const failedClasses: { classId: string; reason: string }[] = [];
  const discordReminderDeliveryEnabled =
    discordRemindersEnabled && !discordReminderSkippedReason;

  const liveChannelRecovery: {
    activeRows: number;
    recreated: number;
    skipped: { classId: string; reason: string }[];
  } = { activeRows: 0, recreated: 0, skipped: [] };

  // Recover live voice channels that should currently exist but whose Discord
  // channel is missing (e.g. it was deleted while the server was in a bad state).
  // This runs every tick and is independent of reminder de-duplication, so a class
  // that is already in session self-heals instead of staying broken.
  if (discordRemindersEnabled && !discordReminderSkippedReason && discordGuildId && botUserId) {
    const nowMs = Date.now();
    const earlyAccessLeadMs = 15 * 60 * 1000;
    const studentAccessLeadMs = 5 * 60 * 1000;

    // Rows whose class has not yet ended. We intentionally do NOT filter on
    // deleted_at: a row may have been marked deleted prematurely while its channel
    // was being wrongly removed, and we still want to restore it mid-class.
    // A class of a course that meets on the website never has a live voice
    // channel: none is created for it, and one left over from before the
    // course was moved is not restored.
    const voiceClassesInLiveWindow = classesInLiveWindow.filter(
      (classRow) => !usesWebMeetings(readCourse(classRow.course))
    );
    const { data: storedLiveRows, error: liveRecoveryError } = voiceClassesInLiveWindow.length ? await adminClient
      .from("discord_live_class_channels")
      .select("id, class_id, course_id, discord_channel_id, tutor_discord_user_id, starts_at, ends_at, deleted_at")
      .in("class_id", voiceClassesInLiveWindow.map((row) => row.id)) : { data: [], error: null };
    if (liveRecoveryError) {
      liveChannelRecovery.skipped.push({ classId: "lookup", reason: liveRecoveryError.message });
    }
    const currentClassById = new Map(voiceClassesInLiveWindow.map((row) => [row.id, row]));
    const liveRows = (storedLiveRows ?? []).map((row) => {
      const current = currentClassById.get(String(row.class_id))!;
      return {
        ...row, starts_at: current.starts_at,
        ends_at: new Date(classEndMs(Date.parse(current.starts_at), current.duration_hours)).toISOString(),
      };
    });
    let recoverySnapshotReady = !liveRecoveryError;
    try {
      guildChannels = await listDiscordGuildChannels(discordGuildId);
    } catch {
      recoverySnapshotReady = false;
    }
    for (const row of recoverySnapshotReady ? liveRows : []) {
      if (!guildChannels.some((channel) => channel.id === row.discord_channel_id)) continue;
      const { error } = await adminClient.from("discord_live_class_channels")
        .update({
          starts_at: row.starts_at, ends_at: row.ends_at, deleted_at: null,
          empty_since: null, tutor_absent_since: null,
          ...(row.deleted_at ? { recovered_at: new Date(nowMs).toISOString() } : {}),
        })
        .eq("id", row.id).eq("discord_channel_id", row.discord_channel_id);
      if (error) liveChannelRecovery.skipped.push({ classId: String(row.class_id), reason: error.message });
    }

    const liveRowsByClassId = new Map(
      (liveRows ?? []).map((row) => [String(row.class_id), row])
    );
    const missingLiveRows = (recoverySnapshotReady ? voiceClassesInLiveWindow : [])
      .filter((classRow) => !liveRowsByClassId.has(classRow.id))
      .filter((classRow) => {
        const course = readCourse(classRow.course);
        if (!course) {
          liveChannelRecovery.skipped.push({ classId: classRow.id, reason: "missing course" });
          return false;
        }
        const tutorEmail =
          String(course.created_by_email ?? "").trim() ||
          (course.created_by ? tutorEmailById.get(course.created_by) ?? "" : "");
        const tutorRole = course.created_by
          ? tutorRoleById.get(course.created_by) ?? resolveRoleByEmail(tutorEmail)
          : resolveRoleByEmail(tutorEmail);
        const firstClassDate = firstClassDateByCourseId.get(classRow.course_id) ?? null;
        const founderTaught = isFounderRole(tutorRole);
        if (
          // Already filtered out above; kept here so this gate stands on its own.
          usesWebMeetings(course) ||
          !classUsesDiscordVoiceSystem({
            founderTaught,
            firstClassDate,
            classStart: new Date(classRow.starts_at),
          })
        ) {
          liveChannelRecovery.skipped.push({
            classId: classRow.id,
            reason: founderTaught
              ? "founder-taught class still on Schoolhouse"
              : "course does not use Discord voice system",
          });
          return false;
        }
        return true;
      })
      .map((classRow) => {
        const course = readCourse(classRow.course);
        const startsAtMs = new Date(classRow.starts_at).getTime();
        return {
          id: null,
          class_id: classRow.id,
          course_id: classRow.course_id,
          discord_channel_id: "",
          tutor_discord_user_id: course?.created_by
            ? tutorDiscordIdById.get(course.created_by) ?? ""
            : "",
          starts_at: classRow.starts_at,
          ends_at: new Date(classEndMs(startsAtMs, classRow.duration_hours)).toISOString(),
        };
      });

    const liveRowsForRecovery = [...(recoverySnapshotReady ? liveRows : []), ...missingLiveRows];
    liveChannelRecovery.activeRows = liveRowsForRecovery.length;

    const recoverable = liveRowsForRecovery.filter((row) => {
      const classId = String(row.class_id);
      const startsMs = new Date(String(row.starts_at)).getTime();
      const endsMs = new Date(String(row.ends_at)).getTime();
      if (Number.isNaN(startsMs) || Number.isNaN(endsMs)) {
        liveChannelRecovery.skipped.push({ classId, reason: "invalid start/end dates" });
        return false;
      }
      // The channel should exist from the tutor early-access window until class end.
      if (nowMs < startsMs - earlyAccessLeadMs) {
        liveChannelRecovery.skipped.push({ classId, reason: "more than 15 min before start" });
        return false;
      }
      if (nowMs > endsMs) {
        liveChannelRecovery.skipped.push({ classId, reason: "class already ended" });
        return false;
      }
      // Only recover when the recorded channel is actually gone from the guild.
      const recordedChannelId = String(row.discord_channel_id ?? "").trim();
      if (recordedChannelId && guildChannels.some((ch) => ch.id === recordedChannelId)) {
        liveChannelRecovery.skipped.push({ classId, reason: "channel already exists in guild" });
        return false;
      }
      return true;
    });

    if (recoverable.length > 0) {
      const recoverCourseIds = Array.from(
        new Set(recoverable.map((row) => String(row.course_id)).filter(Boolean))
      );
      const titleByCourseId = new Map<string, string>();

      if (recoverCourseIds.length > 0) {
        const { data: courseRows } = await adminClient
          .from("courses")
          .select("id, title")
          .in("id", recoverCourseIds);
        for (const courseRow of courseRows ?? []) {
          titleByCourseId.set(String(courseRow.id), String(courseRow.title ?? ""));
        }
      }

      const liveCategoryId = await ensureLiveCategory();
      if (!liveCategoryId) {
        for (const row of recoverable) {
          liveChannelRecovery.skipped.push({
            classId: String(row.class_id),
            reason: "could not ensure Live category",
          });
        }
      } else {
        for (const row of recoverable) {
          const tutorDiscordId = String(row.tutor_discord_user_id ?? "").trim();
          if (!tutorDiscordId) {
            liveChannelRecovery.skipped.push({
              classId: String(row.class_id),
              reason: "no tutor Discord id on record",
            });
            continue;
          }
          const courseId = String(row.course_id);
          const startsMs = new Date(String(row.starts_at)).getTime();
          // Students only get access from 5 minutes before the start; before that
          // it stays tutor-only, matching the normal early-access behaviour.
          const grantStudents = nowMs >= startsMs - studentAccessLeadMs;
          const courseRoleId = grantStudents
            ? discordCourseTargetByCourseId.get(courseId)?.roleId ?? null
            : null;
          try {
            const permissionOverwrites = buildLiveVoicePermissionOverwrites({
              guildId: discordGuildId,
              botUserId,
              ceoRoleId,
              cooRoleId,
              shadowRoleIds,
              tutorDiscordUserId: tutorDiscordId,
              trialDiscordUserIds: trialGuestsForClass(trialGuests, String(row.class_id), nowMs),
              extraMemberDiscordUserIds:
                approvedExtraIdsByOwnerDiscordId.get(tutorDiscordId) ?? [],
              courseRoleId,
            });
            const zen = await prepareZenVoice(adminClient, courseId, permissionOverwrites);
            const recreatedChannel = await createDiscordGuildChannel(discordGuildId, {
              name: normalizeVoiceChannelName(titleByCourseId.get(courseId) || "Class", String(row.class_id)),
              type: discordVoiceChannelType,
              parent_id: liveCategoryId,
              permission_overwrites: zen.overwrites,
            });
            await zen.remember(recreatedChannel.id);
            guildChannels.push(recreatedChannel);
            if (row.id) {
              const { error } = await adminClient
                .from("discord_live_class_channels")
                .update({
                  discord_channel_id: recreatedChannel.id, deleted_at: null,
                  starts_at: row.starts_at, ends_at: row.ends_at,
                  empty_since: null, tutor_absent_since: null, recovered_at: new Date().toISOString(),
                })
                .eq("id", String(row.id)).eq("discord_channel_id", row.discord_channel_id);
              if (error) throw new Error(error.message);
            } else {
              const { error } = await adminClient.from("discord_live_class_channels").insert({
                class_id: String(row.class_id),
                course_id: String(row.course_id),
                discord_channel_id: recreatedChannel.id,
                tutor_discord_user_id: tutorDiscordId,
                starts_at: String(row.starts_at),
                ends_at: String(row.ends_at),
                recovered_at: new Date().toISOString(),
              });
              if (error) throw new Error(error.message);
            }
            liveChannelRecovery.recreated += 1;
          } catch (error) {
            const reason = error instanceof Error ? error.message : "Unknown error.";
            liveChannelRecovery.skipped.push({
              classId: String(row.class_id),
              reason: `failed to recreate channel: ${reason}`,
            });
            failedClasses.push({
              classId: String(row.class_id),
              reason: `Failed to recover live voice channel: ${reason}`,
            });
          }
        }
      }
    }
  }

  if (discordRemindersEnabled && !discordReminderSkippedReason && discordGuildId) {
    try {
      guildChannels = await listDiscordGuildChannels(discordGuildId);
    } catch (error) {
      failedClasses.push({
        classId: "live-category-cleanup",
        reason: `Failed to refresh live channels: ${error instanceof Error ? error.message : "Unknown error."}`,
      });
    }
  }

  // Auto-attendance: record which enrolled students (and the tutor) are currently
  // in their class's live Discord voice channel. Runs every tick while a class is
  // in session; students are polled only until first detected, which bounds the
  // number of Discord API calls. The tutor is polled every tick instead, because
  // staying is the thing being checked, not arriving.
  let attendanceRecorded = 0;
  let tutorLeftEarlyWarnings = 0;
  let tutorNotJoinedWarnings = 0;
  let tutorStillNotJoinedWarnings = 0;
  let studentsNotJoinedWarnings = 0;

  /**
   * Claim a class's once-per-class warning slot BEFORE sending it.
   *
   * The log row is what makes these warnings idempotent across ticks, so
   * inserting it after the send means a failed insert re-sends the same ping
   * every minute for the rest of the warning's window. Claiming first inverts
   * the failure: at worst a warning is missed (and recorded in failedClasses)
   * rather than repeated. The unique (class_id, reminder_type) constraint also
   * makes this the atomic guard against two overlapping cron runs both sending.
   */
  const claimClassWarning = async (classId: string, reminderType: string) => {
    const { error } = await adminClient
      .from("class_reminder_logs")
      .insert({ class_id: classId, reminder_type: reminderType });
    return !error;
  };

  if (discordRemindersEnabled && !discordReminderSkippedReason && discordGuildId) {
    try {
      const attendanceNow = Date.now();
      const attendanceLeadMs = 5 * 60 * 1000;
      const attendanceTrailMs = 2 * 60 * 1000;

      // Classes whose live voice channel should currently be active.
      const { data: liveSessions } = await adminClient
        .from("discord_live_class_channels")
        .select("class_id, course_id, discord_channel_id, tutor_discord_user_id, starts_at, ends_at, recovered_at")
        .is("deleted_at", null)
        .lte("starts_at", new Date(attendanceNow + attendanceLeadMs).toISOString())
        .gte("ends_at", new Date(attendanceNow - attendanceTrailMs).toISOString());

      const sessions = liveSessions ?? [];
      if (sessions.length > 0) {
        const sessionCourseIds = Array.from(
          new Set(sessions.map((s) => String(s.course_id)).filter(Boolean))
        );
        const sessionClassIds = sessions.map((s) => String(s.class_id)).filter(Boolean);

        // Enrolled students (app_users id + Discord id) per in-session course.
        const { data: attendanceEnrollments } = await adminClient
          .from("course_enrollments")
          .select("course_id, student_id")
          .in("course_id", sessionCourseIds);
        const attendanceStudentIds = Array.from(
          new Set((attendanceEnrollments ?? []).map((e) => String(e.student_id ?? "")).filter(Boolean))
        );
        const discordByStudentId = new Map<string, string>();
        if (attendanceStudentIds.length > 0) {
          const { data: attendanceStudentRows } = await adminClient
            .from("app_users")
            .select("id, discord_user_id")
            .in("id", attendanceStudentIds);
          for (const student of attendanceStudentRows ?? []) {
            const discordId = String(student.discord_user_id ?? "").trim();
            if (discordId) {
              discordByStudentId.set(String(student.id), discordId);
            }
          }
        }
        const studentsByCourse = new Map<string, { userId: string; discordId: string }[]>();
        for (const enrollment of attendanceEnrollments ?? []) {
          const courseId = String(enrollment.course_id ?? "");
          const studentId = String(enrollment.student_id ?? "");
          const discordId = discordByStudentId.get(studentId);
          if (!courseId || !studentId || !discordId) {
            continue;
          }
          const current = studentsByCourse.get(courseId) ?? [];
          current.push({ userId: studentId, discordId });
          studentsByCourse.set(courseId, current);
        }

        // Tutor (course creator) app_users id per in-session course.
        const createdByByCourse = new Map<string, string>();
        const courseTitleById = new Map<string, string>();
        // Courses that meet on the website. A live channel row can outlast a
        // course's move to the website; its class is then no longer watched
        // in Discord voice (no attendance, no tutor or student warnings).
        const webSessionCourseIds = new Set<string>();
        const { data: sessionCourses } = await adminClient
          .from("courses")
          .select("id, created_by, title, meeting_method")
          .in("id", sessionCourseIds);
        for (const courseRow of sessionCourses ?? []) {
          if (usesWebMeetings(courseRow)) {
            webSessionCourseIds.add(String(courseRow.id));
          }
          const createdBy = String(courseRow.created_by ?? "").trim();
          if (createdBy) {
            createdByByCourse.set(String(courseRow.id), createdBy);
          }
          courseTitleById.set(
            String(courseRow.id),
            String(courseRow.title ?? "").trim() || "your course"
          );
        }

        // Titles for the tutor-left-early warning message.
        const classTitleById = new Map<string, string>();
        if (sessionClassIds.length > 0) {
          const { data: sessionClassRows } = await adminClient
            .from("course_classes")
            .select("id, title")
            .in("id", sessionClassIds);
          for (const classRow of sessionClassRows ?? []) {
            classTitleById.set(
              String(classRow.id),
              String(classRow.title ?? "").trim() || "Class"
            );
          }
        }

        // Warnings already sent, so each one goes out once per class.
        const tutorLeftEarlyWarnedClassIds = new Set<string>();
        const tutorNotJoinedWarnedClassIds = new Set<string>();
        const tutorStillNotJoinedWarnedClassIds = new Set<string>();
        const studentsNotJoinedWarnedClassIds = new Set<string>();
        if (sessionClassIds.length > 0) {
          const { data: tutorWarningLogs } = await adminClient
            .from("class_reminder_logs")
            .select("class_id, reminder_type")
            .in("class_id", sessionClassIds)
            .in("reminder_type", [
              tutorLeftEarlyReminderType,
              tutorNotJoinedReminderType,
              tutorStillNotJoinedReminderType,
              studentsNotJoinedReminderType,
            ]);
          for (const log of tutorWarningLogs ?? []) {
            const classId = String(log.class_id);
            if (log.reminder_type === tutorLeftEarlyReminderType) {
              tutorLeftEarlyWarnedClassIds.add(classId);
            } else if (log.reminder_type === tutorNotJoinedReminderType) {
              tutorNotJoinedWarnedClassIds.add(classId);
            } else if (log.reminder_type === tutorStillNotJoinedReminderType) {
              tutorStillNotJoinedWarnedClassIds.add(classId);
            } else {
              studentsNotJoinedWarnedClassIds.add(classId);
            }
          }
        }

        // Participants already recorded for these classes (students are skipped
        // from then on to bound API calls; the tutor's last_seen_at is how long
        // they have been gone).
        const recordedKeys = new Set<string>();
        const tutorLastSeenMsByClassId = new Map<string, number>();
        if (sessionClassIds.length > 0) {
          const { data: existingAttendance } = await adminClient
            .from("class_attendance")
            .select("class_id, user_id, is_tutor, last_seen_at")
            .in("class_id", sessionClassIds);
          for (const row of existingAttendance ?? []) {
            recordedKeys.add(`${row.class_id}:${row.user_id}`);
            if (row.is_tutor) {
              const lastSeenMs = new Date(String(row.last_seen_at ?? "")).getTime();
              if (Number.isFinite(lastSeenMs)) {
                tutorLastSeenMsByClassId.set(String(row.class_id), lastSeenMs);
              }
            }
          }
        }

        const nowIso = new Date(attendanceNow).toISOString();
        let pollBudget = 300; // hard cap per tick to avoid long-running requests
        // A student in a breakout room is in class, and a tutor visiting one is
        // still teaching — not "left early".
        const attendanceBreakoutIdsByClassId = await loadBreakoutChannelIdsByClassId(
          adminClient,
          sessionClassIds
        );

        for (const session of sessions) {
          if (pollBudget <= 0) {
            break;
          }
          const classId = String(session.class_id);
          const courseId = String(session.course_id);
          const channelId = String(session.discord_channel_id ?? "").trim();
          if (!channelId || !guildChannels.some((channel) => channel.id === channelId)) {
            continue;
          }
          if (webSessionCourseIds.has(courseId)) {
            continue;
          }
          const sessionStartMs = new Date(String(session.starts_at)).getTime();
          const sessionEndMs = new Date(String(session.ends_at)).getTime();
          const callChannelIds = classCallChannelIds(
            channelId,
            attendanceBreakoutIdsByClassId.get(classId) ?? []
          );

          const tutorUserId = createdByByCourse.get(courseId);
          const tutorDiscordId = String(session.tutor_discord_user_id ?? "").trim();
          const participants: { userId: string; discordId: string; isTutor: boolean }[] = [];
          for (const student of studentsByCourse.get(courseId) ?? []) {
            // A student who is also the creator is handled as the tutor below.
            if (student.userId === tutorUserId) {
              continue;
            }
            participants.push({ userId: student.userId, discordId: student.discordId, isTutor: false });
          }

          // The tutor is polled on every tick, unlike students: what matters for
          // them is not that they arrived but that they are still there.
          if (tutorUserId && tutorDiscordId && pollBudget > 0) {
            pollBudget -= 1;
            const tutorKey = `${classId}:${tutorUserId}`;
            let tutorChannelId: string | null = null;
            let tutorPollSucceeded = true;
            try {
              tutorChannelId = await getDiscordUserVoiceChannelId(
                discordGuildId,
                tutorDiscordId
              );
            } catch {
              // A failed read is not evidence of absence — try again next tick.
              tutorPollSucceeded = false;
            }

            if (tutorPollSucceeded && isInClassCall(tutorChannelId, callChannelIds)) {
              if (recordedKeys.has(tutorKey)) {
                await adminClient
                  .from("class_attendance")
                  .update({ last_seen_at: nowIso })
                  .eq("class_id", classId)
                  .eq("user_id", tutorUserId);
              } else {
                const { error: tutorUpsertError } = await adminClient
                  .from("class_attendance")
                  .upsert(
                    {
                      class_id: classId,
                      course_id: courseId,
                      user_id: tutorUserId,
                      discord_user_id: tutorDiscordId,
                      is_tutor: true,
                      first_seen_at: nowIso,
                      last_seen_at: nowIso,
                    },
                    { onConflict: "class_id,user_id", ignoreDuplicates: true }
                  );
                if (!tutorUpsertError) {
                  recordedKeys.add(tutorKey);
                  attendanceRecorded += 1;
                }
              }
              tutorLastSeenMsByClassId.set(classId, attendanceNow);
            } else if (tutorPollSucceeded && (!session.recovered_at ||
              attendanceNow - Date.parse(session.recovered_at) > 2 * 60 * 1000)) {
              // Not in the class channel. Which warning that earns depends on
              // whether they have ever been in it: never — a no-show, before or
              // after the start; once and now gone — they left early.
              const tutorLastSeenMs = tutorLastSeenMsByClassId.get(classId) ?? null;
              const stayUntilMs = sessionEndMs - tutorPresenceRequiredUntilBeforeEndMs;

              const joinWarning = tutorJoinWarning({
                nowMs: attendanceNow,
                startsAtMs: sessionStartMs,
                endsAtMs: sessionEndMs,
                tutorEverJoined: tutorLastSeenMs !== null,
                warnedNotJoined: tutorNotJoinedWarnedClassIds.has(classId),
                warnedStillNotJoined: tutorStillNotJoinedWarnedClassIds.has(classId),
              });

              if (executivesChannelId && joinWarning) {
                const courseTitleText = escapeDiscordText(
                  courseTitleById.get(courseId) ?? "your course"
                );
                const classTitleText = escapeDiscordText(
                  classTitleById.get(classId) ?? "Class"
                );
                const channelLink = `https://discord.com/channels/${discordGuildId}/${channelId}`;
                const idealJoinMinutes = Math.round(tutorIdealJoinBeforeStartMs / 60000);
                const expectedJoinMinutes = Math.round(
                  tutorExpectedJoinBeforeStartMs / 60000
                );
                const strikeDeadlineMinutes = Math.round(
                  tutorStrikeDeadlineAfterStartMs / 60000
                );

                const warningContent =
                  joinWarning === "join_soon"
                    ? [
                        `<@${tutorDiscordId}> **${classTitleText}** for **${courseTitleText}** starts ${formatDiscordTimestampWithRelative(
                          String(session.starts_at)
                        )} and you have not joined the voice channel.`,
                        `Join now: ${channelLink}`,
                        `You are expected in the channel at least **${expectedJoinMinutes} minutes** before the start time, and ideally **${idealJoinMinutes} minutes** before — that is when it opens for you.`,
                      ].join("\n")
                    : [
                        `<@${tutorDiscordId}> **${classTitleText}** for **${courseTitleText}** started ${formatDiscordTimestampWithRelative(
                          String(session.starts_at)
                        )} and you still have not joined the voice channel. Your students are waiting.`,
                        `Join immediately: ${channelLink}`,
                        `If you have not joined within **${strikeDeadlineMinutes} minutes** of the start time, you will be given a strike. **Two strikes means permanent removal from the organization.**`,
                      ].join("\n");

                const reminderType =
                  joinWarning === "join_soon"
                    ? tutorNotJoinedReminderType
                    : tutorStillNotJoinedReminderType;
                if (await claimClassWarning(classId, reminderType)) {
                  if (joinWarning === "join_soon") {
                    tutorNotJoinedWarnedClassIds.add(classId);
                  } else {
                    tutorStillNotJoinedWarnedClassIds.add(classId);
                  }
                  try {
                    await sendDiscordUserMentionMessage(
                      executivesChannelId,
                      tutorDiscordId,
                      warningContent
                    );
                    if (joinWarning === "join_soon") {
                      tutorNotJoinedWarnings += 1;
                    } else {
                      tutorStillNotJoinedWarnings += 1;
                    }
                    await sleep(150);
                  } catch (error) {
                    failedClasses.push({
                      classId,
                      reason: `Failed to warn the tutor about not joining class: ${
                        error instanceof Error ? error.message : "Unknown Discord error."
                      }`,
                    });
                  }
                }
              }

              if (
                executivesChannelId &&
                shouldWarnTutorLeftEarly({
                  nowMs: attendanceNow,
                  startsAtMs: sessionStartMs,
                  endsAtMs: sessionEndMs,
                  tutorLastSeenMs,
                  alreadyWarned: tutorLeftEarlyWarnedClassIds.has(classId),
                })
              ) {
                const minutesGone = Math.max(
                  1,
                  Math.round((attendanceNow - (tutorLastSeenMs ?? attendanceNow)) / 60000)
                );
                // How early they went, measured from when they were last seen —
                // by now the students have almost certainly been dismissed, so
                // this is a note for next time, not a request to come back.
                const minutesEarly = Math.max(
                  1,
                  Math.round((stayUntilMs - (tutorLastSeenMs ?? stayUntilMs)) / 60000)
                );
                const durationMinutes = Math.max(
                  1,
                  Math.round((sessionEndMs - sessionStartMs) / 60000)
                );
                const warningContent = [
                  `<@${tutorDiscordId}> You left the voice channel for **${escapeDiscordText(
                    courseTitleById.get(courseId) ?? "your course"
                  )}** (**${escapeDiscordText(
                    classTitleById.get(classId) ?? "Class"
                  )}**) about ${minutesGone} minute${minutesGone === 1 ? "" : "s"} ago, before the last 5 minutes of class.`,
                  `This class is **${durationMinutes} minutes** long and ends ${formatDiscordTimestampWithRelative(
                    String(session.ends_at)
                  )}, so you left **${minutesEarly} minute${
                    minutesEarly === 1 ? "" : "s"
                  }** before its last 5 minutes even began.`,
                  "Please stay in the meeting for the full duration of every class, until at least the last 5 minutes, so your students get close to the full class they signed up for.",
                ].join("\n");

                if (await claimClassWarning(classId, tutorLeftEarlyReminderType)) {
                  tutorLeftEarlyWarnedClassIds.add(classId);
                  try {
                    await sendDiscordUserMentionMessage(
                      executivesChannelId,
                      tutorDiscordId,
                      warningContent
                    );
                    tutorLeftEarlyWarnings += 1;
                    await sleep(150);
                  } catch (error) {
                    failedClasses.push({
                      classId,
                      reason: `Failed to warn the tutor about leaving class early: ${
                        error instanceof Error ? error.message : "Unknown Discord error."
                      }`,
                    });
                  }
                }
              }
            }
          }

          // Whether every student's whereabouts is actually known this tick. A
          // student already recorded is known (they joined); one whose
          // voice-state read failed, or who was never polled because the budget
          // ran out, is not — and "unknown" must never be reported to a course
          // channel as "nobody joined".
          let studentPresenceKnown = true;

          for (const participant of participants) {
            if (pollBudget <= 0) {
              studentPresenceKnown = false;
              break;
            }
            if (recordedKeys.has(`${classId}:${participant.userId}`)) {
              continue;
            }
            pollBudget -= 1;
            let currentChannelId: string | null = null;
            try {
              currentChannelId = await getDiscordUserVoiceChannelId(
                discordGuildId,
                participant.discordId
              );
            } catch {
              // A failed read is not evidence of absence, same as for the tutor.
              studentPresenceKnown = false;
              continue;
            }
            if (!isInClassCall(currentChannelId, callChannelIds)) {
              continue;
            }
            const { error: upsertError } = await adminClient
              .from("class_attendance")
              .upsert(
                {
                  class_id: classId,
                  course_id: courseId,
                  user_id: participant.userId,
                  discord_user_id: participant.discordId,
                  is_tutor: participant.isTutor,
                  first_seen_at: nowIso,
                  last_seen_at: nowIso,
                },
                { onConflict: "class_id,user_id", ignoreDuplicates: true }
              );
            if (!upsertError) {
              recordedKeys.add(`${classId}:${participant.userId}`);
              attendanceRecorded += 1;
            }
          }

          // An empty room at the start time: nudge the course channel. This runs
          // after the student poll above, so a student first detected on this
          // very tick counts as joined and no message goes out.
          const courseStudents = studentsByCourse.get(courseId) ?? [];
          const anyStudentJoined = courseStudents.some((student) =>
            recordedKeys.has(`${classId}:${student.userId}`)
          );
          const courseDiscordTarget = discordCourseTargetByCourseId.get(courseId);
          if (
            // With no enrolled student on Discord there is nobody the ping could
            // reach, and no way any of them could have joined.
            courseStudents.length > 0 &&
            courseDiscordTarget &&
            studentPresenceKnown &&
            shouldWarnStudentsNotJoined({
              nowMs: attendanceNow,
              startsAtMs: sessionStartMs,
              anyStudentJoined,
              alreadyWarned: studentsNotJoinedWarnedClassIds.has(classId),
            })
          ) {
            const expectedEarlyMinutes = Math.round(
              studentsExpectedJoinBeforeStartMs / 60000
            );
            const studentNudge = [
              `<@&${courseDiscordTarget.roleId}>`,
              `**${escapeDiscordText(
                classTitleById.get(classId) ?? "Class"
              )}** for **${escapeDiscordText(
                courseTitleById.get(courseId) ?? "your course"
              )}** has started and nobody has joined the voice channel yet.`,
              `Join now: https://discord.com/channels/${discordGuildId}/${channelId}`,
              `You are expected to join **${expectedEarlyMinutes} minutes before** the start time so the class can begin on time.`,
            ].join("\n");

            if (await claimClassWarning(classId, studentsNotJoinedReminderType)) {
              studentsNotJoinedWarnedClassIds.add(classId);
              try {
                await sendDiscordCourseReminderMessage(
                  courseDiscordTarget.channelId,
                  courseDiscordTarget.roleId,
                  studentNudge
                );
                studentsNotJoinedWarnings += 1;
                await sleep(150);
              } catch (error) {
                failedClasses.push({
                  classId,
                  reason: `Failed to nudge students to join class: ${
                    error instanceof Error ? error.message : "Unknown Discord error."
                  }`,
                });
              }
            }
          }
        }
      }
    } catch (error) {
      failedClasses.push({
        classId: "attendance",
        reason: `Failed to record attendance: ${error instanceof Error ? error.message : "Unknown error."}`,
      });
    }
  }

  // Absence follow-ups: after a Discord-voice class ends, email absent students,
  // nudge students with no linked Discord, and send the tutor a summary.
  const absenceFollowUps: {
    classesProcessed: number;
    absentEmails: number;
    unverifiedEmails: number;
    tutorSummaries: number;
    skipped: { classId: string; reason: string }[];
  } = { classesProcessed: 0, absentEmails: 0, unverifiedEmails: 0, tutorSummaries: 0, skipped: [] };

  if (emailRemindersEnabled && recentlyEndedClasses.length > 0) {
    try {
      const endedClassIds = recentlyEndedClasses.map((classRow) => classRow.id);
      const { data: followUpLogs } = await adminClient
        .from("class_reminder_logs")
        .select("class_id, reminder_type")
        .in("class_id", endedClassIds)
        .eq("reminder_type", "absence_follow_up");
      const alreadyLogged = new Set((followUpLogs ?? []).map((log) => String(log.class_id)));
      const pendingClasses = recentlyEndedClasses.filter(
        (classRow) => !alreadyLogged.has(classRow.id)
      );

      const attendedUserIdsByClassId = new Map<string, Set<string>>();
      const tutorPresentByClassId = new Set<string>();
      const attendanceRowCountByClassId = new Map<string, number>();
      if (pendingClasses.length > 0) {
        const { data: attendanceRows } = await adminClient
          .from("class_attendance")
          .select("class_id, user_id, is_tutor")
          .in("class_id", pendingClasses.map((classRow) => classRow.id));
        for (const row of attendanceRows ?? []) {
          const classId = String(row.class_id);
          attendanceRowCountByClassId.set(
            classId,
            (attendanceRowCountByClassId.get(classId) ?? 0) + 1
          );
          if (row.is_tutor) {
            tutorPresentByClassId.add(classId);
          } else {
            const set = attendedUserIdsByClassId.get(classId) ?? new Set<string>();
            set.add(String(row.user_id));
            attendedUserIdsByClassId.set(classId, set);
          }
        }
      }

      for (const classRow of pendingClasses) {
        const insertFollowUpLog = async () => {
          // The unique (class_id, reminder_type) constraint makes a racing
          // duplicate insert a harmless error.
          await adminClient
            .from("class_reminder_logs")
            .insert({ class_id: classRow.id, reminder_type: "absence_follow_up" });
        };
        const skip = async (reason: string) => {
          absenceFollowUps.skipped.push({ classId: classRow.id, reason });
          await insertFollowUpLog();
        };

        const course = readCourse(classRow.course);
        if (!course || (!course.created_by && !course.created_by_name && !course.created_by_email)) {
          await skip("missing tutor info");
          continue;
        }

        const tutorEmail =
          String(course.created_by_email ?? "").trim() ||
          (course.created_by ? tutorEmailById.get(course.created_by) ?? "" : "");
        const tutorRole = course.created_by
          ? tutorRoleById.get(course.created_by) ?? resolveRoleByEmail(tutorEmail)
          : resolveRoleByEmail(tutorEmail);
        const firstClassDate = firstClassDateByCourseId.get(classRow.course_id) ?? null;
        const founderTaught = isFounderRole(tutorRole);
        // A class on the website has its attendance taken there (rows with no
        // Discord id), so it is followed up without any Discord account.
        const isWebClass = usesWebMeetings(course);
        // Otherwise only classes held in Discord produce attendance to follow up on.
        if (
          !isWebClass &&
          !classUsesDiscordVoiceSystem({
            founderTaught,
            firstClassDate,
            classStart: new Date(classRow.starts_at),
          })
        ) {
          await skip(
            founderTaught
              ? "founder-taught class still on Schoolhouse"
              : "course does not use Discord voice system"
          );
          continue;
        }

        const students = (studentDetailByCourseId.get(classRow.course_id) ?? []).filter(
          (student) => student.userId !== course.created_by
        );
        if (students.length === 0) {
          await skip("no enrolled students");
          continue;
        }

        // Critical false-positive guard: if attendance tracking recorded nobody at
        // all (e.g. the voice channel was never created), do not email anyone.
        if ((attendanceRowCountByClassId.get(classRow.id) ?? 0) === 0) {
          await skip("no attendance rows recorded (tracking failed or nobody joined)");
          continue;
        }

        const attendedUserIds = attendedUserIdsByClassId.get(classRow.id) ?? new Set<string>();
        const attended = students.filter(
          (student) => student.userId && attendedUserIds.has(student.userId)
        );
        // On the website every enrolled student can be seen, linked to Discord
        // or not, so nobody is "unverifiable" and nobody is told to connect Discord.
        const absent = students.filter(
          (student) =>
            student.userId &&
            (isWebClass || student.discordUserId) &&
            !attendedUserIds.has(student.userId)
        );
        const unverifiable = isWebClass ? [] : students.filter((student) => !student.discordUserId);

        const courseTitleRaw = String(course.title ?? "").trim() || "Course";
        const classTitleRaw = String(classRow.title ?? "").trim() || "Class";
        const courseTitle = escapeHtml(courseTitleRaw);
        const classTitle = escapeHtml(classTitleRaw);
        const isStandardClassTitle = /^class\s+\d+/i.test(classTitleRaw);
        const startLabel = escapeHtml(formatTorontoDateTime(classRow.starts_at));
        const tutorNameRaw = String(course.created_by_name ?? "").trim() || "your tutor";
        const tutorName = escapeHtml(tutorNameRaw);
        const classDetailsHtml = `
        <p><strong>Course:</strong> ${courseTitle}</p>
        <p><strong>${isStandardClassTitle ? classTitle : `Class: ${classTitle}`}</strong></p>
        <p><strong>Start time (${torontoTimeZone}):</strong> ${startLabel}</p>`;

        const failedRecipients: { email: string; reason: string }[] = [];
        let attemptedSends = 0;
        let successfulSends = 0;

        const trySend = async (to: string, subject: string, html: string) => {
          attemptedSends += 1;
          try {
            await sendEmail(to, subject, html);
            successfulSends += 1;
            await sleep(150);
            return true;
          } catch (error) {
            failedRecipients.push({
              email: to,
              reason: error instanceof Error ? error.message : "Failed to send email.",
            });
            return false;
          }
        };

        // One BCC'd email per group instead of one send per student — the
        // content is identical for every student in a group.
        const trySendGroup = async (
          emails: string[],
          groupSubject: string,
          groupHtml: string
        ) => {
          if (emails.length === 0) {
            return 0;
          }
          attemptedSends += emails.length;
          const { sentCount, failed } = await sendBccEmail(
            emails,
            groupSubject,
            groupHtml
          );
          successfulSends += sentCount;
          failedRecipients.push(...failed);
          return sentCount;
        };

        absenceFollowUps.absentEmails += await trySendGroup(
          absent.map((student) => student.email),
          `We missed you in class today (${courseTitleRaw})`,
          `<p>Hi there,</p>
<p>Our attendance system didn't detect you in ${isWebClass ? "the class room on the website" : "the Discord voice channel"} for your class:</p>
${classDetailsHtml}
<p>We understand things come up. To catch up on what was covered, please reach out to your tutor, <strong>${tutorName}</strong>.</p>
<p>If you did attend and believe this is an error, please contact your tutor so we can look into it &mdash; no further action is needed on your part.</p>
<p>Thanks,<br/>The YanLearn Team</p>`
        );

        absenceFollowUps.unverifiedEmails += await trySendGroup(
          unverifiable.map((student) => student.email),
          `Action required: connect & join Discord — we couldn't verify your attendance (${courseTitleRaw})`,
          `<p>Hi there,</p>
<p>Your class recently ended, but we <strong>could not verify your attendance</strong> because your Discord account is not connected to your YanLearn profile:</p>
${classDetailsHtml}
<p>Classes are held in our Discord server, so you must complete <strong>both</strong> of the following to attend:</p>
<ol>
  <li><strong>Connect your Discord account</strong> to your YanLearn profile.</li>
  <li><strong>Join the YanLearn Discord server.</strong></li>
</ol>
<p>To do this:</p>
<ol>
  <li>Sign in to your YanLearn account.</li>
  <li>Click your profile card in the top-right corner.</li>
  <li>Click <strong>Connect Discord</strong> and authorize your Discord account.</li>
  <li>After authorizing, you will be redirected to the server invite page &mdash; accept it to join.</li>
</ol>
<p>If you connected Discord but closed that tab before joining, open your profile card and click <strong>Join Discord Server</strong> to retry.</p>
<p><strong>Please complete both steps before your next class</strong>, otherwise you will not be able to attend and your attendance cannot be recorded.</p>
<p>Thanks,<br/>The YanLearn Team</p>`
        );

        if (tutorEmail) {
          const renderStudents = (list: typeof students) =>
            list.length === 0
              ? "<p>None</p>"
              : `<ul>${list
                  .map(
                    (student) =>
                      `<li>${escapeHtml(
                        student.fullName ? `${student.fullName} (${student.email})` : student.email
                      )}</li>`
                  )
                  .join("")}</ul>`;
          const tutorWasPresent = tutorPresentByClassId.has(classRow.id);
          const sent = await trySend(
            tutorEmail,
            `Attendance summary: ${courseTitleRaw} — ${classTitleRaw}`,
            `<p>Hi ${tutorName},</p>
<p>Here is the attendance summary for your class:</p>
${classDetailsHtml}
<p><strong>Attended (${attended.length}):</strong></p>
${renderStudents(attended)}
${isWebClass
  ? `<p><strong>Absent (${absent.length}):</strong> <em>enrolled but never joined the class on the website; they have been sent a follow-up email.</em></p>
${renderStudents(absent)}`
  : `<p><strong>Absent (${absent.length}):</strong> <em>enrolled with Discord linked but never joined the voice channel; they have been sent a follow-up email.</em></p>
${renderStudents(absent)}
<p><strong>Unverifiable (${unverifiable.length}):</strong> <em>no linked Discord account, so attendance cannot be tracked; they have been asked to connect Discord and join the server.</em></p>
${renderStudents(unverifiable)}`}
${tutorWasPresent ? "" : `<p><strong>Note:</strong> you were not detected in the class ${isWebClass ? "on the website" : "voice channel"} yourself, so the lists above may be unreliable for this class.</p>`}
<p>Thanks,<br/>The YanLearn Team</p>`
          );
          if (sent) {
            absenceFollowUps.tutorSummaries += 1;
          }
        }

        if (failedRecipients.length > 0) {
          failedClasses.push({
            classId: classRow.id,
            reason: `Failed absence follow-up recipients: ${failedRecipients
              .map((item) => `${item.email} (${item.reason})`)
              .join("; ")}`,
          });
        }

        // Leave unlogged only on total transient failure so the next tick retries
        // within the window; partial success matches existing reminder semantics
        // (failed recipients are not retried).
        if (!(attemptedSends > 0 && successfulSends === 0)) {
          await insertFollowUpLog();
          absenceFollowUps.classesProcessed += 1;
        }
      }
    } catch (error) {
      failedClasses.push({
        classId: "absence-follow-up",
        reason: `Failed absence follow-up pass: ${error instanceof Error ? error.message : "Unknown error."}`,
      });
    }
  }

  for (const candidate of candidates) {
    let wasAnyReminderSent = false;
    const { classRow, reminderType, reminderLabel } = candidate;
    const course = readCourse(classRow.course);
    if (!course) {
      continue;
    }

    const tutorStrikeCount = course.created_by
      ? tutorStrikeCountById.get(course.created_by) ?? 0
      : 0;

    if (reminderType === "six_hours" && tutorStrikeCount === 0) {
      continue;
    }

    const isStandardReminder =
      reminderType === "twenty_four_hours" || reminderType === "one_hour";
    const isCourseChannelReminder = reminderType === "one_hour" || reminderType === "five_minutes";

    const tutorEmail =
      String(course.created_by_email ?? "").trim() ||
      (course.created_by ? tutorEmailById.get(course.created_by) ?? "" : "");
    const tutorRole = course.created_by
      ? tutorRoleById.get(course.created_by) ?? resolveRoleByEmail(tutorEmail)
      : resolveRoleByEmail(tutorEmail);
    const isFounderTaughtClass = isFounderRole(tutorRole);
    const firstClassDate = firstClassDateByCourseId.get(classRow.course_id) ?? null;
    const classStart = new Date(classRow.starts_at);
    // A course that meets on the website: its class has no live voice channel
    // and no Discord course-channel reminder. People are sent to the class
    // room on the site, by email and in the course's website chat.
    const isWebClass = usesWebMeetings(course);
    const webClassUrl = `${siteBaseUrl}/meet/${classRow.id}`;
    const usesDiscordVoiceSystem = !isWebClass && classUsesDiscordVoiceSystem({
      founderTaught: isFounderTaughtClass,
      firstClassDate,
      classStart,
    });
    // Founder-taught classes before the migration date are the only ones left
    // on Schoolhouse; everything else is Discord voice or the legacy Zoom flow.
    const isSchoolhouseClass = !isWebClass && classOnSchoolhouse({
      founderTaught: isFounderTaughtClass,
      classStart,
    });
    const isTutorEarlyAccessReminder = reminderType === "fifteen_minutes" && usesDiscordVoiceSystem;

    const shouldSendCourseDiscordReminder =
      isCourseChannelReminder && discordReminderDeliveryEnabled && !isWebClass;
    // The website chat needs no Discord at all, so it does not depend on the bot.
    const shouldSendCourseChatReminder = isCourseChannelReminder && isWebClass;
    const shouldSendAnyEmail =
      (isStandardReminder || isTutorEarlyAccessReminder) && emailRemindersEnabled;
    const shouldSendExecutiveTutorReminder =
      (isSchoolhouseClass
        ? reminderType !== "ten_minutes" && reminderType !== "five_minutes"
        : reminderType !== "ten_minutes" && (usesDiscordVoiceSystem || reminderType !== "fifteen_minutes")) &&
      discordReminderDeliveryEnabled &&
      executivesChannelId !== null;    const shouldSendFounderChannelReminder =
      !isFounderTaughtClass &&
      (reminderType === "one_hour" || reminderType === "ten_minutes") &&
      discordReminderDeliveryEnabled &&
      managementChannelId !== null &&
      founderRoleId !== null;

    if (
      !shouldSendCourseDiscordReminder &&
      !shouldSendCourseChatReminder &&
      !shouldSendAnyEmail &&
      !shouldSendExecutiveTutorReminder &&
      !shouldSendFounderChannelReminder
    ) {
      continue;
    }

    const recipients = new Set<string>();

    if (isStandardReminder) {
      for (const email of enrollmentsByCourseId.get(classRow.course_id) ?? []) {
        recipients.add(email.toLowerCase());
      }
    }

    // Tutors can opt out of reminder emails; students always receive them.
    const tutorWantsReminderEmails = !(
      (course.created_by && reminderEmailOptOutTutorIds.has(String(course.created_by))) ||
      reminderEmailOptOutEmails.has(tutorEmail.toLowerCase())
    );

    if (
      tutorEmail &&
      tutorWantsReminderEmails &&
      (isStandardReminder || isTutorEarlyAccessReminder)
    ) {
      recipients.add(tutorEmail.toLowerCase());
    }

    if (
      !shouldSendCourseDiscordReminder &&
      !shouldSendCourseChatReminder &&
      !shouldSendExecutiveTutorReminder &&
      !shouldSendFounderChannelReminder &&
      recipients.size === 0
    ) {
      continue;
    }

    const classTitleRaw = String(classRow.title ?? "").trim() || "Class";
    const classTitleOrdinalRaw = formatOrdinalClass(classTitleRaw);
    const courseTitleRaw = String(course.title ?? "").trim() || "Course";
    const classTitle = escapeHtml(classTitleRaw);
    const courseTitle = escapeHtml(courseTitleRaw);
    const tutorNameRaw =
      String(course.created_by_name ?? "").trim() || "your tutor";
    const tutorName = escapeHtml(tutorNameRaw);
    const courseShortName = String(course.short_name ?? "").trim();
    const tutorNameParts = tutorNameRaw.split(/\s+/).filter(Boolean);
    const tutorFirstName = tutorNameParts[0] ?? "Tutor";
    const tutorLastInitial =
      tutorNameParts.length > 1
        ? `${tutorNameParts[tutorNameParts.length - 1][0]}`
        : "";
    const isStandardClassTitle = /^class\s+\d+/i.test(classTitleRaw);
    const breakoutRoomName =
      courseShortName.length > 0
        ? `${tutorFirstName}${tutorLastInitial ? ` ${tutorLastInitial}` : ""}: ${courseShortName}`
        : "";
    const startLabel = escapeHtml(formatTorontoDateTime(classRow.starts_at));
    // Every reminder states the length: classes are not all the usual 60 minutes,
    // and a tutor who assumes they are leaves early.
    const durationLabel = `${classDurationMinutes(classRow.duration_hours)} minutes`;
    const durationHtmlLine = `<p><strong>Duration:</strong> ${escapeHtml(durationLabel)}</p>`;
    const durationDiscordLine = `**Duration:** ${escapeDiscordText(durationLabel)}`;
    let subject = "";
    let html = "";
    let discordContent = "";
    // Plain text for the course's chat on the website (web classes only).
    let courseChatContent = "";
    let executiveTutorContent = "";

    let voiceChannelLinkForTutor = "";

      if (isTutorEarlyAccessReminder) {
        if (discordRemindersEnabled && !discordReminderSkippedReason && discordGuildId && botUserId) {
          try {
            const tutorDiscordIdForChannel = course.created_by
              ? tutorDiscordIdById.get(course.created_by) ?? ""
              : "";
            if (tutorDiscordIdForChannel) {
              const liveCategoryId = await ensureLiveCategory();
              if (liveCategoryId) {
                const { data: existingLiveRow } = await adminClient
                  .from("discord_live_class_channels")
                  .select("id, discord_channel_id, deleted_at")
                  .eq("class_id", classRow.id)
                  .single();

                let liveChannelId = "";
                if (existingLiveRow && !existingLiveRow.deleted_at) {
                  liveChannelId = String(existingLiveRow.discord_channel_id ?? "").trim();
                }

                const existingChannel = liveChannelId
                  ? guildChannels.find((ch) => ch.id === liveChannelId)
                  : null;

                if (!existingChannel) {
                  const permissionOverwrites = buildLiveVoicePermissionOverwrites({
                    guildId: discordGuildId,
                    botUserId,
                    ceoRoleId,
                    cooRoleId,
                    shadowRoleIds,
                    tutorDiscordUserId: tutorDiscordIdForChannel,
                    trialDiscordUserIds: trialGuestsForClass(trialGuests, classRow.id, Date.now()),
                    extraMemberDiscordUserIds:
                      approvedExtraIdsByOwnerDiscordId.get(tutorDiscordIdForChannel) ?? [],
                    courseRoleId: null,
                  });
                  const zen = await prepareZenVoice(adminClient, classRow.course_id, permissionOverwrites);
                  const createdVoiceChannel = await createDiscordGuildChannel(discordGuildId, {
                    name: normalizeVoiceChannelName(courseTitleRaw, classRow.id),
                    type: discordVoiceChannelType,
                    parent_id: liveCategoryId,
                    permission_overwrites: zen.overwrites,
                  });
                  await zen.remember(createdVoiceChannel.id);
                  guildChannels.push(createdVoiceChannel);
                  liveChannelId = createdVoiceChannel.id;

                  const startsAtMs = new Date(classRow.starts_at).getTime();
                  const endsAt = new Date(classEndMs(startsAtMs, classRow.duration_hours));

                  if (existingLiveRow) {
                    await adminClient
                      .from("discord_live_class_channels")
                      .update({
                        discord_channel_id: liveChannelId,
                        tutor_discord_user_id: tutorDiscordIdForChannel,
                        starts_at: classRow.starts_at,
                        ends_at: endsAt.toISOString(),
                        deleted_at: null,
                      })
                      .eq("id", existingLiveRow.id);
                  } else {
                    await adminClient.from("discord_live_class_channels").insert({
                      class_id: classRow.id,
                      course_id: classRow.course_id,
                      discord_channel_id: liveChannelId,
                      tutor_discord_user_id: tutorDiscordIdForChannel,
                      starts_at: classRow.starts_at,
                      ends_at: endsAt.toISOString(),
                    });
                  }
                }

                if (liveChannelId) {
                  voiceChannelLinkForTutor = `https://discord.com/channels/${discordGuildId}/${liveChannelId}`;
                }
              }
            }
          } catch (error) {
            failedClasses.push({
              classId: classRow.id,
              reason: `Failed to prepare the live voice channel for tutor early access: ${
                error instanceof Error ? error.message : "Unknown Discord error."
              }`,
            });
          }
        }

        subject = `Class reminder: starts in 15 minutes (${course.title})`;
        html = `
        <p>Your class starts in <strong>15 minutes</strong>. Please join the voice channel now to prepare for your students.</p>
        <p><strong>Course:</strong> ${courseTitle}</p>
        <p><strong>${isStandardClassTitle ? classTitle : `Class: ${classTitle}`}</strong></p>
        <p><strong>Start time (${torontoTimeZone}):</strong> ${startLabel}</p>
        ${durationHtmlLine}
        ${voiceChannelLinkForTutor ? `<p><strong>Voice channel:</strong> <a href="${escapeHtml(voiceChannelLinkForTutor)}">${escapeHtml(voiceChannelLinkForTutor)}</a></p>` : ""}
      `;
      }

      if (isStandardReminder) {
        subject = `Class reminder: starts in ${reminderLabel} (${course.title})`;
        
        if (isWebClass) {
          html = `
        <p>Your class starts in <strong>${escapeHtml(reminderLabel)}</strong>.</p>
        <p><strong>Course:</strong> ${courseTitle}</p>
        <p><strong>${isStandardClassTitle ? classTitle : `Class: ${classTitle}`}</strong></p>
        <p><strong>Tutor:</strong> ${tutorName}</p>
        <p><strong>Start time (${torontoTimeZone}):</strong> ${startLabel}</p>
        ${durationHtmlLine}
        <p>This class meets on the <strong>YanLearn website</strong>. Sign in and join it here:</p>
        <p><a href="${escapeHtml(webClassUrl)}">${escapeHtml(webClassUrl)}</a></p>
        <p>Please be in the class 5 minutes before the start time.</p>
      `;
          courseChatContent = [
            `Your class starts in ${reminderLabel}.`,
            `Course: ${courseTitleRaw}`,
            isStandardClassTitle ? classTitleRaw : `Class: ${classTitleRaw}`,
            `Tutor: ${tutorNameRaw}`,
            `Start time (${torontoTimeZone}): ${formatTorontoDateTime(classRow.starts_at)}`,
            `Duration: ${durationLabel}`,
            `This class meets on the website. Join it here: ${webClassUrl}`,
            "Please be in the class 5 minutes before the start time.",
          ].join("\n");
        } else if (usesDiscordVoiceSystem) {
          // For Discord live system, don't include meeting details in non-5-minute reminders.
          html = `
        <p>Your class starts in <strong>${escapeHtml(reminderLabel)}</strong>.</p>
        <p><strong>Course:</strong> ${courseTitle}</p>
        <p><strong>${isStandardClassTitle ? classTitle : `Class: ${classTitle}`}</strong></p>
        <p><strong>Tutor:</strong> ${tutorName}</p>
        <p><strong>Start time (${torontoTimeZone}):</strong> ${startLabel}</p>
        ${durationHtmlLine}
        <p>This class will be held on <strong>Discord</strong>. Please make sure you have connected your Discord account in your profile and joined our Discord server.</p>
        <p>You will receive a notification in the Discord server with a link to the voice channel 5 minutes before the class starts. Please make sure to join the server if you haven't already.</p>
      `;
          discordContent = [
            `Your class starts in **${escapeDiscordText(reminderLabel)}**.`,
            `**Course:** ${escapeDiscordText(courseTitleRaw)}`,
            isStandardClassTitle ? `**${escapeDiscordText(classTitleRaw)}**` : `**Class:** ${escapeDiscordText(classTitleRaw)}`,
            `**Tutor:** ${escapeDiscordText(tutorNameRaw)}`,
            `**Start time:** ${formatDiscordTimestampWithRelative(classRow.starts_at)}`,
            durationDiscordLine,
            "This class will be held on **Discord**.",
            "You will receive a notification in this server with a link to the voice channel 5 minutes before the class starts.",
            "Please make sure you are in the voice channel 5 minutes before the start time."
          ].join("\n");
        } else {
          // Legacy system (Schoolhouse or CEO tutors)
          html = `
        <p>Your class starts in <strong>${escapeHtml(reminderLabel)}</strong>.</p>
        <p><strong>Course:</strong> ${courseTitle}</p>
        <p><strong>${isStandardClassTitle ? classTitle : `Class: ${classTitle}`}</strong></p>
        <p><strong>Tutor:</strong> ${tutorName}</p>
        <p><strong>Start time (${torontoTimeZone}):</strong> ${startLabel}</p>
        ${durationHtmlLine}
        ${
          isSchoolhouseClass
            ? `<p>Please attend the class 5 minutes before the start time on the Schoolhouse platform.</p>`
            : `<p>Please attend the class 5 minutes before the start time:</p>\n        <p>Zoom ID: ${escapeHtml(defaultZoomId)}<br/>Password: ${escapeHtml(defaultZoomPassword)}<br/>${breakoutRoomName
                ? `Breakout room: "${escapeHtml(breakoutRoomName)}"`
                : `Please join the breakout room that starts with "${escapeHtml(
                  `${tutorFirstName}${tutorLastInitial ? ` ${tutorLastInitial}` : ""}`
                )}" followed by the name of the course.`
              }</p>\n        <p><strong>Please join the breakout room immediately after joining the meeting. Do not stay in the main meeting room.</strong></p>\n        <p><strong>Please use your registered student name to log into Zoom, otherwise you may be removed by the administrator and bear the consequences of not being able to attend the class.</strong></p>`
        }
      `;
          const nonFounderDiscordInstruction = [
            "Please attend the class 5 minutes before the start time:",
            `Zoom ID: ${escapeDiscordText(defaultZoomId)}`,
            `Password: ${escapeDiscordText(defaultZoomPassword)}`,
            breakoutRoomName
              ? `Breakout room: "${escapeDiscordText(breakoutRoomName)}"`
              : `Please join the breakout room that starts with "${escapeDiscordText(
                `${tutorFirstName}${tutorLastInitial ? ` ${tutorLastInitial}` : ""}`
              )}" followed by the name of the course.`,
            "**Please join the breakout room immediately after joining the meeting. Do not stay in the main meeting room.**",
            "**Please use your registered student name to log into Zoom, otherwise you may be removed by the administrator and bear the consequences of not being able to attend the class.**",
          ].join("\n");

          discordContent = [
            `Your class starts in **${escapeDiscordText(reminderLabel)}**.`,
            `**Course:** ${escapeDiscordText(courseTitleRaw)}`,
            isStandardClassTitle ? `**${escapeDiscordText(classTitleRaw)}**` : `**Class:** ${escapeDiscordText(classTitleRaw)}`,
            `**Tutor:** ${escapeDiscordText(tutorNameRaw)}`,
            `**Start time:** ${formatDiscordTimestampWithRelative(classRow.starts_at)}`,
            durationDiscordLine,
            isSchoolhouseClass
              ? "Please attend the class 5 minutes before the start time on the Schoolhouse platform."
              : nonFounderDiscordInstruction,
          ].join("\n");
        }
      }

      if (reminderType === "five_minutes" && !isStandardReminder) {
        if (isWebClass) {
          courseChatContent = [
            `Your class starts in ${reminderLabel}. Join now: ${webClassUrl}`,
            `Course: ${courseTitleRaw}`,
            isStandardClassTitle ? classTitleRaw : `Class: ${classTitleRaw}`,
            `Duration: ${durationLabel}`,
          ].join("\n");
        } else if (usesDiscordVoiceSystem) {
          // For Discord live system, look up the voice channel created at the 15-minute mark.
          // If the 15-minute cron was missed, fall back to creating it now.
          let voiceChannelLink = "";

          if (discordRemindersEnabled && !discordReminderSkippedReason && discordGuildId) {
            try {
              const { data: existingLiveRow } = await adminClient
                .from("discord_live_class_channels")
                .select("id, discord_channel_id, deleted_at")
                .eq("class_id", classRow.id)
                .single();

              let liveChannelId = "";
              let channelFoundInDb = false;
              if (existingLiveRow && !existingLiveRow.deleted_at) {
                const recordedChannelId = String(existingLiveRow.discord_channel_id ?? "").trim();
                // Only reuse the recorded channel if it still exists in the guild. If it
                // was removed (e.g. deleted while the server was in a bad state), fall
                // through to recreate it below instead of pointing at a dead channel.
                if (recordedChannelId && guildChannels.some((ch) => ch.id === recordedChannelId)) {
                  liveChannelId = recordedChannelId;
                  channelFoundInDb = true;
                }
              }

              if (!liveChannelId && botUserId) {
                const tutorDiscordIdForFallback = course.created_by
                  ? tutorDiscordIdById.get(course.created_by) ?? ""
                  : "";
                if (tutorDiscordIdForFallback) {
                  const liveCategoryId = await ensureLiveCategory();
                  if (liveCategoryId) {
                    const permissionOverwrites = buildLiveVoicePermissionOverwrites({
                      guildId: discordGuildId,
                      botUserId,
                      ceoRoleId,
                      cooRoleId,
                      shadowRoleIds,
                      tutorDiscordUserId: tutorDiscordIdForFallback,
                      trialDiscordUserIds: trialGuestsForClass(trialGuests, classRow.id, Date.now()),
                      extraMemberDiscordUserIds:
                        approvedExtraIdsByOwnerDiscordId.get(tutorDiscordIdForFallback) ?? [],
                      courseRoleId:
                        discordCourseTargetByCourseId.get(classRow.course_id)?.roleId ?? null,
                    });
                    const zen = await prepareZenVoice(adminClient, classRow.course_id, permissionOverwrites);
                    const createdVoiceChannel = await createDiscordGuildChannel(discordGuildId, {
                      name: normalizeVoiceChannelName(courseTitleRaw, classRow.id),
                      type: discordVoiceChannelType,
                      parent_id: liveCategoryId,
                      permission_overwrites: zen.overwrites,
                    });
                    await zen.remember(createdVoiceChannel.id);
                    guildChannels.push(createdVoiceChannel);
                    liveChannelId = createdVoiceChannel.id;
                    const startsAtMs = new Date(classRow.starts_at).getTime();
                    const endsAt = new Date(classEndMs(startsAtMs, classRow.duration_hours));
                    if (existingLiveRow) {
                      await adminClient
                        .from("discord_live_class_channels")
                        .update({
                          discord_channel_id: liveChannelId,
                          tutor_discord_user_id: tutorDiscordIdForFallback,
                          starts_at: classRow.starts_at,
                          ends_at: endsAt.toISOString(),
                          deleted_at: null,
                        })
                        .eq("id", existingLiveRow.id);
                    } else {
                      await adminClient.from("discord_live_class_channels").insert({
                        class_id: classRow.id,
                        course_id: classRow.course_id,
                        discord_channel_id: liveChannelId,
                        tutor_discord_user_id: tutorDiscordIdForFallback,
                        starts_at: classRow.starts_at,
                        ends_at: endsAt.toISOString(),
                      });
                    }
                  }
                }
              }

              if (liveChannelId && channelFoundInDb && botUserId) {
                const tutorDiscordIdForUpdate = course.created_by
                  ? tutorDiscordIdById.get(course.created_by) ?? ""
                  : "";
                if (tutorDiscordIdForUpdate) {
                  const fullPermissionOverwrites = buildLiveVoicePermissionOverwrites({
                    guildId: discordGuildId,
                    botUserId,
                    ceoRoleId,
                    cooRoleId,
                    shadowRoleIds,
                    tutorDiscordUserId: tutorDiscordIdForUpdate,
                    trialDiscordUserIds: trialGuestsForClass(trialGuests, classRow.id, Date.now()),
                    extraMemberDiscordUserIds:
                      approvedExtraIdsByOwnerDiscordId.get(tutorDiscordIdForUpdate) ?? [],
                    courseRoleId:
                      discordCourseTargetByCourseId.get(classRow.course_id)?.roleId ?? null,
                  });
                  const zen = await prepareZenVoice(adminClient, classRow.course_id, fullPermissionOverwrites);
                  await zen.remember(liveChannelId);
                  await updateDiscordChannel(liveChannelId, {
                    permission_overwrites: zen.overwrites,
                  });
                }
              }

              if (liveChannelId) {
                voiceChannelLink = `https://discord.com/channels/${discordGuildId}/${liveChannelId}`;
              }
            } catch (error) {
              failedClasses.push({
                classId: classRow.id,
                reason: `Failed to prepare the live voice channel for the 5-minute reminder: ${
                  error instanceof Error ? error.message : "Unknown Discord error."
                }`,
              });
            }
          }

          // An empty link still has to read as empty so the failure check below fires.
          discordContent = voiceChannelLink
            ? `${voiceChannelLink}\n${durationDiscordLine}`
            : "";
        } else {
          // Legacy system
          const fiveMinBreakoutInstruction = breakoutRoomName
            ? `\nBreakout room: "${escapeDiscordText(breakoutRoomName)}"`
            : `\nPlease join the breakout room that starts with "${escapeDiscordText(
                `${tutorFirstName}${tutorLastInitial ? ` ${tutorLastInitial}` : ""}`
              )}" followed by the name of the course.`;
          const nonFounderFiveMinInstruction = [
            `Please join the meeting immediately:`,
            `Zoom ID: ${escapeDiscordText(defaultZoomId)}`,
            `Password: ${escapeDiscordText(defaultZoomPassword)}${fiveMinBreakoutInstruction}`,
            `**Please join the breakout room immediately after joining the meeting. Do not stay in the main meeting room.**`,
            `**Please use your registered student name to log into Zoom, otherwise you may be removed by the administrator and bear the consequences of not being able to attend the class.**`,
          ].join("\n");

          discordContent = [
            `Your class starts in **${escapeDiscordText(reminderLabel)}**.`,
            `**Course:** ${escapeDiscordText(courseTitleRaw)}`,
            isStandardClassTitle ? `**${escapeDiscordText(classTitleRaw)}**` : `**Class:** ${escapeDiscordText(classTitleRaw)}`,
            `**Tutor:** ${escapeDiscordText(tutorNameRaw)}`,
            `**Start time:** ${formatDiscordTimestampWithRelative(classRow.starts_at)}`,
            durationDiscordLine,
            isSchoolhouseClass
              ? "Please join the meeting on the Schoolhouse platform immediately!"
              : nonFounderFiveMinInstruction,
          ].join("\n");
        }
      }

      const tutorDiscordId = course.created_by
        ? tutorDiscordIdById.get(course.created_by) ?? ""
        : "";
      if (tutorDiscordId) {
        let contactInstruction = "";
        // The homework nudge is about who is teaching, not where; the
        // Schoolhouse line only applies while the class is still there.
        if (isFounderTaughtClass && reminderType === "one_hour") {
          contactInstruction = "Please remember to mark the students' homework!";
        } else if (isSchoolhouseClass && reminderType === "fifteen_minutes") {
          contactInstruction = "Please join the meeting via Schoolhouse!";
        } else if (isTutorEarlyAccessReminder) {
          contactInstruction = voiceChannelLinkForTutor
            ? `Please join the voice channel now to prepare for your students: ${voiceChannelLinkForTutor}`
            : "Please prepare for your class starting in 15 minutes.";
        } else if (founderRoleId) {
          if (reminderType === "twenty_four_hours" || reminderType === "six_hours") {
            contactInstruction =
              `If you are unable to make it to the class, you have to contact a founder as soon as possible.`;
          } else if (reminderType === "one_hour") {
            contactInstruction =
              `If you are unable to make it to the class, contact a founder immediately.`;
          }
        }
        if (reminderType === "five_minutes") {
          contactInstruction = isWebClass
            ? `Please join the class on the website: ${webClassUrl} You can start immediately at the start time and you do not have to wait for your students.`
            : "Please join the meeting. You can start immediately at the start time and you do not have to wait for your students.";
        }

        executiveTutorContent = [
          `<@${tutorDiscordId}> Your **${escapeDiscordText(classTitleOrdinalRaw)}** for **${escapeDiscordText(courseTitleRaw)}** is starting in ${escapeDiscordText(reminderLabel)}.${contactInstruction ? ` ${contactInstruction}` : ""}`,
          `${durationDiscordLine} — please stay until at least the last 5 minutes of class.`,
          !isFounderTaughtClass && !usesDiscordVoiceSystem && !isWebClass ? "Please join the breakout room immediately after joining the meeting. Do not stay in the main meeting room." : "",
          webMeetingsInviteLine({ isWebClass, founderTaught: isFounderTaughtClass, reminderType }),
        ].filter(Boolean).join("\n");
      }

    const recipientList = Array.from(recipients).sort();
    const failedRecipients: { email: string; reason: string }[] = [];
    let successfulSends = 0;

    if (emailRemindersEnabled && recipientList.length > 0) {
      // One BCC'd email per class instead of one send per recipient.
      const { sentCount, failed } = await sendBccEmail(
        recipientList,
        subject,
        html
      );
      successfulSends += sentCount;
      failedRecipients.push(...failed);
    }

    if (failedRecipients.length > 0) {
      failedClasses.push({
        classId: classRow.id,
        reason: `Failed recipients: ${failedRecipients
          .map((item) => `${item.email} (${item.reason})`)
          .join("; ")}`,
      });
    }

    if (successfulSends > 0) {
      sentClassCount += 1;
      sentEmailCount += successfulSends;
      wasAnyReminderSent = true;
    }

    if (shouldSendCourseDiscordReminder) {
      if (!discordContent.trim()) {
        failedClasses.push({
          classId: classRow.id,
          reason: "Could not build Discord live voice channel link for reminder.",
        });
      } else {
      const discordTarget = discordCourseTargetByCourseId.get(classRow.course_id);
      if (!discordTarget) {
        failedClasses.push({
          classId: classRow.id,
          reason: `Missing Discord course channel or role mapping for course "${course.title}".`,
        });
      } else {
        try {
          const message = `<@&${discordTarget.roleId}>\n${discordContent}`;
          await sendDiscordCourseReminderMessage(
            discordTarget.channelId,
            discordTarget.roleId,
            message
          );
          sentDiscordReminderCount += 1;
          wasAnyReminderSent = true;
          await sleep(150);
        } catch (error) {
          failedClasses.push({
            classId: classRow.id,
            reason: `Failed Discord reminder send: ${error instanceof Error
              ? error.message
              : "Unknown Discord message send failure."
              }`,
          });
        }
      }
      }
    }

    // A web course's channel reminder goes to its chat on the website instead.
    if (shouldSendCourseChatReminder) {
      if (!courseChatContent.trim()) {
        failedClasses.push({
          classId: classRow.id,
          reason: "Could not build the website chat reminder.",
        });
      } else if (await postSystemChatMessage(adminClient, classRow.course_id, courseChatContent)) {
        sentCourseChatReminderCount += 1;
        wasAnyReminderSent = true;
      } else {
        failedClasses.push({
          classId: classRow.id,
          reason: `Failed to post the class reminder in the website chat of "${course.title}".`,
        });
      }
    }

    // Send executive reminder to the executives channel with a tutor user mention.
    if (
      shouldSendExecutiveTutorReminder &&
      discordReminderDeliveryEnabled &&
      executivesChannelId &&
      executiveTutorContent
    ) {
      const tutorDiscordId = course.created_by
          ? tutorDiscordIdById.get(course.created_by) ?? ""
          : "";
        if (tutorDiscordId) {
          try {
            await sendDiscordUserMentionMessage(
              executivesChannelId,
              tutorDiscordId,
              executiveTutorContent
            );
            sentDiscordFollowUpCount += 1;
            wasAnyReminderSent = true;
            await sleep(150);
          } catch (error) {
            failedClasses.push({
              classId: classRow.id,
              reason: `Failed Discord executive reminder send: ${error instanceof Error
                ? error.message
                : "Unknown Discord executive reminder send failure."
                }`,
            });
          }
        }
    }

    if (
      shouldSendFounderChannelReminder &&
      managementChannelId &&
      founderRoleId
    ) {
      let founderContent = "";

      const pingRoleId = cooRoleId || founderRoleId;

      if (reminderType === "ten_minutes") {
        founderContent = [
          `<@&${pingRoleId}> A class is starting in **10 minutes**.`,
          `**Course:** ${escapeDiscordText(courseTitleRaw)}`,
          isStandardClassTitle ? `**${escapeDiscordText(classTitleRaw)}**` : `**Class:** ${escapeDiscordText(classTitleRaw)}`,
          `**Tutor:** ${escapeDiscordText(tutorNameRaw)}`,
          `**Start time:** ${formatDiscordTimestampWithRelative(classRow.starts_at)}`,
          durationDiscordLine,
        ].join("\n");
      } else {
        founderContent = [
          `<@&${pingRoleId}> A class is starting in **1 hour**.`,
          `**Course:** ${escapeDiscordText(courseTitleRaw)}`,
          isStandardClassTitle ? `**${escapeDiscordText(classTitleRaw)}**` : `**Class:** ${escapeDiscordText(classTitleRaw)}`,
          `**Tutor:** ${escapeDiscordText(tutorNameRaw)}`,
          `**Start time:** ${formatDiscordTimestampWithRelative(classRow.starts_at)}`,
          durationDiscordLine,
        ].join("\n");
      }

      try {
        await sendDiscordCourseReminderMessage(
          managementChannelId,
          founderRoleId,
          founderContent
        );
        sentDiscordFollowUpCount += 1;
        wasAnyReminderSent = true;
        await sleep(150);
      } catch (error) {
        failedClasses.push({
          classId: classRow.id,
          reason: `Failed Discord founder channel reminder send: ${error instanceof Error
            ? error.message
            : "Unknown Discord founder channel reminder send failure."
            }`,
        });
      }
    }
    if (wasAnyReminderSent) {
      await adminClient.from("class_reminder_logs").insert({
        class_id: classRow.id,
        reminder_type: reminderType,
      });
    }
  }

  let githubSync: GithubSyncResult | null = null;
  try {
    // Resume after the last version-era deployment without replaying the backlog.
    githubSync = await runGithubSync({ sinceCommit: "fa94ba36e9eeb01b1d17775ee39a0b347515f062" });
      
      // Update daily fundraising total
      const raised = await fetchFundraisingRaisedAmount();
      if (raised !== null) {
        const nowStr = new Date().toLocaleString("en-US", {
          timeZone: "America/Toronto",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        });
        const [month, day, year] = nowStr.split("/");
        const today = `${year}-${month}-${day}`;
        await adminClient.from("daily_donations").upsert({ date: today, amount: raised }, { onConflict: "date" });
      }

  } catch (error) {
    console.error("Failed to post commits from cron:", error);
    githubSync = {
      success: false,
      processed: 0,
      skippedReason: null,
      errors: [
        error instanceof Error
          ? error.message
          : "Unknown runtime exception in commit announcements",
      ],
    };
  }

  // Student-facing schedule digests. Executives already get a message per edit
  // from the course-change notifications; students instead get one coalesced
  // summary of the NET schedule change, once the schedule has stopped moving.
  // See src/lib/courseScheduleDigest.ts for why this diffs state rather than
  // reacting to edit events.
  const scheduleDigests: {
    sentCourses: number;
    emailRecipients: number;
    discordMessages: number;
    settling: number;
    revertedWithoutNotice: number;
    errors: string[];
  } = {
    sentCourses: 0,
    emailRecipients: 0,
    discordMessages: 0,
    settling: 0,
    revertedWithoutNotice: 0,
    errors: [],
  };

  try {
    const digestNowMs = Date.now();
    const { data: digestCourses, error: digestCoursesError } = await adminClient
      .from("courses")
      .select(
        "id, title, is_completed, meeting_method, course_classes(id, title, starts_at, duration_hours)"
      )
      .is("deleted_at", null)
      .not("unlisted", "is", true);

    if (digestCoursesError) {
      scheduleDigests.errors.push(
        `Failed to load courses for schedule digests: ${digestCoursesError.message}`
      );
    } else {
      // Only courses still running: a finished course's schedule is history, and
      // a course that has not started yet has no students to disorient.
      const ongoingCourses = (digestCourses ?? []).filter((course) => {
        if (course.is_completed) {
          return false;
        }
        const classRows = (course.course_classes ?? []) as {
          starts_at: string;
          duration_hours: number | string | null;
        }[];
        return courseHasFutureClass(classRows, digestNowMs);
      });

      if (ongoingCourses.length > 0) {
        const digestCourseIds = ongoingCourses.map((course) => String(course.id));
        const { data: stateRows, error: stateError } = await adminClient
          .from("course_schedule_notifications")
          .select("course_id, observed_schedule, observed_at, notified_schedule")
          .in("course_id", digestCourseIds);

        if (stateError) {
          // Missing table (migration not applied) must not send a flood of
          // digests, nor break the tick.
          scheduleDigests.errors.push(
            `Failed to load schedule digest state (is the migration applied?): ${stateError.message}`
          );
        } else {
          const stateByCourseId = new Map(
            (stateRows ?? []).map((row) => [String(row.course_id), row])
          );

          const { data: digestEnrollments } = await adminClient
            .from("course_enrollments")
            .select("course_id, student_email")
            .in("course_id", digestCourseIds);

          const digestEmailsByCourseId = new Map<string, string[]>();
          for (const row of digestEnrollments ?? []) {
            const email = String(row.student_email ?? "").trim();
            if (!email) {
              continue;
            }
            const courseId = String(row.course_id);
            const list = digestEmailsByCourseId.get(courseId) ?? [];
            list.push(email);
            digestEmailsByCourseId.set(courseId, list);
          }

          for (const course of ongoingCourses) {
            const courseId = String(course.id);
            const classRows = (course.course_classes ?? []) as {
              id: string;
              title: string | null;
              starts_at: string;
              duration_hours: number | string | null;
            }[];
            const current = buildScheduleSnapshot(classRows);
            const titles = Object.fromEntries(
              classRows.map((row) => [
                String(row.id),
                String(row.title ?? "").trim() || "A class",
              ])
            );

            const state = stateByCourseId.get(courseId);
            const observed = parseScheduleSnapshot(state?.observed_schedule);
            const notified = parseScheduleSnapshot(state?.notified_schedule);
            const observedAtMs = state?.observed_at
              ? new Date(String(state.observed_at)).getTime()
              : null;

            // First sighting: adopt the schedule silently so deploying this does
            // not announce every course's existing schedule as a change.
            if (!state || !notified) {
              await adminClient.from("course_schedule_notifications").upsert(
                {
                  course_id: courseId,
                  observed_schedule: current,
                  observed_at: new Date(digestNowMs).toISOString(),
                  notified_schedule: current,
                  notified_at: new Date(digestNowMs).toISOString(),
                  updated_at: new Date(digestNowMs).toISOString(),
                },
                { onConflict: "course_id" }
              );
              continue;
            }

            // Still moving: restart the quiet period and say nothing yet.
            if (!schedulesMatch(observed, current)) {
              scheduleDigests.settling += 1;
              await adminClient
                .from("course_schedule_notifications")
                .update({
                  observed_schedule: current,
                  observed_at: new Date(digestNowMs).toISOString(),
                  updated_at: new Date(digestNowMs).toISOString(),
                })
                .eq("course_id", courseId);
              continue;
            }

            if (!hasSettled(digestNowMs, observedAtMs)) {
              continue;
            }

            const changes = diffSchedules(notified, current, titles, digestNowMs);

            if (changes.length === 0) {
              // Everything that changed has been undone, or only affected
              // classes already taught. Adopt the schedule without telling anyone.
              if (!schedulesMatch(notified, current)) {
                scheduleDigests.revertedWithoutNotice += 1;
              }
              await adminClient
                .from("course_schedule_notifications")
                .update({
                  notified_schedule: current,
                  notified_at: new Date(digestNowMs).toISOString(),
                  updated_at: new Date(digestNowMs).toISOString(),
                })
                .eq("course_id", courseId);
              continue;
            }

            const courseTitleRaw = String(course.title ?? "").trim() || "your course";
            const emailLines = formatScheduleChangeLines(changes, formatTorontoDateTime);
            const discordLines = formatScheduleChangeLines(
              changes,
              formatDiscordTimestampWithRelative
            );

            const recipients = Array.from(
              new Set(
                (digestEmailsByCourseId.get(courseId) ?? []).map((email) =>
                  email.toLowerCase()
                )
              )
            );

            if (emailRemindersEnabled && recipients.length > 0) {
              const html = `<p>Hi there,</p>
<p>The schedule for <strong>${escapeHtml(courseTitleRaw)}</strong> has been updated:</p>
<ul>${emailLines.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>
<p>All times are ${torontoTimeZone}. You can see the full schedule on the website.</p>
<p>Thanks,<br/>The YanLearn Team</p>`;
              const { sentCount, failed } = await sendBccEmail(
                recipients,
                `Schedule update: ${courseTitleRaw}`,
                html
              );
              scheduleDigests.emailRecipients += sentCount;
              for (const failure of failed) {
                scheduleDigests.errors.push(
                  `Schedule digest email to ${failure.email} failed: ${failure.reason}`
                );
              }
            }

            const discordTarget = discordCourseTargetByCourseId.get(courseId);
            if (usesWebMeetings(course)) {
              // A web course is told in its chat on the website, in plain text.
              const posted = await postSystemChatMessage(
                adminClient,
                courseId,
                [
                  `Schedule update for ${courseTitleRaw} (times are ${torontoTimeZone}):`,
                  ...emailLines.map((line) => `• ${line}`),
                ].join("\n")
              );
              if (!posted) {
                scheduleDigests.errors.push(
                  `Schedule digest chat message for "${courseTitleRaw}" failed.`
                );
              }
            } else if (discordReminderDeliveryEnabled && discordTarget) {
              try {
                await sendDiscordCourseReminderMessage(
                  discordTarget.channelId,
                  discordTarget.roleId,
                  [
                    `<@&${discordTarget.roleId}> **Schedule update for ${courseTitleRaw}**`,
                    "",
                    ...discordLines.map((line) => `• ${line}`),
                  ].join("\n")
                );
                scheduleDigests.discordMessages += 1;
                await sleep(150);
              } catch (error) {
                scheduleDigests.errors.push(
                  `Schedule digest Discord message for "${courseTitleRaw}" failed: ${error instanceof Error ? error.message : "Unknown error"}`
                );
              }
            }

            scheduleDigests.sentCourses += 1;
            await adminClient
              .from("course_schedule_notifications")
              .update({
                notified_schedule: current,
                notified_at: new Date(digestNowMs).toISOString(),
                updated_at: new Date(digestNowMs).toISOString(),
              })
              .eq("course_id", courseId);
          }
        }
      }
    }
  } catch (error) {
    scheduleDigests.errors.push(
      `Schedule digest pass failed: ${error instanceof Error ? error.message : "Unknown error"}`
    );
  }

  // --- Pending window --------------------------------------------------------------
  // An executive still Pending six months after being promoted becomes a
  // student again (pendingExecutives.ts). The next tick's Discord sync moves
  // their roles.
  let pendingDemotions: PendingDemotionResult = { demotedUserIds: [], errors: [] };
  try {
    pendingDemotions = await demoteExpiredPendingExecutives(adminClient, Date.now());
  } catch (error) {
    pendingDemotions.errors.push(
      `Pending window pass failed: ${error instanceof Error ? error.message : "Unknown error"}`
    );
  }

  // --- Post-course feedback ------------------------------------------------------
  // Once a course's last class has ended, email its students one invitation
  // to the optional feedback form (COURSE_FEEDBACK.md). Each course is claimed
  // before sending, so an overlapping tick cannot send it twice.
  let feedbackInvites: FeedbackInviteResult = { invitedCourseIds: [], emailRecipients: 0, errors: [] };
  if (emailRemindersEnabled) {
    try {
      feedbackInvites = await sendFeedbackInvites(adminClient, Date.now(), torontoTimeZone);
    } catch (error) {
      feedbackInvites.errors.push(
        `Feedback invitation pass failed: ${error instanceof Error ? error.message : "Unknown error"}`
      );
    }
  }

  // --- Schedule reports ----------------------------------------------------------
  // Fix each newly opened course's published schedule, and once a course has
  // ended email management how its classes compared with it (SCHEDULE_REPORTS.md).
  let scheduleReports: ScheduleReportResult = { publishedCourseIds: [], reportedCourseIds: [], errors: [] };
  try {
    scheduleReports = await runScheduleReports(adminClient, Date.now(), {
      timeZone: torontoTimeZone,
      emailEnabled: emailRemindersEnabled,
    });
  } catch (error) {
    scheduleReports.errors.push(
      `Schedule report pass failed (is the migration applied?): ${error instanceof Error ? error.message : "Unknown error"}`
    );
  }

  // --- YanLearn Recorder ---------------------------------------------------------
  // Recordings live for 7 days after upload; delete the ones past that. Then,
  // at each class's five-minute deadline, check that the tutor's recorder is
  // open (mandatory from 2026-09-09) and warn the executives once if not.
  let recordingExpiry: RecordingExpiryResult = { expiredCount: 0, failedUploadCount: 0, errors: [] };
  try {
    recordingExpiry = await expireClassRecordings(adminClient, Date.now());
  } catch (error) {
    recordingExpiry.errors.push(
      `Recording expiry pass failed: ${error instanceof Error ? error.message : "Unknown error"}`
    );
  }

  let recordingAnnouncements: RecordingAnnouncementRetryResult = {
    announcedCount: 0,
    errors: [],
  };
  try {
    recordingAnnouncements = await retryPendingRecordingAnnouncements(adminClient);
  } catch (error) {
    recordingAnnouncements.errors.push(
      `Recording announcement pass failed: ${error instanceof Error ? error.message : "Unknown error"}`
    );
  }

  const recorderNotOpenWarnings: { warnedClassIds: string[]; errors: string[] } = {
    warnedClassIds: [],
    errors: [],
  };
  try {
    const recorderNowMs = Date.now();
    // Wider than the one-minute cadence so a delayed tick cannot skip a deadline;
    // the reminder log keeps a class from being warned about twice.
    const recorderTickWindowMs = 2 * 60 * 1000;
    const { data: startingClasses } = await adminClient
      .from("course_classes")
      .select("id, title, starts_at, course:courses(id, title, created_by, deleted_at, recordings_enabled, meeting_method)")
      .gte("starts_at", new Date(recorderNowMs + recorderRequiredOpenBeforeStartMs - recorderTickWindowMs).toISOString())
      .lte("starts_at", new Date(recorderNowMs + recorderRequiredOpenBeforeStartMs).toISOString());

    for (const classRow of startingClasses ?? []) {
      const course = readCourse(classRow.course as ClassRow["course"]) as
        | (CourseRow & { deleted_at?: string | null })
        | null;
      const tutorId = String(course?.created_by ?? "").trim();
      if (!course || course.deleted_at || !tutorId) {
        continue;
      }
      // A course that is not recorded exempts its tutor from the recorder, so
      // there is nothing to warn them about.
      if ((course as { recordings_enabled?: boolean | null }).recordings_enabled === false) {
        continue;
      }
      // A class on the website is recorded by the media server, never by
      // YanLearn Recorder, whatever live channel row it may still have.
      if (usesWebMeetings(course)) {
        continue;
      }
      const startsAtMs = new Date(String(classRow.starts_at)).getTime();
      if (!Number.isFinite(startsAtMs)) {
        continue;
      }

      // Only classes taught in Discord voice have a live channel row; legacy
      // Zoom courses are exempt from the recorder.
      const { data: liveChannelRow } = await adminClient
        .from("discord_live_class_channels")
        .select("id")
        .eq("class_id", classRow.id)
        .maybeSingle();
      if (!liveChannelRow) {
        continue;
      }

      const [{ data: warnedRow }, { data: recorderSessionRow }] = await Promise.all([
        adminClient
          .from("class_reminder_logs")
          .select("id")
          .eq("class_id", classRow.id)
          .eq("reminder_type", recorderNotOpenReminderType)
          .maybeSingle(),
        adminClient
          .from("recorder_class_sessions")
          .select("first_seen_at")
          .eq("class_id", classRow.id)
          .eq("tutor_id", tutorId)
          .maybeSingle(),
      ]);
      const firstSeenMs = recorderSessionRow?.first_seen_at
        ? new Date(String(recorderSessionRow.first_seen_at)).getTime()
        : null;
      if (
        !shouldWarnRecorderNotOpen({
          nowMs: recorderNowMs,
          startsAtMs,
          firstSeenMs,
          alreadyWarned: Boolean(warnedRow),
          tickIntervalMs: recorderTickWindowMs,
        })
      ) {
        continue;
      }

      const { error: logError } = await adminClient
        .from("class_reminder_logs")
        .insert({ class_id: classRow.id, reminder_type: recorderNotOpenReminderType });
      if (logError) {
        // A concurrent tick already claimed this warning.
        continue;
      }

      if (executivesChannelId) {
        const { data: tutorRow } = await adminClient
          .from("app_users")
          .select("full_name, email, discord_user_id")
          .eq("id", tutorId)
          .maybeSingle();
        const tutorDiscordId = String(tutorRow?.discord_user_id ?? "").trim();
        const tutorLabel = tutorDiscordId
          ? `<@${tutorDiscordId}>`
          : `**${escapeDiscordText(String(tutorRow?.full_name || tutorRow?.email || "A tutor"))}**`;
        const detail =
          firstSeenMs === null
            ? "YanLearn Recorder is **not open**. Open it and sign in now."
            : "YanLearn Recorder was opened **after the five-minute deadline**. Keep it open and ready to record.";
        const warningContent = `${tutorLabel} ${detail} **${escapeDiscordText(String(course.title ?? ""))}** — ${escapeDiscordText(String(classRow.title ?? ""))} starts ${formatDiscordTimestampWithRelative(startsAtMs)}. This class requires recording; YanLearn Recorder must be open at least **5 minutes before the start** and kept running throughout the class.`;
        try {
          if (tutorDiscordId) {
            await sendDiscordUserMentionMessage(executivesChannelId, tutorDiscordId, warningContent);
          } else {
            await sendDiscordChannelMessage(executivesChannelId, warningContent);
          }
        } catch (error) {
          recorderNotOpenWarnings.errors.push(
            `Recorder warning for class ${classRow.id} failed: ${error instanceof Error ? error.message : "Unknown error"}`
          );
        }
      }
      recorderNotOpenWarnings.warnedClassIds.push(String(classRow.id));
    }
  } catch (error) {
    recorderNotOpenWarnings.errors.push(
      `Recorder compliance pass failed: ${error instanceof Error ? error.message : "Unknown error"}`
    );
  }

  // Includes channels created/recovered this tick and restores Zen-owned mutes
  // after class cleanup. The lease prevents concurrent toggles racing restores.
  try {
    const zen = await syncZenMode(adminClient);
    for (const reason of zen.problems) failedClasses.push({ classId: "zen-mode", reason });
  } catch (error) {
    if (!(error instanceof ZenBusyError)) failedClasses.push({ classId: "zen-mode", reason: error instanceof Error ? error.message : "Zen mode sync failed." });
  }
  // All channel creation/recovery and breakout cleanup must finish before this
  // pass. Never use guildChannels here: it still contains channels we deleted.
  let deletedLiveCategoryIds: string[] = [];
  if (discordRemindersEnabled && !discordReminderSkippedReason && discordGuildId) {
    try {
      deletedLiveCategoryIds = await deleteEmptyLiveCategories({
        listChannels: () => listDiscordGuildChannels(discordGuildId),
        deleteChannel: deleteDiscordChannel,
        hasClassesInLiveWindow: classesInLiveWindow.length > 0,
        categoryName: defaultLiveCategoryName,
      });
    } catch (error) {
      liveChannelCleanupErrors.push(`Live category cleanup failed: ${error instanceof Error ? error.message : "Unknown error"}`);
    }
  }
  // Diagnostics expire independently of whether a recorder ever reconnects.
  let recorderDiagnosticsCleanupError: string | null = null;
  try {
    const { error } = await adminClient.from("recorder_diagnostics")
      .delete().lt("received_at", new Date(Date.now() - recorderDiagnosticsRetentionMs).toISOString());
    if (error) recorderDiagnosticsCleanupError = "Could not expire recorder diagnostics.";
  } catch {
    recorderDiagnosticsCleanupError = "Could not expire recorder diagnostics.";
  }
  return NextResponse.json({
    tutorChatHalfStrikes,
    feedbackInvites,
    scheduleReports,
    pendingDemotions,
    recorderDiagnosticsCleanupError,
    recordingExpiry,
    recordingAnnouncements,
    recorderNotOpenWarnings,
    sentClassCount,
    sentEmailCount,
    sentDiscordReminderCount,
    sentCourseChatReminderCount,
    discordRetirement,
    sentDiscordFollowUpCount,
    scheduleDigests,
    autoClosedMeetingsCount: autoCloseResult.closedCount,
    autoCloseErrors: autoCloseResult.errors,
    failedClasses,
    liveChannelRecovery,
    deletedLiveCategoryIds,
    liveChannelCleanupErrors,
    attendanceRecorded,
    tutorLeftEarlyWarnings,
    tutorNotJoinedWarnings,
    tutorStillNotJoinedWarnings,
    studentsNotJoinedWarnings,
    absenceFollowUps,
    timezone: torontoTimeZone,
    reminderSkippedReason,
    discordReminderSkippedReason,
    discordSync,
    githubSync,
  });
}

// I will patch the bottom of the file
