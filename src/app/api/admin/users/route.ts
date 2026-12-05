import { checkLeadershipProtection } from "@/lib/accountProtection";
import fs from "fs";
import path from "path";
import { tutorChatPolicyStart, tutorChatStrikeCounts } from "@/lib/tutorChatPolicy";
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isExecutive, isFounder, resolveUserRole, resolveAccountRole, canAssignRole, leadershipProtectionMessage, type UserRole } from "@/lib/roles";
import { teachesCourseIds } from "@/lib/executiveStanding";
import { chunks, fetchAllRows, idChunkSize } from "@/lib/supabasePaging";
import { getRequestUser } from "@/lib/authServer";
import { fetchDiscordGuildMemberIds } from "@/lib/discordSync";
import { classEndMs } from "@/lib/classTiming";
import { groupEmailTo, sendDiscordMessageByChannelName } from "@/lib/notificationsServer";
import { deliverEmail, isEmailConfigured, MAX_RECIPIENTS_PER_EMAIL, MISSING_EMAIL_CONFIG, type EmailAttachment } from "@/lib/mailer";
import { normalizePaymentNote, paymentNoteClearBlocker, seniorUntickBlocker } from "@/lib/paidCourses";
import { countActivePaidCourses } from "@/lib/paidCoursesServer";
import { addLateNotice, lateNoticeAnnouncement, removeLateNotice } from "@/lib/lateNotices";

const supabaseUrl = process.env.SUPABASE_URL ?? "";
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";


const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const normalizeEmail = (value: string) => value.trim().toLowerCase();

type DiscordEmailRecipientMode = "blacklist" | "whitelist";

type DiscordEmailCandidate = {
  email?: string | null;
};

const normalizeEmailList = (items?: string[]) =>
  Array.isArray(items)
    ? Array.from(
      new Set(
        items
          .map((item) => normalizeEmail(String(item ?? "")))
          .filter(Boolean)
      )
    )
    : [];

const filterDiscordEmailTargets = <T extends DiscordEmailCandidate>(
  candidates: T[],
  recipientMode: DiscordEmailRecipientMode,
  emailSet: Set<string>
) => {
  const isListed = (item: T) =>
    emailSet.has(normalizeEmail(String(item.email ?? "")));

  if (recipientMode === "whitelist") {
    return {
      targets: candidates.filter(isListed),
      skippedUsers: candidates.filter((item) => !isListed(item)),
    };
  }

  return {
    targets: candidates.filter((item) => !isListed(item)),
    skippedUsers: candidates.filter(isListed),
  };
};

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

const sendEmail = async (to: string, subject: string, html: string, attachments?: EmailAttachment[]) => {
  if (!to) {
    return { ok: false as const, error: "Missing recipient." };
  }
  return deliverEmail({ to, subject, html, attachments });
};

// Send a single email to many recipients via BCC, chunked to respect the mail
// server's per-message recipient limit. The visible "to" is groupEmailTo (by
// default nobody: "undisclosed recipients"), so recipients cannot see each other.
const sendBccEmail = async (bccEmails: string[], subject: string, html: string) => {
  const recipients = Array.from(
    new Set(bccEmails.map((email) => normalizeEmail(email)).filter(Boolean))
  );

  // Leave a recipient slot for the visible "to" address, when there is one.
  const to = groupEmailTo();
  const chunkSize = MAX_RECIPIENTS_PER_EMAIL - to.length;
  let sentCount = 0;
  const failed: Array<{ batch: string; error: string }> = [];

  for (let start = 0; start < recipients.length; start += chunkSize) {
    const chunk = recipients.slice(start, start + chunkSize);
    const result = await deliverEmail({
      to,
      bcc: chunk,
      subject,
      html,
    });

    if (result.ok) {
      sentCount += chunk.length;
    } else {
      failed.push({
        batch: `${start + 1}-${start + chunk.length}`,
        error: result.error ?? "Unknown email failure.",
      });
    }

    if (start + chunkSize < recipients.length) {
      await sleep(150);
    }
  }

  return { totalRecipients: recipients.length, sentCount, failed };
};

// A class is "upcoming" while it has not yet ended (start + duration > now).
const hasFutureClass = (
  classes: { starts_at: string; duration_hours: number | string | null }[] | null | undefined,
  nowMs: number
) =>
  (classes ?? []).some((cls) => {
    const startMs = new Date(cls.starts_at).getTime();
    if (Number.isNaN(startMs)) {
      return false;
    }
    const endMs = classEndMs(startMs, cls.duration_hours);
    return endMs > nowMs;
  });

