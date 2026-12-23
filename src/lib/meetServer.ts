import crypto from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  AccessToken,
  EgressClient,
  EgressStatus,
  EncodedFileOutput,
  EncodedFileType,
  EncodingOptionsPreset,
  S3Upload,
  TrackSource,
  type ParticipantInfo,
} from "livekit-server-sdk";
import { getAdminClient, type SessionUser } from "@/lib/authServer";
import { classEndMs } from "@/lib/classTiming";
import {
  accessCourseColumns,
  canRunCourse,
  courseRoleOf,
  isUuid,
  type AccessCourse,
  type CourseRole,
} from "@/lib/courseAccess";
import { clampBreakoutRoomCount, maxBreakoutRooms, splitIntoBreakoutRooms } from "@/lib/breakoutRooms";
import {
  breakoutRoomName,
  livekitApiKey,
  livekitApiSecret,
  livekitApiUrl,
  livekitUrl,
  mainRoomName,
  webMeetingsConfigured,
} from "@/lib/meetConfig";
import { nudgeClassRooms, roomService } from "@/lib/meetNudge";
import { usesWebMeetings } from "@/lib/meetingMethod";
import {
  identityUserId,
  meetingOpensAtMs,
  meetingPermissions,
  meetingWindow,
  participantIdentity,
  readRoomKey,
  type PublishSource,
  canJoinDiscreetly,
  discreetPermissions,
  practicePermissions,
  practiceRoomEmptyTimeoutSeconds,
  practiceRoomMaxParticipants,
  practiceRoomName,
  practiceTokenTtl,
  recordingIsDue,
  recordingStartsAtMs,
} from "@/lib/meetRules";
import { buildRecordingStoragePath, markRecordingReady } from "@/lib/recordings";
import { recordingsBucket } from "@/lib/recordingStorage";
import { postSystemChatMessage } from "@/lib/courseChatServer";
import {
  defaultBoardState,
  maxOpsPerRequest,
  readBoardOp,
  readBoardState,
  type BoardOp,
  type BoardState,
} from "@/lib/whiteboard";

/**
 * Classes that meet on the website: access, tokens for the media server,
 * breakout rooms, the whiteboard log, Zen mode, attendance and recording.
 * The rules are in meetRules.ts; this file is the database and media-server
 * work. See WEB_MEETINGS.md.
 */

export class MeetError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

type Lesson = {
  id: string;
  title: string;
  starts_at: string;
  duration_hours: number | string | null;
  course: AccessCourse;
};

export type MeetAccess = {
  db: SupabaseClient;
  user: SessionUser;
  lesson: Lesson;
  role: CourseRole;
  /** Tutors, and management standing in: may present, write and run rooms. */
  staff: boolean;
  startsAtMs: number;
  endMs: number;
};

const sourceOf: Record<PublishSource, TrackSource> = {
  camera: TrackSource.CAMERA,
  microphone: TrackSource.MICROPHONE,
  screen_share: TrackSource.SCREEN_SHARE,
  screen_share_audio: TrackSource.SCREEN_SHARE_AUDIO,
};

const permissionFor = (staff: boolean, zen: boolean) => {
  const rules = meetingPermissions({ staff, zen });
  return { ...rules, canPublishSources: rules.canPublishSources.map((source) => sourceOf[source]) };
};

export const getMeetAccess = async (
  user: SessionUser | null,
  classId: string,
  { requireOpen = true }: { requireOpen?: boolean } = {}
): Promise<MeetAccess> => {
  if (!user) throw new MeetError("Sign in to YanLearn to join your class.", 401);
  if (!isUuid(classId)) throw new MeetError("Class not found.", 404);
  const db = getAdminClient();
  const { data, error } = await db
    .from("course_classes")
    .select(`id, title, starts_at, duration_hours, course:courses!inner(${accessCourseColumns})`)
    .eq("id", classId)
    .maybeSingle();
  if (error) throw new MeetError("Could not load the class.", 503);
  const lesson = data as unknown as Lesson | null;
  if (!lesson || lesson.course.deleted_at) throw new MeetError("Class not found.", 404);

  let enrolled = false;
  if (courseRoleOf(user, lesson.course, false) === null) {
    const { data: row } = await db
      .from("course_enrollments")
      .select("id")
      .eq("course_id", lesson.course.id)
      .eq("student_id", user.id)
      .maybeSingle();
    enrolled = Boolean(row);
  }
  const role = courseRoleOf(user, lesson.course, enrolled);
  if (!role) throw new MeetError("You are not enrolled in this course.", 403);
  if (!usesWebMeetings(lesson.course)) {
    throw new MeetError("This class meets on Discord, not on the website.", 409);
  }
  if (!webMeetingsConfigured()) {
    throw new MeetError("Website classes are not set up yet. Please tell YanLearn management.", 503);
  }
  const staff = canRunCourse(role);
  const startsAtMs = new Date(lesson.starts_at).getTime();
  const endMs = classEndMs(startsAtMs, lesson.duration_hours);
  if (requireOpen) {
    const window = meetingWindow({ nowMs: Date.now(), startsAtMs, endMs, staff });
    if (window === "early") {
      throw new MeetError(
        `This class opens at ${new Date(meetingOpensAtMs(startsAtMs, staff)).toISOString()}.`,
        425
      );
    }
    if (window === "closed") throw new MeetError("This class has ended.", 410);
  }
  return { db, user, lesson, role, staff, startsAtMs, endMs };
};

// --- Rooms ---------------------------------------------------------------------------

type RoomRow = { id: string; number: number };

const openRooms = async (db: SupabaseClient, classId: string): Promise<RoomRow[]> => {
  const { data, error } = await db
    .from("meeting_breakout_rooms")
    .select("id, number")
    .eq("class_id", classId)
    .is("closed_at", null)
    .order("number");
  if (error) throw new MeetError("Could not load the breakout rooms.", 503);
  return (data ?? []).map((row) => ({ id: String(row.id), number: Number(row.number) }));
};

/** user id → the open room number they belong in. */
const loadAssignments = async (db: SupabaseClient, classId: string, rooms: RoomRow[]) => {
  const byRoomId = new Map(rooms.map((room) => [room.id, room.number]));
  const { data } = await db.from("meeting_breakout_assignments").select("user_id, room_id").eq("class_id", classId);
  const assigned = new Map<string, number>();
  for (const row of data ?? []) {
    const number = byRoomId.get(String(row.room_id));
    if (number) assigned.set(String(row.user_id), number);
  }
  return assigned;
};

const roomNameOf = (classId: string, number: number | null) =>
  number ? breakoutRoomName(classId, number) : mainRoomName(classId);

const bumpRevision = async (access: MeetAccess) => {
  const session = await ensureSession(access);
  await access.db
    .from("meeting_sessions")
    .update({ revision: Number(session.revision ?? 0) + 1, updated_at: new Date().toISOString() })
    .eq("class_id", access.lesson.id);
};

type SessionRow = {
  class_id: string;
  egress_id: string | null;
  egress_started_at: string | null;
  recording_id: string | null;
  revision: number | string | null;
};

const ensureSession = async (access: MeetAccess): Promise<SessionRow> => {
  const columns = "class_id, egress_id, egress_started_at, recording_id, revision";
  const { data } = await access.db.from("meeting_sessions").select(columns).eq("class_id", access.lesson.id).maybeSingle();
  if (data) return data as SessionRow;
  await access.db
    .from("meeting_sessions")
    .upsert({ class_id: access.lesson.id, course_id: access.lesson.course.id }, { onConflict: "class_id", ignoreDuplicates: true });
  const { data: created } = await access.db
    .from("meeting_sessions")
    .select(columns)
    .eq("class_id", access.lesson.id)
    .maybeSingle();
  if (!created) throw new MeetError("Could not start the class session.", 503);
  return created as SessionRow;
};

// --- Attendance ----------------------------------------------------------------------

/** Seen in the class now. Management visiting is not attendance. */
const recordAttendance = async (access: MeetAccess) => {
  if (access.role === "management") return;
  const now = new Date().toISOString();
  const { data } = await access.db
    .from("class_attendance")
    .select("id")
    .eq("class_id", access.lesson.id)
    .eq("user_id", access.user.id)
    .maybeSingle();
  if (data) {
    await access.db.from("class_attendance").update({ last_seen_at: now }).eq("id", data.id);
    return;
  }
  await access.db.from("class_attendance").upsert(
    {
      class_id: access.lesson.id,
      course_id: access.lesson.course.id,
      user_id: access.user.id,
      discord_user_id: null,
      is_tutor: access.role === "tutor",
      source: "web",
      first_seen_at: now,
      last_seen_at: now,
    },
    { onConflict: "class_id,user_id", ignoreDuplicates: true }
  );
};

// --- Tokens --------------------------------------------------------------------------

export type JoinGrant = { url: string; token: string; room: string; roomKey: string; identity: string };