export async function GET(request: NextRequest) {
  if (!supabaseUrl || !serviceRoleKey) {
    return NextResponse.json(
      { error: "Missing Supabase environment configuration." },
      { status: 500 }
    );
  }

  const user = await getRequestUser(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  if (!isFounder(resolveUserRole(user.email, user.role ?? null))) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  if (!serviceRoleKey) {
    return NextResponse.json(
      { error: "Missing SUPABASE_SERVICE_ROLE_KEY." },
      { status: 500 }
    );
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  // Return distinct school names for autocomplete
  if (request.nextUrl.searchParams.get("schools") === "true") {
    let schoolRows: { school: string | null }[];
    try {
      schoolRows = await fetchAllRows((from, to) =>
        adminClient
          .from("app_users")
          .select("school")
          .not("school", "is", null)
          .neq("school", "")
          .order("id")
          .range(from, to)
      );
    } catch (schoolError) {
      return NextResponse.json(
        { error: schoolError instanceof Error ? schoolError.message : "Failed to fetch schools." },
        { status: 500 }
      );
    }

    const uniqueSchools = Array.from(
      new Set((schoolRows ?? []).map((row) => (row.school as string).trim()).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b));

    return NextResponse.json({ schools: uniqueSchools });
  }

  const search = request.nextUrl.searchParams.get("email")?.toLowerCase() ?? "";
  const wantUnverified = request.nextUrl.searchParams.get("unverified") === "true";
  const wantAll = request.nextUrl.searchParams.get("all") === "true";

  // Every matching account. This used to stop at the newest 200, so older
  // accounts silently vanished from Manage accounts and manual enrollment once
  // the site passed 200 users; Supabase's own row cap would have done the same
  // at 1000. Both lists search on the client, so they need all of them.
  let data;
  try {
    data = await fetchAllRows((from, to) => {
      let query = adminClient
        .from("app_users")
        .select(
          "id, email, full_name, legal_name, role, created_at, email_verified_at, tutor_promoted_at, discord_user_id, discord_username, discord_connected_at, is_junior, pending_role_exempt, senior_tutor, grade, school, strike_count, late_notice_count, custom_role, custom_roles(role_level), executive_generation"
        )
        .ilike("email", search ? `%${search}%` : "%");
      if (wantUnverified) {
        query = query.is("email_verified_at", null);
      } else if (!wantAll) {
        // default: only verified users
        query = query.not("email_verified_at", "is", null);
      }
      // Newest first, with the id as a tie-break so pages never overlap.
      return query.order("created_at", { ascending: false }).order("id").range(from, to);
    });
  } catch (listError) {
    return NextResponse.json(
      { error: listError instanceof Error ? listError.message : "Failed to fetch users." },
      { status: 500 }
    );
  }

  const chatStrikes = tutorChatPolicyStart()
    ? await tutorChatStrikeCounts(adminClient, data.map((item) => String(item.id))).catch(() => null)
    : null;
  const users = data.map((item) => ({
    id: item.id,
    email: item.email,
    createdAt: item.created_at,
    // Unverified accounts are only returned with ?all=true or ?unverified=true.
    emailVerified: Boolean(item.email_verified_at),
    lastSignInAt: null,
    fullName: item.full_name ?? "",
    role: resolveAccountRole(item),
    donationLink: "",
    tutorPromotedAt: item.tutor_promoted_at ?? null,
    discordUserId: item.discord_user_id ?? null,
    discordUsername: item.discord_username ?? null,
    // null = membership unknown (Discord not configured / lookup failed)
    discordJoined: null as boolean | null,
    hasUpcomingClasses: false,
    isJunior: item.is_junior,
    // Founder-set: keeps the Executive Discord role without a course.
    pendingRoleExempt: Boolean(item.pending_role_exempt),
    // Management-set: may teach paid courses (see PAID_COURSES.md).
    seniorTutor: Boolean(item.senior_tutor),
    paymentNote: "",
    // Filled in below: false means they hold Pending in Discord instead of
    // Executive.
    teachesCourse: false,
    grade: item.grade ?? "",
    school: item.school ?? "",
    strikeCount: item.strike_count || 0,
    ...(chatStrikes ? { chatStrikeCount: chatStrikes.get(String(item.id)) ?? 0 } : {}),
    lateNoticeCount: item.late_notice_count || 0,
    legalName: item.legal_name ?? null,
    customRole: item.custom_role ?? null,
    generation: item.executive_generation ?? null,
    // true = receiving reminders, false = opted out, null = unknown.
    classReminderEmails: null as boolean | null,
  }));

  // Queried separately from the user list above so that a missing column (the
  // migration not yet applied) leaves this as "unknown" rather than failing the
  // whole admin user list. Covers every tutor rather than just this page, so the
  // caller can show a complete roster without paging through everyone.
  const remindersOffTutors: { id: string; fullName: string; email: string }[] = [];
  {
    const { data: optedOutRows } = await adminClient
      .from("app_users")
      .select("id, email, full_name, role, custom_role")
      .eq("class_reminder_emails", false);

    if (optedOutRows) {
      const optedOutIds = new Set(optedOutRows.map((row) => String(row.id)));
      users.forEach((user) => {
        user.classReminderEmails = !optedOutIds.has(String(user.id));
      });

      for (const row of optedOutRows) {
        const role = resolveUserRole(
          row.email,
          row.role ?? null,
          row.custom_role ? [String(row.custom_role)] : []
        );
        // Only tutors can opt out; ignore any stale row on a non-tutor.
        if (!isExecutive(role)) {
          continue;
        }
        remindersOffTutors.push({
          id: String(row.id),
          fullName: String(row.full_name ?? "").trim() || "Unnamed user",
          email: String(row.email ?? ""),
        });
      }
      remindersOffTutors.sort((left, right) => left.fullName.localeCompare(right.fullName));
    }
  }

  // For connected users, determine whether they have actually joined the Discord
  // server so the UI can distinguish "connected but not joined" from "connected
  // and joined". Skipped entirely when nobody on this page has connected Discord.
  if (users.some((user) => Boolean(user.discordUserId))) {
    const guildMemberIds = await fetchDiscordGuildMemberIds();
    if (guildMemberIds) {
      users.forEach((user) => {
        user.discordJoined = user.discordUserId
          ? guildMemberIds.has(user.discordUserId)
          : false;
      });
    }
  }

  const userIds = users.map((user) => user.id);
  if (userIds.length > 0) {
    // One request per chunk of ids (a URL holding every id would be rejected),
    // each read to the end.
    const forEachChunk = async <T>(
      read: (ids: string[], from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
    ): Promise<T[]> => {
      const rows: T[] = [];
      for (const ids of chunks(userIds, idChunkSize)) {
        rows.push(...(await fetchAllRows((from, to) => read(ids, from, to))));
      }
      return rows;
    };

    const donationData = await forEachChunk((ids, from, to) =>
      adminClient
        .from("tutor_profiles")
        .select("user_id, donation_link, payment_note")
        .in("user_id", ids)
        .order("user_id")
        .range(from, to)
    ).catch(() => []);

    const donationMap = new Map(
      (donationData ?? []).map((row) => [row.user_id, row.donation_link ?? ""])
    );
    const paymentNoteMap = new Map(
      (donationData ?? []).map((row) => [row.user_id, row.payment_note ?? ""])
    );

    users.forEach((user) => {
      user.donationLink = donationMap.get(user.id) ?? "";
      user.paymentNote = paymentNoteMap.get(user.id) ?? "";
    });

    // Determine which users on this page have an upcoming class, either as an
    // enrolled student or as the tutor who created the course. A class counts as
    // upcoming while it has not yet ended.
    const nowMs = Date.now();
    const upcomingUserIds = new Set<string>();

    // A failed lookup leaves these flags false rather than failing the whole
    // list, as before.
    const [enrollmentRows, tutorCourseRows, coTutorCourseRows] = await Promise.all([
      forEachChunk((ids, from, to) =>
        adminClient
          .from("course_enrollments")
          .select("id, student_id, course:courses(deleted_at, course_classes(starts_at, duration_hours))")
          .in("student_id", ids)
          .order("id")
          .range(from, to)
      ).catch(() => []),
      forEachChunk((ids, from, to) =>
        adminClient
          .from("courses")
          .select("id, created_by, course_classes(starts_at, duration_hours)")
          .is("deleted_at", null)
          .in("created_by", ids)
          .order("id")
          .range(from, to)
      ).catch(() => []),
      // Co-taught courses count too, and they are not covered by the query
      // above, which matches on the course's creator.
      forEachChunk((ids, from, to) =>
        adminClient
          .from("courses")
          .select("id, co_tutor_id")
          .is("deleted_at", null)
          .in("co_tutor_id", ids)
          .order("id")
          .range(from, to)
      ).catch(() => []),
    ]);

    for (const row of enrollmentRows ?? []) {
      // Supabase types a to-one embed as an array; it is a single object at runtime.
      const course = row.course as unknown as
        | { deleted_at: string | null; course_classes: { starts_at: string; duration_hours: number | string | null }[] | null }
        | null;
      if (row.student_id && course && !course.deleted_at && hasFutureClass(course.course_classes, nowMs)) {
        upcomingUserIds.add(row.student_id);
      }
    }

    // Who teaches at all, past or upcoming: this is what decides Executive vs
    // Pending in Discord, so a finished course still counts.
    const tutorUserIds = teachesCourseIds([
      ...(tutorCourseRows ?? []),
      ...(coTutorCourseRows ?? []),
    ]);

    for (const row of tutorCourseRows ?? []) {
      if (row.created_by && hasFutureClass(row.course_classes, nowMs)) {
        upcomingUserIds.add(row.created_by);
      }
    }

    users.forEach((user) => {
      user.hasUpcomingClasses = upcomingUserIds.has(user.id);
      user.teachesCourse = tutorUserIds.has(user.id);
    });
  }

  return NextResponse.json({ users, total: users.length, remindersOffTutors });
}

export async function PATCH(request: NextRequest) {
  if (!supabaseUrl || !serviceRoleKey) {
    return NextResponse.json(
      { error: "Missing Supabase environment configuration." },
      { status: 500 }
    );
  }

  const user = await getRequestUser(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  if (!isFounder(resolveUserRole(user.email, user.role ?? null))) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  if (!serviceRoleKey) {
    return NextResponse.json(
      { error: "Missing SUPABASE_SERVICE_ROLE_KEY." },
      { status: 500 }
    );
  }

  const body = (await request.json().catch(() => null)) as
    | {
      userId?: string;
      role?: string;
      donationLink?: string;
      tutorPromotedAt?: string | null;
      isJunior?: boolean;
      pendingRoleExempt?: boolean;
      seniorTutor?: boolean;
      paymentNote?: string | null;
      grade?: string;
      school?: string;
      strikeCount?: number;
      /** Late notices (src/lib/lateNotices.ts): the fifth "add" becomes a strike. */
      lateNotice?: "add" | "remove";
      transferDiscordFromEmail?: string;
      customRole?: string | null;
      generation?: string | null;
    }
    | null;

  if (
    !body?.userId ||
    (!body.role &&
      body.donationLink === undefined &&
      body.tutorPromotedAt === undefined &&
      body.isJunior === undefined &&
      body.pendingRoleExempt === undefined &&
      body.seniorTutor === undefined &&
      body.paymentNote === undefined &&
      body.grade === undefined &&
      body.school === undefined &&
      body.strikeCount === undefined &&
      body.lateNotice === undefined &&
      body.customRole === undefined &&
      body.generation === undefined &&
      body.transferDiscordFromEmail === undefined)
  ) {
    return NextResponse.json(
      { error: "Missing userId or update data." },
      { status: 400 }
    );
  }

  if (body.role && !isExecutive(body.role as UserRole) && body.role !== "tutor" && body.role !== "student") {
    return NextResponse.json({ error: "Invalid role." }, { status: 400 });
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  const changesAccess = body.role !== undefined || body.customRole !== undefined ||
    body.isJunior !== undefined || body.pendingRoleExempt !== undefined ||
    // Who may take payments, and where families send them, is as sensitive as a role.
    body.seniorTutor !== undefined || body.paymentNote !== undefined ||
    body.strikeCount !== undefined || body.lateNotice !== undefined || body.transferDiscordFromEmail !== undefined;
  if (changesAccess) {
    const protection = await checkLeadershipProtection(adminClient, user, { id: body.userId });
    if (protection) return NextResponse.json({ error: protection.error }, { status: protection.status });
  }
  const actorRole = resolveAccountRole(user);
  if (body.role && !canAssignRole(actorRole, resolveUserRole(null, body.role))) {
    return NextResponse.json({ error: leadershipProtectionMessage }, { status: 403 });
  }
  if (body.customRole) {
    const { data: definition, error } = await adminClient.from("custom_roles")
      .select("name, role_level").eq("name", body.customRole).maybeSingle();
    if (error) return NextResponse.json({ error: "Could not verify the requested role." }, { status: 503 });
    if (!definition) return NextResponse.json({ error: "Unknown custom role." }, { status: 400 });
    const requestedRole = resolveAccountRole({ custom_role: definition.name, custom_roles: definition });
    if (!canAssignRole(actorRole, requestedRole)) {
      return NextResponse.json({ error: leadershipProtectionMessage }, { status: 403 });
    }
  }

  if (body.transferDiscordFromEmail) {
    const emailToSearch = normalizeEmail(body.transferDiscordFromEmail);
    const sourceProtection = await checkLeadershipProtection(adminClient, user, { email: emailToSearch });
    if (sourceProtection) return NextResponse.json({ error: sourceProtection.error }, { status: sourceProtection.status });
    const { data: sourceUser, error: sourceError } = await adminClient
      .from("app_users")
      .select("id, discord_user_id, discord_username, discord_connected_at")
      .ilike("email", emailToSearch.replace(/[%_\\]/g, "\\$&"))
      .single();

    if (sourceError || !sourceUser) {
      return NextResponse.json({ error: "Source user not found." }, { status: 404 });
    }

    if (!sourceUser.discord_user_id) {
      return NextResponse.json({ error: "Source user does not have a Discord connection." }, { status: 400 });
    }

    if (sourceUser.id === body.userId) {
      return NextResponse.json({ error: "Cannot transfer from the same user." }, { status: 400 });
    }

    const { error: unlinkError } = await adminClient
      .from("app_users")
      .update({
        discord_user_id: null,
        discord_username: null,
        discord_connected_at: null,
      })
      .eq("id", sourceUser.id);

    if (unlinkError) {
      return NextResponse.json({ error: "Failed to unlink Discord from source user." }, { status: 500 });
    }

    const { data: updatedTarget, error: linkError } = await adminClient
      .from("app_users")
      .update({
        discord_user_id: sourceUser.discord_user_id,
        discord_username: sourceUser.discord_username,
        discord_connected_at: sourceUser.discord_connected_at,
      })
      .eq("id", body.userId)
      .select("id, email, full_name, legal_name, role, created_at, tutor_promoted_at, discord_user_id, discord_username, discord_connected_at, is_junior, pending_role_exempt, senior_tutor, grade, school, strike_count, late_notice_count, custom_role, custom_roles(role_level), executive_generation")
      .single();

    if (linkError || !updatedTarget) {
      return NextResponse.json({ error: "Failed to link Discord to target user." }, { status: 500 });
    }

    let discordJoined: boolean | null = null;
    if (updatedTarget.discord_user_id) {
      const guildMemberIds = await fetchDiscordGuildMemberIds();
      if (guildMemberIds) {
        discordJoined = guildMemberIds.has(updatedTarget.discord_user_id);
      }
    } else {
      discordJoined = false;
    }

    const responseUser = {
      id: updatedTarget.id,
      email: updatedTarget.email,
      createdAt: updatedTarget.created_at,
      lastSignInAt: null,
      fullName: updatedTarget.full_name ?? "",
      role: resolveAccountRole(updatedTarget),
      donationLink: "", // We don't fetch it here, UI will preserve existing state if we just return what we have or we can ignore it
      tutorPromotedAt: updatedTarget.tutor_promoted_at ?? null,
      discordUserId: updatedTarget.discord_user_id ?? null,
      discordUsername: updatedTarget.discord_username ?? null,
      discordJoined,
      discordConnectedAt: updatedTarget.discord_connected_at ?? null,
      isJunior: updatedTarget.is_junior ?? false,
      pendingRoleExempt: Boolean(updatedTarget.pending_role_exempt),
      seniorTutor: Boolean(updatedTarget.senior_tutor),
      grade: updatedTarget.grade ?? "",
      school: updatedTarget.school ?? "",
      strikeCount: updatedTarget.strike_count || 0,
      lateNoticeCount: updatedTarget.late_notice_count || 0,
      legalName: updatedTarget.legal_name ?? null,
      customRole: updatedTarget.custom_role ?? null,
      generation: updatedTarget.executive_generation ?? null,
    };

    return NextResponse.json({ user: responseUser });
  }

  // Paid courses (PAID_COURSES.md): only a tutor can be a senior tutor, and a
  // tutor with a paid course still running keeps both the tick and a payment
  // note, since families pay that tutor directly.
  let paymentNote: string | null | undefined;
  if (body.paymentNote !== undefined) {
    const parsedNote = normalizePaymentNote(body.paymentNote);
    if (!parsedNote.ok) {
      return NextResponse.json({ error: parsedNote.error }, { status: 400 });
    }
    paymentNote = parsedNote.note;
  }
  if (body.seniorTutor !== undefined && typeof body.seniorTutor !== "boolean") {
    return NextResponse.json({ error: "Invalid senior tutor value." }, { status: 400 });
  }
  if (body.seniorTutor === true) {
    const { data: seniorTarget, error: seniorTargetError } = await adminClient
      .from("app_users")
      .select("id, email, role, custom_role, custom_roles(role_level)")
      .eq("id", body.userId)
      .maybeSingle();
    if (seniorTargetError || !seniorTarget) {
      return NextResponse.json({ error: "Failed to load user." }, { status: 500 });
    }
    const staysTutor = body.role !== undefined
      ? body.role !== "student"
      : isExecutive(resolveAccountRole(seniorTarget));
    if (!staysTutor) {
      return NextResponse.json({ error: "Only a tutor can be a senior tutor." }, { status: 400 });
    }
  }
  if (body.seniorTutor === false || paymentNote === null) {
    let activePaidCourses: number;
    try {
      activePaidCourses = await countActivePaidCourses(adminClient, body.userId);
    } catch {
      return NextResponse.json({ error: "Could not check this tutor's paid courses." }, { status: 503 });
    }
    const blocker = body.seniorTutor === false
      ? seniorUntickBlocker(activePaidCourses)
      : paymentNoteClearBlocker(activePaidCourses);
    if (blocker) {
      return NextResponse.json({ error: blocker }, { status: 400 });
    }
  }

  if (body.lateNotice !== undefined && body.lateNotice !== "add" && body.lateNotice !== "remove") {
    return NextResponse.json({ error: "Invalid late notice change." }, { status: 400 });
  }
  if (body.lateNotice !== undefined && body.strikeCount !== undefined) {
    return NextResponse.json({ error: "Change strikes and late notices separately." }, { status: 400 });
  }

  const existingUser = body.role !== undefined || body.tutorPromotedAt !== undefined || body.isJunior !== undefined || body.strikeCount !== undefined || body.lateNotice !== undefined
    ? await adminClient
      .from("app_users")
      .select("id, email, role, is_junior, strike_count, late_notice_count, custom_role")
      .eq("id", body.userId)
      .single()
    : null;

  if ((body.role !== undefined || body.tutorPromotedAt !== undefined) && (existingUser?.error || !existingUser?.data)) {
    return NextResponse.json(
      { error: existingUser?.error?.message ?? "Failed to load user." },
      { status: 500 }
    );
  }

  const existingRole: string | null = existingUser?.data?.role ?? null;
  const isPromotingToTutor =
    isExecutive(body.role as UserRole) && !isExecutive(existingRole as UserRole | null) && existingRole !== "tutor";

  const isDemotingFromTutor =
    body.role === "student" && (existingRole === "tutor" || isExecutive(existingRole as UserRole | null));

  if (body.lateNotice !== undefined && (existingUser?.error || !existingUser?.data)) {
    return NextResponse.json({ error: existingUser?.error?.message ?? "Failed to load user." }, { status: 500 });
  }
  const lateNoticeState = {
    lateNoticeCount: Number(existingUser?.data?.late_notice_count ?? 0),
    strikeCount: Number(existingUser?.data?.strike_count ?? 0),
  };
  const lateNoticeChange =
    body.lateNotice === "add" ? addLateNotice(lateNoticeState, new Date()) : null;
  const lateNoticeFields =
    body.lateNotice === "add" && lateNoticeChange
      ? {
          late_notice_count: lateNoticeChange.lateNoticeCount,
          last_late_notice_at: lateNoticeChange.lastLateNoticeAt,
          ...(lateNoticeChange.struck
            ? { strike_count: lateNoticeChange.strikeCount, last_strike_at: new Date().toISOString() }
            : {}),
        }
      : body.lateNotice === "remove"
        ? { late_notice_count: removeLateNotice(lateNoticeState).lateNoticeCount }
        : {};

  const shouldUpdatePromotedAt = body.tutorPromotedAt !== undefined;
  const normalizedPromotedAt =
    body.tutorPromotedAt === null ? null : body.tutorPromotedAt;

  const updatePayload =
    body.role || shouldUpdatePromotedAt || body.isJunior !== undefined || body.pendingRoleExempt !== undefined || body.seniorTutor !== undefined || body.grade !== undefined || body.school !== undefined || body.strikeCount !== undefined || body.lateNotice !== undefined || body.customRole !== undefined || body.generation !== undefined
      ? {
        role: body.role !== undefined ? (isExecutive(body.role as UserRole) ? "tutor" : body.role) : undefined,
        tutor_promoted_at: isPromotingToTutor
          ? new Date().toISOString()
          : shouldUpdatePromotedAt
            ? normalizedPromotedAt
            : undefined,
        is_junior: body.isJunior !== undefined ? body.isJunior : undefined,
        pending_role_exempt:
          body.pendingRoleExempt !== undefined ? body.pendingRoleExempt : undefined,
        // A student is never a senior tutor, so a demotion takes the tick away.
        senior_tutor: body.role === "student" ? false : body.seniorTutor,
        grade: body.grade !== undefined ? body.grade : undefined,
        school: body.school !== undefined ? body.school : undefined,
        strike_count: body.strikeCount !== undefined ? body.strikeCount : undefined,
        last_strike_at: body.strikeCount === 0 ? null : (body.strikeCount !== undefined && body.strikeCount > 0 ? new Date().toISOString() : undefined),
        custom_role: body.role === "student" ? null : body.customRole !== undefined ? body.customRole : undefined,
        executive_generation: body.generation !== undefined ? body.generation : undefined,
        ...lateNoticeFields,
      }
      : null;
  const updateResult = updatePayload
    ? await adminClient
      .from("app_users")
      .update(updatePayload)
      .eq("id", body.userId)
      .select(
        "id, email, full_name, legal_name, role, created_at, tutor_promoted_at, discord_user_id, discord_username, discord_connected_at, is_junior, pending_role_exempt, senior_tutor, grade, school, strike_count, late_notice_count, custom_role, custom_roles(role_level), executive_generation"
      )
      .single()
    : await adminClient
      .from("app_users")
      .select(
        "id, email, full_name, legal_name, role, created_at, tutor_promoted_at, discord_user_id, discord_username, discord_connected_at, is_junior, pending_role_exempt, senior_tutor, grade, school, strike_count, late_notice_count, custom_role, custom_roles(role_level), executive_generation"
      )
      .eq("id", body.userId)
      .single();

  const updated = updateResult.data;
  const updateError = updateResult.error;

  if (updateError || !updated) {
    return NextResponse.json(
      { error: updateError?.message ?? "Failed to update user." },
      { status: 500 }
    );
  }

  // A strike is a warning, so the person warned has to hear about it. Only on an
  // increase: clearing or lowering a strike is not something to ping anyone for.
  if (body.strikeCount !== undefined) {
    const previousStrikeCount = Number(existingUser?.data?.strike_count ?? 0);
    const newStrikeCount = Number(updated.strike_count ?? 0);
    if (newStrikeCount > previousStrikeCount) {
      const executivesChannelName =
        String(process.env.DISCORD_EXECUTIVES_ONLY_CHANNEL_NAME ?? "").trim() || "executives";
      const targetDiscordId = String(updated.discord_user_id ?? "").trim();
      // Without a linked Discord account there is nobody to mention, so name
      // them instead — the strike still has to be visible to the executives.
      const who = targetDiscordId
        ? `<@${targetDiscordId}>`
        : `**${updated.full_name || updated.email || "A tutor"}**`;
      const strikeWord = newStrikeCount === 1 ? "strike" : "strikes";
      const content = [
        `${who} You have been given a strike. You now have **${newStrikeCount} ${strikeWord}**.`,
        "Strikes come from missing classes, joining late, or leaving before the last 5 minutes of class.",
        "**Two strikes means permanent removal from the organization.** If you believe this is a mistake, contact a founder.",
      ].join("\n");

      // Best-effort: a Discord outage must not fail the strike itself, which is
      // already saved.
      try {
        await sendDiscordMessageByChannelName(
          executivesChannelName,
          content,
          undefined,
          targetDiscordId ? [targetDiscordId] : undefined
        );
      } catch (error) {
        console.error("Failed to send strike warning to Discord", error);
      }
    }
  }

  // The tutor hears about every late notice, and about the strike the fifth one
  // becomes. Taking one back is not announced. Best-effort, like the strike warning.
  if (lateNoticeChange) {
    const executivesChannelName =
      String(process.env.DISCORD_EXECUTIVES_ONLY_CHANNEL_NAME ?? "").trim() || "executives";
    const targetDiscordId = String(updated.discord_user_id ?? "").trim();
    const who = targetDiscordId
      ? `<@${targetDiscordId}>`
      : `**${updated.full_name || updated.email || "A tutor"}**`;
    try {
      await sendDiscordMessageByChannelName(
        executivesChannelName,
        lateNoticeAnnouncement(who, lateNoticeChange),
        undefined,
        targetDiscordId ? [targetDiscordId] : undefined
      );
    } catch (error) {
      console.error("Failed to send late notice to Discord", error);
    }
  }

  if (isDemotingFromTutor) {
    await adminClient
      .from("courses")
      .update({
        created_by: null,
        created_by_name: null,
        created_by_email: null,
      })
      .eq("created_by", body.userId);
  }

  if (body.donationLink !== undefined) {
    await adminClient
      .from("tutor_profiles")
      .upsert({
        user_id: body.userId,
        donation_link: body.donationLink,
        updated_at: new Date().toISOString(),
      });
  }

  if (paymentNote !== undefined) {
    const { error: noteError } = await adminClient
      .from("tutor_profiles")
      .upsert({
        user_id: body.userId,
        payment_note: paymentNote,
        updated_at: new Date().toISOString(),
      });
    if (noteError) {
      return NextResponse.json({ error: "Could not save the payment note." }, { status: 500 });
    }
  }

  if (isPromotingToTutor && updated.email) {
    const attachments: { filename: string; content: string }[] = [];
    try {
      const imagePath = path.join(process.cwd(), "public", "Waterloo Tutor Application Form.png");
      if (fs.existsSync(imagePath)) {
        const content = fs.readFileSync(imagePath).toString("base64");
        attachments.push({
          filename: "Waterloo Tutor Application Form.png",
          content,
        });
      }
    } catch (e) {
      console.error("Failed to read tutor application form image", e);
    }

    const siteBase = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/+$/, "");
    const formUrl = siteBase ? `${siteBase}/redirect/tutor-form` : "https://forms.gle/gmiLF8fDffTXn5sT6";

    await sendEmail(
      updated.email,
      "You've been promoted to Executive!",
      `<p>Congratulations! You have been promoted to an executive.</p><p>If you are applying as a tutor role, please fill out the following tutor application form: <br/><a href="${formUrl}">${formUrl}</a></p><p>Please see the attached image as a guide for how to fill out the form.</p>`,
      attachments.length > 0 ? attachments : undefined
    );
  }

  const updatedUser = updated;
  const responseUser = {
    id: updatedUser.id,
    email: updatedUser.email,
    createdAt: updatedUser.created_at,
    lastSignInAt: null,
    fullName: updatedUser.full_name ?? "",
    role: resolveAccountRole(updatedUser),
    donationLink: body.donationLink ?? "",
    tutorPromotedAt: updatedUser.tutor_promoted_at ?? null,
    discordUserId: updatedUser.discord_user_id ?? null,
    discordUsername: updatedUser.discord_username ?? null,
    discordConnectedAt: updatedUser.discord_connected_at ?? null,
    isJunior: updatedUser.is_junior ?? false,
    pendingRoleExempt: Boolean(updatedUser.pending_role_exempt),
    seniorTutor: Boolean(updatedUser.senior_tutor),
    // Only present when this request changed it, like the donation link.
    paymentNote: paymentNote === undefined ? undefined : paymentNote ?? "",
    grade: updatedUser.grade ?? "",
    school: updatedUser.school ?? "",
    strikeCount: updatedUser.strike_count || 0,
    lateNoticeCount: updatedUser.late_notice_count || 0,
    legalName: updatedUser.legal_name ?? null,
    customRole: updatedUser.custom_role ?? null,
    generation: updatedUser.executive_generation ?? null,
  };

  return NextResponse.json({ user: responseUser });
}

export async function POST(request: NextRequest) {
  if (!supabaseUrl || !serviceRoleKey) {
    return NextResponse.json(
      { error: "Missing Supabase environment configuration." },
      { status: 500 }
    );
  }

  const user = await getRequestUser(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  if (!isFounder(resolveUserRole(user.email, user.role ?? null))) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  if (!serviceRoleKey) {
    return NextResponse.json(
      { error: "Missing SUPABASE_SERVICE_ROLE_KEY." },
      { status: 500 }
    );
  }

  if (!isEmailConfigured()) {
    return NextResponse.json(
      { error: `${MISSING_EMAIL_CONFIG} Cannot send notification emails.` },
      { status: 500 }
    );
  }

  const body = (await request.json().catch(() => null)) as
    | {
      action?: string;
      recipientMode?: string;
      emails?: string[];
      skipEmails?: string[];
    }
    | null;

  if (
    body?.action &&
    body.action !== "notify_discord_unlinked" &&
    body.action !== "notify_discord_transition" &&
    body.action !== "notify_unjoined_students_with_classes"
  ) {
    return NextResponse.json({ error: "Invalid action." }, { status: 400 });
  }

  if (
    body?.recipientMode &&
    body.recipientMode !== "blacklist" &&
    body.recipientMode !== "whitelist"
  ) {
    return NextResponse.json({ error: "Invalid recipient mode." }, { status: 400 });
  }

  const recipientMode: DiscordEmailRecipientMode =
    body?.recipientMode === "whitelist" ? "whitelist" : "blacklist";
  const recipientEmails = normalizeEmailList(
    Array.isArray(body?.emails) ? body.emails : body?.skipEmails
  );
  const recipientEmailSet = new Set(recipientEmails);

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  const { data: users, error: listError } = await adminClient
    .from("app_users")
    .select("id, email, full_name, role, discord_user_id")
    .not("email_verified_at", "is", null);

  if (listError || !users) {
    return NextResponse.json(
      { error: listError?.message ?? "Failed to fetch users." },
      { status: 500 }
    );
  }

  if (body?.action === "notify_unjoined_students_with_classes") {
    // Determine which courses have an upcoming class, then which students are
    // enrolled in them.
    const nowMs = Date.now();
    const { data: courseRows, error: courseError } = await adminClient
      .from("courses")
      .select("id, course_classes(starts_at, duration_hours)")
      .is("deleted_at", null);

    if (courseError) {
      return NextResponse.json(
        { error: courseError.message ?? "Failed to fetch courses." },
        { status: 500 }
      );
    }

    const upcomingCourseIds = (courseRows ?? [])
      .filter((course) =>
        hasFutureClass(
          (course as { course_classes: { starts_at: string; duration_hours: number | string | null }[] | null }).course_classes,
          nowMs
        )
      )
      .map((course) => course.id);

    const studentIdsWithUpcoming = new Set<string>();
    if (upcomingCourseIds.length > 0) {
      const { data: enrollmentRows } = await adminClient
        .from("course_enrollments")
        .select("student_id")
        .in("course_id", upcomingCourseIds);
      for (const row of enrollmentRows ?? []) {
        if (row.student_id) {
          studentIdsWithUpcoming.add(row.student_id);
        }
      }
    }

    // Determine Discord server membership. When this is unavailable we cannot
    // confirm a connected user has NOT joined, so we only target the clearly
    // unconnected ones to avoid emailing people who are already fully set up.
    const guildMemberIds = await fetchDiscordGuildMemberIds();

    const candidates = users.filter((item) => {
      const email = normalizeEmail(String(item.email ?? ""));
      if (!email) {
        return false;
      }
      const role = resolveUserRole(email, item.role ?? null);
      if (role !== "student") {
        return false;
      }
      if (!studentIdsWithUpcoming.has(item.id)) {
        return false;
      }

      const discordUserId = (item.discord_user_id ?? "").trim();
      const notConnected = !discordUserId;
      const connectedButNotJoined =
        Boolean(discordUserId) && guildMemberIds !== null && !guildMemberIds.has(discordUserId);
      return notConnected || connectedButNotJoined;
    });

    const { targets, skippedUsers } = filterDiscordEmailTargets(
      candidates,
      recipientMode,
      recipientEmailSet
    );

    const subject = "Action required: connect & join Discord to attend your classes";
    const html = `<p>Hi there,</p>
<p>Our records show you have upcoming classes but have <strong>not yet finished setting up Discord</strong>. Classes are held in our Discord server, so you must complete <strong>both</strong> of the following to attend:</p>
<ol>
  <li><strong>Connect your Discord account</strong> to your YanLearn profile.</li>
  <li><strong>Join the YanLearn Discord server.</strong></li>
</ol>
<p>To do this:</p>
<ol>
  <li>Sign in to your YanLearn account.</li>
  <li>Click your profile card in the top-right corner.</li>
  <li>Click <strong>Connect Discord</strong> and authorize your Discord account.</li>
  <li>After authorizing, you will be redirected to the server invite page — accept it to join.</li>
</ol>
<p>If you connected Discord but closed that tab before joining, open your profile card and click <strong>Join Discord Server</strong> to retry.</p>
<p><strong>Please complete both steps before your next class</strong>, otherwise you will not be able to attend.</p>
<p>Thanks,<br/>The YanLearn Team</p>`;

    const targetEmails = targets
      .map((item) => normalizeEmail(String(item.email ?? "")))
      .filter(Boolean);

    const { totalRecipients, sentCount, failed } = await sendBccEmail(
      targetEmails,
      subject,
      html
    );

    return NextResponse.json({
      targetCount: totalRecipients,
      sentCount,
      failedCount: failed.length,
      recipientMode,
      skippedCount: skippedUsers.length,
      skippedEmails: skippedUsers
        .map((item) => normalizeEmail(String(item.email ?? "")))
        .filter(Boolean),
      membershipKnown: guildMemberIds !== null,
      failed,
    });
  }

  if (body?.action === "notify_discord_transition") {
    const studentUsers = users.filter((item) => {
      const email = normalizeEmail(String(item.email ?? ""));
      const role = resolveUserRole(email, item.role ?? null);
      return Boolean(email) && role === "student";
    });

    const { targets, skippedUsers } = filterDiscordEmailTargets(
      studentUsers,
      recipientMode,
      recipientEmailSet
    );

    const subject = "Important Update: Classes are moving to Discord!";
    const failed: Array<{ email: string; error: string }> = [];
    let sentCount = 0;

    for (const [index, target] of targets.entries()) {
      const email = normalizeEmail(String(target.email ?? ""));
      if (!email) continue;

      const recipientName = escapeHtml((target.full_name ?? "").trim() || "there");
      const emailResult = await sendEmail(
        email,
        subject,
        `<p>Hi ${recipientName},</p>
<p>We have an important update regarding how classes will be hosted! Going forward, our classes will be transitioning from Zoom to Discord.</p>
<p><strong>How it works:</strong></p>
<ul>
  <li>You will need to connect your Discord account to your YanLearn profile and join our Discord server.</li>
  <li>Notifications and links to voice channels for your classes will be sent directly within our Discord server.</li>
</ul>
<p><em>Note: from September 8, 2026, courses taught by our lead tutor, Yan Xu, also run in our Discord server rather than on Schoolhouse.</em></p>
<p>Please let us know if you have any questions!</p>
<p>Thanks,<br/>The YanLearn Team</p>`
      );

      if (!emailResult.ok) {
        failed.push({
          email,
          error: emailResult.error ?? "Unknown email failure.",
        });
      } else {
        sentCount += 1;
      }

      if (index < targets.length - 1) {
        await sleep(150);
      }
    }

    return NextResponse.json({
      targetCount: targets.length,
      sentCount,
      failedCount: failed.length,
      recipientMode,
      skippedCount: skippedUsers.length,
      skippedEmails: skippedUsers
        .map((item) => normalizeEmail(String(item.email ?? "")))
        .filter(Boolean),
      failed,
    });
  }

  // Handle notify_discord_unlinked
  const unlinkedUsers = users.filter((item) => {
    const email = normalizeEmail(String(item.email ?? ""));
    const discordUserId = (item.discord_user_id ?? "").trim();
    return Boolean(email) && !discordUserId;
  });
  const { targets, skippedUsers } = filterDiscordEmailTargets(
    unlinkedUsers,
    recipientMode,
    recipientEmailSet
  );

  const subject = "YanLearn Discord server is now live";
  const failed: Array<{ email: string; error: string }> = [];
  let sentCount = 0;

  for (const [index, target] of targets.entries()) {
    const email = normalizeEmail(String(target.email ?? ""));
    if (!email) {
      continue;
    }

    const recipientName = escapeHtml((target.full_name ?? "").trim() || "there");
    const emailResult = await sendEmail(
      email,
      subject,
      `<p>Hi ${recipientName},</p>
<p>We have just launched the YanLearn Discord server.</p>
<p><strong>Connecting Discord and joining the Discord server is crucial for lessons.</strong> Class reminders and voice channel links are sent through the Discord server, so please complete both steps before your next lesson.</p>
<p>To join, please follow these steps:</p>
<ol>
  <li>Sign in to your YanLearn account.</li>
  <li>Click your profile card in the top-right corner.</li>
  <li>Click <strong>Connect Discord</strong> and authorize your Discord account.</li>
  <li>After authorization, you will be redirected directly to the Discord server invite page to join.</li>
</ol>
<p>If you authorized Discord but closed that tab before joining, open your profile card and click <strong>Join Discord Server</strong> to retry.</p>
<p>This keeps server access limited to verified YanLearn users.</p>
<p>Thanks,<br/>Yan Xu</p>`
    );

    if (!emailResult.ok) {
      failed.push({
        email,
        error: emailResult.error ?? "Unknown email failure.",
      });
    } else {
      sentCount += 1;
    }

    // Pace requests to reduce provider throttling on larger batches.
    if (index < targets.length - 1) {
      await sleep(150);
    }
  }

  return NextResponse.json({
    targetCount: targets.length,
    sentCount,
    failedCount: failed.length,
    recipientMode,
    skippedCount: skippedUsers.length,
    skippedEmails: skippedUsers
      .map((item) => normalizeEmail(String(item.email ?? "")))
      .filter(Boolean),
    failed,
  });
}

export async function DELETE(request: NextRequest) {
  if (!supabaseUrl || !serviceRoleKey) {
    return NextResponse.json(
      { error: "Missing Supabase environment configuration." },
      { status: 500 }
    );
  }

  const user = await getRequestUser(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  if (!isFounder(resolveUserRole(user.email, user.role ?? null))) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  if (!serviceRoleKey) {
    return NextResponse.json(
      { error: "Missing SUPABASE_SERVICE_ROLE_KEY." },
      { status: 500 }
    );
  }

  const body = (await request.json().catch(() => null)) as
    | { userId?: string }
    | null;

  if (!body?.userId) {
    return NextResponse.json({ error: "Missing userId." }, { status: 400 });
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  const protection = await checkLeadershipProtection(adminClient, user, { id: body.userId });
  if (protection) return NextResponse.json({ error: protection.error }, { status: protection.status });

  // Make user's courses into limbo courses before deleting the user
  await adminClient
    .from("courses")
    .update({
      created_by: null,
      created_by_name: null,
      created_by_email: null,
    })
    .eq("created_by", body.userId);

  const { error: deleteError } = await adminClient
    .from("app_users")
    .delete()
    .eq("id", body.userId);

  if (deleteError) {
    return NextResponse.json(
      { error: deleteError.message ?? "Failed to delete user." },
      { status: 500 }
    );
  }

  return NextResponse.json({ success: true });
}