export const issueJoinToken = async (
  access: MeetAccess,
  { deviceId, requestedRoom, discreet = false }: { deviceId: string | null; requestedRoom: unknown; discreet?: boolean }
): Promise<JoinGrant> => {
  if (discreet && !canJoinDiscreetly(access.role)) {
    throw new MeetError("Only management can join a class discreetly.", 403);
  }
  const rooms = await openRooms(access.db, access.lesson.id);
  let number: number | null = null;
  if (access.staff) {
    const wanted = readRoomKey(requestedRoom);
    number = wanted?.number && rooms.some((room) => room.number === wanted.number) ? wanted.number : null;
  } else {
    number = (await loadAssignments(access.db, access.lesson.id, rooms)).get(access.user.id) ?? null;
  }
  const room = roomNameOf(access.lesson.id, number);
  // Staff may be on several devices; a student is one connection.
  const identity = participantIdentity(access.user.id, access.staff ? deviceId : null);
  const token = new AccessToken(livekitApiKey(), livekitApiSecret(), {
    identity,
    name: String(access.user.full_name ?? "").trim() || (access.staff ? "Tutor" : "Student"),
    ttl: "4h",
    metadata: JSON.stringify({ userId: access.user.id, role: access.role }),
  });
  token.addGrant({
    roomJoin: true,
    room,
    // A discreet visit is hidden from everyone else and listen-only (meetRules.ts).
    ...(discreet
      ? { ...discreetPermissions(), canPublishSources: [] as TrackSource[] }
      : permissionFor(access.staff, access.lesson.course.zen_mode_enabled === true)),
  });
  await ensureSession(access);
  await recordAttendance(access);
  // Before anyone connects, so the room has its lingering time whoever arrives first.
  if (number === null) await openMainRoom(access.lesson.id).catch(() => undefined);
  // A discreet visit never starts the recording: "Recording" appearing as it joins would give it away.
  if (access.staff && number === null && !discreet) {
    // Never let a recording problem keep a tutor out of their class.
    await ensureRecording(access).catch((error) => console.error("Class recording did not start:", error));
  }
  return { url: livekitUrl(), token: await token.toJwt(), room, roomKey: number ? `b${number}` : "main", identity };
};

/**
 * A pass into this account's own practice room (/meet/test). Nothing about it touches the
 * database: no session, no attendance, no recording. The room is created first so it
 * closes a minute after the last device leaves and never holds more than a few devices.
 */
export const issuePracticeToken = async (
  user: SessionUser | null,
  deviceId: string | null
): Promise<JoinGrant> => {
  if (!user) throw new MeetError("Sign in to try the class room.", 401);
  if (!webMeetingsConfigured()) throw new MeetError("Classes on the website are not set up yet.", 503);
  const room = practiceRoomName(user.id);
  const identity = participantIdentity(user.id, deviceId);
  const token = new AccessToken(livekitApiKey(), livekitApiSecret(), {
    identity,
    name: String(user.full_name ?? "").trim() || "You",
    ttl: practiceTokenTtl,
    metadata: JSON.stringify({ userId: user.id, practice: true }),
  });
  const rules = practicePermissions();
  token.addGrant({
    roomJoin: true,
    room,
    ...rules,
    canPublishSources: rules.canPublishSources.map((source) => sourceOf[source]),
  });
  await roomService()
    .createRoom({
      name: room,
      emptyTimeout: practiceRoomEmptyTimeoutSeconds,
      departureTimeout: practiceRoomEmptyTimeoutSeconds,
      maxParticipants: practiceRoomMaxParticipants,
    })
    .catch(() => undefined);
  return { url: livekitUrl(), token: await token.toJwt(), room, roomKey: "main", identity };
};

// --- Recording -----------------------------------------------------------------------

/** How long the main room stays open once the last person has left. */
const mainRoomLingerSeconds = 5 * 60;

/**
 * Makes sure the class's main room exists, with a room that outlasts a short gap. Left to
 * itself the media server creates a room when its first person connects and closes it
 * about 20 seconds after the last one leaves, and a recording ends with its room: a class
 * whose people all dropped out for half a minute came back to a second recording. Creating
 * a room that already exists changes nothing, so this is called for everyone who enters.
 */
const openMainRoom = (classId: string) =>
  roomService().createRoom({
    name: mainRoomName(classId),
    emptyTimeout: 10 * 60,
    departureTimeout: mainRoomLingerSeconds,
  });

const egressClient = () => new EgressClient(livekitApiUrl(), livekitApiKey(), livekitApiSecret());

const siteUrl = () => (process.env.NEXT_PUBLIC_SITE_URL ?? "").trim().replace(/\/$/, "");

const recordingStorageReady = () =>
  Boolean(
    process.env.RECORDINGS_S3_ENDPOINT &&
      process.env.RECORDINGS_S3_ACCESS_KEY_ID &&
      process.env.RECORDINGS_S3_SECRET_ACCESS_KEY &&
      recordingsBucket
  );

const egressIsRunning = async (egressId: string): Promise<boolean> => {
  try {
    const [info] = await egressClient().listEgress({ egressId });
    return Boolean(
      info && (info.status === EgressStatus.EGRESS_STARTING || info.status === EgressStatus.EGRESS_ACTIVE)
    );
  } catch {
    // Unknown: assume it still runs, so a media-server hiccup never starts a second recording.
    return true;
  }
};

/**
 * Every class on the website is recorded: the media server joins the main room
 * as a hidden viewer of /meet/recording-view and uploads the file to the
 * recordings bucket. Started 5 minutes before the class (recordingIsDue), or
 * when the first member of staff enters if that is later: someone already in
 * the room starts it through their page's state requests. If the job has died
 * since, the next request starts another.
 */
const ensureRecording = async (access: MeetAccess): Promise<void> => {
  if (!recordingStorageReady() || !siteUrl() || !recordingIsDue(Date.now(), access.startsAtMs)) return;
  const { db, lesson } = access;
  const session = await ensureSession(access);
  if (session.egress_id) {
    if (await egressIsRunning(session.egress_id)) return;
    await db.from("meeting_sessions").update({ egress_id: null, egress_started_at: null }).eq("class_id", lesson.id);
  } else if (session.egress_started_at && Date.now() - new Date(session.egress_started_at).getTime() < 60_000) {
    return; // Another device is starting it right now.
  }
  // Claim the start, so two devices entering together start one recording.
  const claim = new Date().toISOString();
  const { data: claimed } = await db
    .from("meeting_sessions")
    .update({ egress_started_at: claim })
    .eq("class_id", lesson.id)
    .is("egress_id", null)
    .or(`egress_started_at.is.null,egress_started_at.lt.${new Date(Date.now() - 60_000).toISOString()}`)
    .select("class_id");
  if (!claimed?.length) return;

  const recordingId = crypto.randomUUID();
  const storagePath = buildRecordingStoragePath(lesson.course.id, lesson.id, recordingId);
  const { error: insertError } = await db.from("class_recordings").insert({
    id: recordingId,
    class_id: lesson.id,
    course_id: lesson.course.id,
    tutor_id: lesson.course.created_by ?? access.user.id,
    status: "uploading",
    storage_bucket: recordingsBucket,
    storage_path: storagePath,
    content_type: "video/mp4",
    recording_started_at: claim,
    source: "web",
  });
  if (insertError) {
    await db.from("meeting_sessions").update({ egress_started_at: null }).eq("class_id", lesson.id);
    throw new Error(insertError.message);
  }
  try {
    // The media server only creates a room when its first person connects, which is after
    // this runs (a pass is issued before the browser uses it), and it refuses to record a
    // room that does not exist. Creating one that exists already changes nothing.
    await openMainRoom(lesson.id);
    const info = await egressClient().startRoomCompositeEgress(
      mainRoomName(lesson.id),
      {
        file: new EncodedFileOutput({
          fileType: EncodedFileType.MP4,
          filepath: storagePath,
          output: {
            case: "s3",
            value: new S3Upload({
              accessKey: process.env.RECORDINGS_S3_ACCESS_KEY_ID ?? "",
              secret: process.env.RECORDINGS_S3_SECRET_ACCESS_KEY ?? "",
              region: process.env.RECORDINGS_S3_REGION || "auto",
              endpoint: process.env.RECORDINGS_S3_ENDPOINT ?? "",
              bucket: recordingsBucket,
              forcePathStyle: true,
            }),
          },
        }),
      },
      {
        layout: lesson.id,
        customBaseUrl: `${siteUrl()}/meet/recording-view`,
        encodingOptions: EncodingOptionsPreset.H264_1080P_30,
      }
    );
    await db
      .from("meeting_sessions")
      .update({ egress_id: info.egressId, recording_id: recordingId })
      .eq("class_id", lesson.id);
    await db.from("class_recordings").update({ egress_id: info.egressId }).eq("id", recordingId);
  } catch (error) {
    await db.from("class_recordings").update({ status: "failed" }).eq("id", recordingId);
    await db.from("meeting_sessions").update({ egress_started_at: null }).eq("class_id", lesson.id);
    throw error;
  }
};

/** The media server says a recording job is over (webhook). */
export const finishRecording = async (
  db: SupabaseClient,
  egress: { egressId: string; complete: boolean; sizeBytes: number | null; durationSeconds: number | null }
): Promise<void> => {
  const { data } = await db
    .from("class_recordings")
    .select("id, class_id, course_id, status")
    .eq("egress_id", egress.egressId)
    .maybeSingle();
  if (!data) return;
  await db
    .from("meeting_sessions")
    .update({ egress_id: null, egress_started_at: null, ended_at: new Date().toISOString() })
    .eq("class_id", data.class_id)
    .eq("egress_id", egress.egressId);
  if (data.status !== "uploading") return;
  if (!egress.complete || !egress.sizeBytes) {
    await db.from("class_recordings").update({ status: "failed" }).eq("id", data.id);
    return;
  }
  const { data: ready } = await markRecordingReady(db, String(data.id), {
    nowMs: Date.now(),
    sizeBytes: egress.sizeBytes,
    durationSeconds: egress.durationSeconds,
  });
  if (ready?.length) {
    await db.from("class_recordings").update({ recording_ended_at: new Date().toISOString() }).eq("id", data.id);
    // One "ready" message per class: a class recorded in several parts already
    // announced the first one, and My enrollments lists them all.
    const { data: readySibling } = await db
      .from("class_recordings")
      .select("id")
      .eq("class_id", data.class_id)
      .neq("id", data.id)
      .eq("status", "ready")
      .limit(1);
    if (readySibling?.length) return;
    const { data: lesson } = await db.from("course_classes").select("title").eq("id", data.class_id).maybeSingle();
    await postSystemChatMessage(
      db,
      String(data.course_id),
      `The recording of ${String(lesson?.title ?? "your class").trim() || "your class"} is ready. Watch it in My enrollments for the next 7 days.`
    );
  }
};

// --- State ---------------------------------------------------------------------------

type Person = { userId: string; name: string };

const classStudents = async (access: MeetAccess): Promise<Person[]> => {
  const { course } = access.lesson;
  const { data } = await access.db
    .from("course_enrollments")
    .select("student_id, student_name, student:app_users!student_id(full_name)")
    .eq("course_id", course.id);
  return (data ?? [])
    .filter((row) => row.student_id !== course.created_by && row.student_id !== course.co_tutor_id)
    .map((row) => {
      const student = (Array.isArray(row.student) ? row.student[0] : row.student) as { full_name: string | null } | null;
      return {
        userId: String(row.student_id),
        name: String(student?.full_name ?? row.student_name ?? "").trim() || "Student",
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
};

/** Who is connected where: room key → user ids. Null when the media server did not answer. */
const whoIsWhere = async (classId: string, rooms: RoomRow[]): Promise<Map<string, ParticipantInfo[]> | null> => {
  const service = roomService();
  const keys: { key: string; number: number | null }[] = [
    { key: "main", number: null },
    ...rooms.map((room) => ({ key: `b${room.number}`, number: room.number })),
  ];
  try {
    const lists = await Promise.all(
      keys.map(({ number }) => service.listParticipants(roomNameOf(classId, number)).catch(() => [] as ParticipantInfo[]))
    );
    return new Map(keys.map(({ key }, index) => [key, lists[index].filter((p) => identityUserId(p.identity))]));
  } catch {
    return null;
  }
};

const loadBoardState = async (db: SupabaseClient, classId: string, roomKey: string): Promise<BoardState> => {
  const { data } = await db
    .from("meeting_whiteboard_state")
    .select("is_open, page, page_count")
    .eq("class_id", classId)
    .eq("room_key", roomKey)
    .maybeSingle();
  return data
    ? { isOpen: data.is_open === true, page: Number(data.page), pageCount: Number(data.page_count) }
    : defaultBoardState;
};

export type MeetState = {
  classId: string;
  courseId: string;
  courseTitle: string;
  classTitle: string;
  startsAt: string;
  endsAt: string;
  role: CourseRole;
  staff: boolean;
  userId: string;
  zen: boolean;
  /** The room this person belongs in now. */
  roomKey: string;
  rooms: number[];
  revision: number;
  recording: boolean;
  /** When recording will start, while that is still ahead; null after. */
  recordingStartsAt: string | null;
  /** Staff only. */
  students?: (Person & { assigned: number | null; connectedIn: string | null })[];
};

export const readMeetState = async (access: MeetAccess, currentRoom: unknown, { discreet = false }: { discreet?: boolean } = {}): Promise<MeetState> => {
  const { db, lesson } = access;
  const [session, rooms] = await Promise.all([ensureSession(access), openRooms(db, lesson.id)]);
  const assigned = await loadAssignments(db, lesson.id, rooms);
  await recordAttendance(access);

  let roomKey = "main";
  if (access.staff) {
    const wanted = readRoomKey(currentRoom);
    if (wanted?.number && rooms.some((room) => room.number === wanted.number)) roomKey = wanted.key;
  } else {
    const number = assigned.get(access.user.id);
    if (number) roomKey = `b${number}`;
  }

  const state: MeetState = {
    classId: lesson.id,
    courseId: lesson.course.id,
    courseTitle: lesson.course.title,
    classTitle: lesson.title,
    startsAt: lesson.starts_at,
    endsAt: new Date(access.endMs).toISOString(),
    role: access.role,
    staff: access.staff,
    userId: access.user.id,
    zen: lesson.course.zen_mode_enabled === true,
    roomKey,
    rooms: rooms.map((room) => room.number),
    revision: Number(session.revision ?? 0),
    recording: Boolean(session.egress_id),
    recordingStartsAt: recordingIsDue(Date.now(), access.startsAtMs)
      ? null
      : new Date(recordingStartsAtMs(access.startsAtMs)).toISOString(),
  };
  if (access.staff) {
    const [students, where] = await Promise.all([classStudents(access), whoIsWhere(lesson.id, rooms)]);
    const connectedIn = new Map<string, string>();
    for (const [key, people] of where ?? []) {
      for (const person of people) {
        const id = identityUserId(person.identity);
        if (id) connectedIn.set(id, key);
      }
    }
    // Recording starts from here once it is due, for staff who came in earlier. One that failed
    // to start, or died, is started again the same way while staff are in the main room, without anyone having to leave and come back. ensureRecording claims the start, so
    // several staff pages asking at once start one recording.
    // Not for a discreet visit: "Recording" appearing as it watches would give it away.
    if (!session.egress_id && roomKey === "main" && !discreet) {
      void ensureRecording(access).catch((error) => console.error("Class recording did not start:", error));
    }
    state.students = students.map((student) => ({
      ...student,
      assigned: assigned.get(student.userId) ?? null,
      connectedIn: connectedIn.get(student.userId) ?? null,
    }));
  }
  return state;
};

// --- Breakout rooms ------------------------------------------------------------------

export type BreakoutAction =
  | { action: "open"; count: number }
  | { action: "split" }
  | { action: "assign"; userId: string; room: number | null }
  | { action: "close" };

export const readBreakoutAction = (body: unknown): BreakoutAction => {
  const value = (body ?? {}) as Record<string, unknown>;
  if (value.action === "open") {
    const count = Math.floor(Number(value.count));
    if (!Number.isFinite(count) || count < 1) throw new MeetError("Choose how many rooms to open.", 400);
    return { action: "open", count };
  }
  if (value.action === "split" || value.action === "close") return { action: value.action };
  if (value.action === "assign" && isUuid(value.userId)) {
    const room = value.room === null || value.room === "main" ? null : Math.floor(Number(value.room));
    if (room !== null && (!Number.isFinite(room) || room < 1 || room > maxBreakoutRooms)) {
      throw new MeetError("Choose a room.", 400);
    }
    return { action: "assign", userId: value.userId, room };
  }
  throw new MeetError("Unknown breakout room action.", 400);
};

/** Take every student who is connected to a room they no longer belong in out of it; their page rejoins the right one. */
const enforcePlacement = async (access: MeetAccess, rooms: RoomRow[]) => {
  const assigned = await loadAssignments(access.db, access.lesson.id, rooms);
  const where = await whoIsWhere(access.lesson.id, rooms);
  if (!where) return;
  const staffIds = new Set([access.lesson.course.created_by, access.lesson.course.co_tutor_id].filter(Boolean));
  const service = roomService();
  const moves: Promise<unknown>[] = [];
  for (const [key, people] of where) {
    const number = readRoomKey(key)?.number ?? null;
    for (const person of people) {
      const userId = identityUserId(person.identity);
      // Only students are placed. Anyone whose token let them send data is staff.
      if (!userId || staffIds.has(userId) || person.permission?.canPublishData) continue;
      if ((assigned.get(userId) ?? null) !== number) {
        moves.push(service.removeParticipant(roomNameOf(access.lesson.id, number), person.identity).catch(() => undefined));
      }
    }
  }
  await Promise.all(moves);
};

export const runBreakoutAction = async (access: MeetAccess, action: BreakoutAction): Promise<void> => {
  if (!access.staff) throw new MeetError("Only this course's tutors and YanLearn management can run breakout rooms.", 403);
  const { db, lesson } = access;
  let rooms = await openRooms(db, lesson.id);

  if (action.action === "open") {
    const count = clampBreakoutRoomCount(action.count, rooms.length);
    if (count === 0) throw new MeetError(`A class can have at most ${maxBreakoutRooms} breakout rooms.`, 400);
    const used = new Set(rooms.map((room) => room.number));
    const numbers: number[] = [];
    for (let candidate = 1; numbers.length < count; candidate += 1) {
      if (!used.has(candidate)) numbers.push(candidate);
    }
    const { error } = await db
      .from("meeting_breakout_rooms")
      .insert(numbers.map((number) => ({ class_id: lesson.id, number })));
    if (error) throw new MeetError("Could not open the rooms.", 503);
    rooms = await openRooms(db, lesson.id);
  } else if (action.action === "close") {
    await db.from("meeting_breakout_assignments").delete().eq("class_id", lesson.id);
    await db
      .from("meeting_breakout_rooms")
      .update({ closed_at: new Date().toISOString() })
      .eq("class_id", lesson.id)
      .is("closed_at", null);
    const service = roomService();
    // Closing a room on the media server sends everyone in it back to the main room.
    await Promise.all(rooms.map((room) => service.deleteRoom(breakoutRoomName(lesson.id, room.number)).catch(() => undefined)));
    rooms = [];
  } else if (action.action === "split") {
    if (rooms.length === 0) throw new MeetError("Open rooms first.", 400);
    const where = await whoIsWhere(lesson.id, rooms);
    const connected = new Set<string>();
    for (const people of where?.values() ?? []) {
      for (const person of people) {
        const id = identityUserId(person.identity);
        if (id) connected.add(id);
      }
    }
    const present = (await classStudents(access)).filter((student) => connected.has(student.userId));
    if (present.length === 0) throw new MeetError("No students are in the class yet.", 400);
    const groups = splitIntoBreakoutRooms(present, rooms.length);
    await db.from("meeting_breakout_assignments").delete().eq("class_id", lesson.id);
    const rows = groups.flatMap((group, index) =>
      group.map((student) => ({ class_id: lesson.id, user_id: student.userId, room_id: rooms[index].id }))
    );
    if (rows.length) {
      const { error } = await db.from("meeting_breakout_assignments").insert(rows);
      if (error) throw new MeetError("Could not split the class.", 503);
    }
  } else {
    const enrolled = (await classStudents(access)).some((student) => student.userId === action.userId);
    if (!enrolled) throw new MeetError("That student is not in this course.", 404);
    if (action.room === null) {
      await db.from("meeting_breakout_assignments").delete().eq("class_id", lesson.id).eq("user_id", action.userId);
    } else {
      const room = rooms.find((candidate) => candidate.number === action.room);
      if (!room) throw new MeetError("That room is not open.", 404);
      const { error } = await db
        .from("meeting_breakout_assignments")
        .upsert({ class_id: lesson.id, user_id: action.userId, room_id: room.id }, { onConflict: "class_id,user_id" });
      if (error) throw new MeetError("Could not move the student.", 503);
    }
  }
  await bumpRevision(access);
  await enforcePlacement(access, rooms);
  await nudgeClassRooms(lesson.id, "state");
};

// --- Whiteboard ----------------------------------------------------------------------

/** A student may read only the board of the room they belong in. */
const boardRoomFor = async (access: MeetAccess, requested: unknown): Promise<string> => {
  const wanted = readRoomKey(requested);
  if (!wanted) throw new MeetError("Unknown room.", 400);
  if (access.staff || wanted.number === null) return wanted.key;
  const rooms = await openRooms(access.db, access.lesson.id);
  const mine = (await loadAssignments(access.db, access.lesson.id, rooms)).get(access.user.id) ?? null;
  if (mine !== wanted.number) throw new MeetError("You are not in that room.", 403);
  return wanted.key;
};

export type BoardSnapshot = { state: BoardState; ops: BoardOp[]; lastOpId: number };

export const readBoardFor = async (
  db: SupabaseClient,
  classId: string,
  roomKey: string,
  afterOpId: number
): Promise<BoardSnapshot> => {
  const ops: BoardOp[] = [];
  let lastOpId = afterOpId;
  // PostgREST caps a response at 1,000 rows; a long class has more strokes than that.
  for (;;) {
    const { data, error } = await db
      .from("meeting_whiteboard_ops")
      .select("id, page, kind, stroke_id, data")
      .eq("class_id", classId)
      .eq("room_key", roomKey)
      .gt("id", lastOpId)
      .order("id")
      .limit(1000);
    if (error) throw new MeetError("Could not load the whiteboard.", 503);
    for (const row of data ?? []) {
      lastOpId = Number(row.id);
      const page = Number(row.page);
      if (row.kind === "clear") ops.push({ kind: "clear", page });
      else if (row.kind === "erase") ops.push({ kind: "erase", page, strokeId: String(row.stroke_id) });
      else if (row.kind === "stroke" && row.data) ops.push({ kind: "stroke", stroke: row.data as never });
    }
    if ((data ?? []).length < 1000) break;
  }
  return { state: await loadBoardState(db, classId, roomKey), ops, lastOpId };
};

export const readBoard = async (access: MeetAccess, requestedRoom: unknown, after: unknown): Promise<BoardSnapshot> => {
  const afterOpId = Math.max(0, Math.floor(Number(after)) || 0);
  return readBoardFor(access.db, access.lesson.id, await boardRoomFor(access, requestedRoom), afterOpId);
};

export const writeBoard = async (access: MeetAccess, body: unknown): Promise<{ lastOpId: number | null }> => {
  if (!access.staff) throw new MeetError("Only the tutor can write on the whiteboard.", 403);
  const value = (body ?? {}) as Record<string, unknown>;
  const roomKey = await boardRoomFor(access, value.room);
  const rawOps = Array.isArray(value.ops) ? value.ops : [];
  if (rawOps.length > maxOpsPerRequest) throw new MeetError("Too many whiteboard changes at once.", 413);
  const ops = rawOps.map(readBoardOp);
  if (ops.some((op) => op === null)) throw new MeetError("That whiteboard change is not valid.", 400);
  let lastOpId: number | null = null;
  if (ops.length) {
    const { data, error } = await access.db
      .from("meeting_whiteboard_ops")
      .insert(
        (ops as BoardOp[]).map((op) => ({
          class_id: access.lesson.id,
          room_key: roomKey,
          page: op.kind === "stroke" ? op.stroke.page : op.page,
          kind: op.kind,
          stroke_id: op.kind === "stroke" ? op.stroke.id : op.kind === "erase" ? op.strokeId : null,
          data: op.kind === "stroke" ? op.stroke : null,
          author_id: access.user.id,
        }))
      )
      .select("id");
    if (error) throw new MeetError("Could not save the whiteboard.", 503);
    lastOpId = Math.max(...(data ?? []).map((row) => Number(row.id)));
  }
  if (value.state !== undefined) {
    const state = readBoardState(value.state);
    if (!state) throw new MeetError("That whiteboard state is not valid.", 400);
    const { error } = await access.db.from("meeting_whiteboard_state").upsert(
      {
        class_id: access.lesson.id,
        room_key: roomKey,
        is_open: state.isOpen,
        page: state.page,
        page_count: state.pageCount,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "class_id,room_key" }
    );
    if (error) throw new MeetError("Could not save the whiteboard.", 503);
  }
  // The tutor's device has already shown everyone the change; this catches anyone who missed it.
  void nudgeClassRooms(access.lesson.id, "board");
  return { lastOpId };
};

// --- Zen mode ------------------------------------------------------------------------

/**
 * Apply a course's Zen mode to its classes that are meeting now: the media
 * server takes away (or gives back) every student's permission to send a
 * microphone, which also ends what they are sending. Returns what went wrong,
 * in words for the tutor.
 */
export const applyWebZen = async (db: SupabaseClient, courseId: string, zen: boolean): Promise<string[]> => {
  if (!webMeetingsConfigured()) return [];
  const problems: string[] = [];
  const now = Date.now();
  const { data: classes } = await db
    .from("course_classes")
    .select("id, starts_at, duration_hours")
    .eq("course_id", courseId)
    .gte("starts_at", new Date(now - 12 * 60 * 60 * 1000).toISOString())
    .lte("starts_at", new Date(now + 20 * 60 * 1000).toISOString());
  const service = roomService();
  const permission = permissionFor(false, zen);
  for (const lesson of classes ?? []) {
    const classId = String(lesson.id);
    const rooms = await openRooms(db, classId).catch(() => [] as RoomRow[]);
    const where = await whoIsWhere(classId, rooms);
    for (const [key, people] of where ?? []) {
      const room = roomNameOf(classId, readRoomKey(key)?.number ?? null);
      for (const person of people) {
        if (person.permission?.canPublishData) continue; // staff
        try {
          await service.updateParticipant(room, person.identity, { permission });
        } catch {
          problems.push(`${person.name || "A student"} could not be updated.`);
        }
      }
    }
    await nudgeClassRooms(classId, "state");
  }
  return problems;
};

/** Close a class's rooms once it is over, so nobody (and no recording) stays in an ended class. */
export const closeEndedMeeting = async (db: SupabaseClient, classId: string): Promise<void> => {
  const rooms = await openRooms(db, classId).catch(() => [] as RoomRow[]);
  const service = roomService();
  await Promise.all(
    [null, ...rooms.map((room) => room.number)].map((number) =>
      service.deleteRoom(roomNameOf(classId, number)).catch(() => undefined)
    )
  );
};
