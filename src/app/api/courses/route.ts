import { NextResponse, type NextRequest } from "next/server";
import { isComingSoonCourse } from "@/lib/comingSoon";
import { canSeeUnlistedCourse } from "@/lib/unlistedCourses";
import { withTutorEmailsFor } from "@/lib/courseListPrivacy";
import { createClient } from "@supabase/supabase-js";
import { canManageCourses, isExecutive, isFounder, isHighRankingChiefExecutive, resolveUserRole } from "@/lib/roles";
import { getRequestUser } from "@/lib/authServer";
import { relabelClassesForCourse } from "@/lib/classTools";
import { notifyCourseTutorsOfChanges } from "@/lib/courseChangeNotifications";
import { normalizeGradeLevel, serviceHourMultiplierForGrade } from "@/lib/serviceHours";
import { formatPaidFee, normalizePaidFee, paidStatusChangeBlocker } from "@/lib/paidCourses";
import { findPaidCourseBlocker } from "@/lib/paidCoursesServer";
import { webMeetingsConfigured } from "@/lib/meetConfig";
import { meetingMethodForNewCourse } from "@/lib/meetingMethod";

const supabaseUrl = process.env.SUPABASE_URL ?? "";
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";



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

  const role = resolveUserRole(user.email, user.role ?? null);
  if (!canManageCourses(role)) {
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
      title?: string;
      description?: string;
      isCompleted?: boolean;
      completedStartDate?: string;
      completedEndDate?: string;
      completedClassCount?: number;
      maxStudents?: number;
      gradeLevel?: number | string | null;
      recordingsEnabled?: boolean;
      classes?: { title?: string; startsAt?: string; durationHours?: number }[];
    }
    | null;

  const title = body?.title?.trim() ?? "";
  const description = body?.description?.trim() ?? "";
  const isCompleted = body?.isCompleted === true;
  const completedStartDate = body?.completedStartDate?.trim() ?? "";
  const completedEndDate = body?.completedEndDate?.trim() ?? "";
  const completedClassCount =
    typeof body?.completedClassCount === "number"
      ? Math.floor(body.completedClassCount)
      : 0;
  const maxStudents =
    typeof body?.maxStudents === "number" && body.maxStudents > 0
      ? Math.floor(body.maxStudents)
      : null;
  // Drives the tutor's service-hour rate (grade 11/12 courses earn 2 hours per
  // class), so only the founder trio may set it.
  const gradeLevel = normalizeGradeLevel(body?.gradeLevel);
  // Same default as a course request: recorded unless someone says otherwise.
  // A completed course is history, so it is never marked for recording.
  const recordingsEnabled = !isCompleted && body?.recordingsEnabled !== false;
  const classes = Array.isArray(body?.classes) ? body?.classes ?? [] : [];
  const creatorName =
    String(user.full_name ?? "").trim() || user.email || "Unknown tutor";

  if (!title) {
    return NextResponse.json({ error: "Title is required." }, { status: 400 });
  }

  if (isCompleted && !isFounder(role)) {
    return NextResponse.json(
      { error: "Only the founder can create completed courses." },
      { status: 403 }
    );
  }

  if (isCompleted) {
    if (!completedStartDate || !completedEndDate || completedClassCount <= 0) {
      return NextResponse.json(
        {
          error:
            "Completed courses require start date, end date, and number of classes.",
        },
        { status: 400 }
      );
    }

    const startDate = new Date(completedStartDate);
    const endDate = new Date(completedEndDate);
    if (
      Number.isNaN(startDate.getTime()) ||
      Number.isNaN(endDate.getTime()) ||
      endDate.getTime() < startDate.getTime()
    ) {
      return NextResponse.json(
        { error: "Completed course dates are invalid." },
        { status: 400 }
      );
    }
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  const { data, error: insertError } = await adminClient
    .from("courses")
    .insert({
      title,
      description,
      is_completed: isCompleted,
      completed_start_date: isCompleted ? completedStartDate : null,
      completed_end_date: isCompleted ? completedEndDate : null,
      completed_class_count: isCompleted ? completedClassCount : null,
      max_students: isFounder(role) ? maxStudents : null,
      grade_level: isFounder(role) ? gradeLevel : null,
      created_by: user.id,
      created_by_name: creatorName,
      created_by_email: user.email ?? null,
      recordings_enabled: recordingsEnabled,
      // A completed course is history and has no class to meet in, so it
      // keeps the column default and never counts as a website course.
      ...(isCompleted ? {} : { meeting_method: meetingMethodForNewCourse(webMeetingsConfigured()) }),
    })
    .select(
      "id, title, short_name, description, is_completed, completed_start_date, completed_end_date, completed_class_count, max_students, donation_fee, is_paid, paid_fee, grade_level, created_by, created_by_name, created_by_email, is_co_taught, co_tutor_id, co_tutor_name, co_tutor_email, recordings_enabled, meeting_method, coming_soon, created_at, deleted_at"
    )
    .single();

  if (insertError || !data) {
    return NextResponse.json(
      { error: insertError?.message ?? "Failed to create course." },
      { status: 500 }
    );
  }

  let createdClasses:
    | { id: string; title: string; starts_at: string; created_at: string }[]
    | null = null;

  const classRows = classes
    .map((item) => ({
      title: item?.title?.trim() ?? "",
      startsAt: item?.startsAt?.trim() ?? "",
      durationHours: isFounder(role) && typeof item?.durationHours === "number" ? item.durationHours : 1,
    }))
    .filter((item) => item.title && item.startsAt);



  if (!isCompleted && classRows.length > 0) {
    const { data: classData, error: classError } = await adminClient
      .from("course_classes")
      .insert(
        classRows.map((item) => ({
          course_id: data.id,
          title: item.title,
          starts_at: item.startsAt,
          duration_hours: item.durationHours,
          created_by: user.id,
        }))
      )
      .select("id, title, starts_at, duration_hours, created_at");

    if (classError || !classData) {
      return NextResponse.json(
        { error: classError?.message ?? "Failed to add classes." },
        { status: 500 }
      );
    }

    await relabelClassesForCourse(data.id, adminClient);

    const { data: latestClasses } = await adminClient
      .from("course_classes")
      .select("id, title, starts_at, duration_hours, created_at")
      .eq("course_id", data.id)
      .order("starts_at", { ascending: true });

    createdClasses = latestClasses || classData;
  }

  return NextResponse.json({
    course: {
      ...data,
      course_classes: createdClasses ?? [],
    },
  });
}

export async function GET(request: NextRequest) {
  if (!supabaseUrl || !serviceRoleKey) {
    return NextResponse.json(
      { error: "Missing Supabase environment configuration." },
      { status: 500 }
    );
  }

  const user = await getRequestUser(request);

  if (!serviceRoleKey) {
    return NextResponse.json(
      { error: "Missing SUPABASE_SERVICE_ROLE_KEY." },
      { status: 500 }
    );
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  const isManagement = user ? isFounder(resolveUserRole(user.email, user.role ?? null)) : false;

  // Deleted courses are management's alone, like deleting and restoring them.
  const trash = request.nextUrl.searchParams.get("trash") === "true";
  if (trash && !isManagement) {
    return NextResponse.json({ error: user ? "Forbidden." : "Unauthorized." }, { status: user ? 403 : 401 });
  }

  let query = adminClient
    .from("courses")
    .select(
      "id, title, short_name, description, is_completed, completed_start_date, completed_end_date, completed_class_count, max_students, donation_fee, is_paid, paid_fee, grade_level, created_by, created_by_name, created_by_email, is_co_taught, co_tutor_id, co_tutor_name, co_tutor_email, recordings_enabled, coming_soon, unlisted, created_at, deleted_at, course_classes(id, title, starts_at, duration_hours, created_at), course_enrollments(count)"
    );

  if (trash) {
    query = query.not("deleted_at", "is", null);
  } else {
    query = query.is("deleted_at", null);
  }

  query = query
    .order("created_at", { ascending: false })
    .order("starts_at", { foreignTable: "course_classes", ascending: true });

  const { data, error: listError } = await query;

  if (listError || !data) {
    return NextResponse.json(
      { error: listError?.message ?? "Failed to load courses." },
      { status: 500 }
    );
  }

  const { data: requestData } = user
    ? await adminClient
      .from("course_enrollment_requests")
      .select("id, course_id, status, rejection_reason")
      .eq("student_id", user.id)
    : { data: [] };

  const { data: enrollmentData } = user
    ? await adminClient
      .from("course_enrollments")
      .select("course_id")
      .eq("student_id", user.id)
    : { data: [] };

  const requestByCourse = new Map<string, { id: string; status: string; rejectionReason: string | null }>();
  (requestData ?? []).forEach((request) => {
    requestByCourse.set(request.course_id, {
      id: request.id,
      status: request.status,
      rejectionReason: request.rejection_reason,
    });
  });

  const enrolledSet = new Set(
    (enrollmentData ?? []).map((item) => item.course_id)
  );

  const creatorIds = Array.from(
    new Set(data.map((course) => course.created_by).filter(Boolean))
  ) as string[];

  const { data: donationData } = creatorIds.length
    ? await adminClient
      .from("tutor_profiles")
      .select("user_id, donation_link, payment_note")
      .in("user_id", creatorIds)
    : { data: [] };

  const donationMap = new Map(
    (donationData ?? []).map((row) => [row.user_id, row.donation_link ?? null])
  );
  const paymentNoteMap = new Map(
    (donationData ?? []).map((row) => [row.user_id, row.payment_note ?? null])
  );

  const { data: creatorUsers } = creatorIds.length
    ? await adminClient
      .from("app_users")
      .select("id, strike_count")
      .in("id", creatorIds)
    : { data: [] };

  const strikesMap = new Map(
    (creatorUsers ?? []).map((row) => [row.id, row.strike_count ?? 0])
  );

  // An unlisted course is shown only to management, its tutors and its students.
  const visible = data.filter((course) =>
    canSeeUnlistedCourse(course, { userId: user?.id ?? null, isManagement, enrolled: enrolledSet.has(course.id) })
  );

  const courses = visible.map((course) => {
    const request = requestByCourse.get(course.id);
    const enrolled = enrolledSet.has(course.id);
    const enrollmentStatus: string | null = enrolled
      ? "enrolled"
      : request?.status ?? null;

    // A "Coming soon" course shows no fee or donation anywhere until it opens.
    const hidePrice = !trash && isComingSoonCourse(course);

    return {
      ...withTutorEmailsFor(course, { isManagement }),
      ...(hidePrice ? { donation_fee: null, paid_fee: null } : {}),
      enrollment_count: course.course_enrollments?.[0]?.count ?? 0,
      // A paid course is paid straight to its tutor, so it has no donation link.
      // The tutor's payment note takes its place, and only for signed-in users:
      // it can hold a tutor's own contact details.
      donation_link: course.is_paid || hidePrice ? null : donationMap.get(course.created_by ?? "") ?? null,
      payment_note: course.is_paid && user && !hidePrice ? paymentNoteMap.get(course.created_by ?? "") ?? null : null,
      created_by_strike_count: strikesMap.get(course.created_by ?? "") ?? 0,
      enrollment_status: enrollmentStatus,
      enrollment_request_id: request?.id ?? null,
      enrollment_rejection_reason: enrollmentStatus === "rejected" ? request?.rejectionReason ?? null : null,
    };
  });

  return NextResponse.json({ courses });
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

  const role = resolveUserRole(user.email, user.role ?? null);
  if (!isFounder(role)) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  if (!serviceRoleKey) {
    return NextResponse.json(
      { error: "Missing SUPABASE_SERVICE_ROLE_KEY." },
      { status: 500 }
    );
  }

  const body = (await request.json().catch(() => null)) as
    | { courseId?: string; permanent?: boolean }
    | null;

  if (!body?.courseId) {
    return NextResponse.json({ error: "Missing course id." }, { status: 400 });
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  if (body.courseId === "all_trash") {
    const { error: deleteError } = await adminClient
      .from("courses")
      .delete()
      .not("deleted_at", "is", null);

    if (deleteError) {
      return NextResponse.json(
        { error: deleteError.message ?? "Failed to empty trash." },
        { status: 500 }
      );
    }
    return NextResponse.json({ success: true });
  }

  if (body.permanent) {
    const { error: deleteError } = await adminClient
      .from("courses")
      .delete()
      .eq("id", body.courseId);

    if (deleteError) {
      return NextResponse.json(
        { error: deleteError.message ?? "Failed to permanently delete course." },
        { status: 500 }
      );
    }
  } else {
    const { error: deleteError } = await adminClient
      .from("courses")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", body.courseId);

    if (deleteError) {
      return NextResponse.json(
        { error: deleteError.message ?? "Failed to move course to trash." },
        { status: 500 }
      );
    }
  }

  return NextResponse.json({ success: true });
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

  const role = resolveUserRole(user.email, user.role ?? null);
  if (!isFounder(role)) {
    return NextResponse.json({ error: "Forbidden. Only founders, CEOs, and COOs can edit courses." }, { status: 403 });
  }

  if (!serviceRoleKey) {
    return NextResponse.json(
      { error: "Missing SUPABASE_SERVICE_ROLE_KEY." },
      { status: 500 }
    );
  }

  const body = (await request.json().catch(() => null)) as
    | {
      courseId?: string;
      title?: string;
      shortName?: string | null;
      description?: string | null;
      createdBy?: string | null;
      maxStudents?: number | null;
      donationFee?: number | null;
      isPaid?: boolean;
      paidFee?: number | string | null;
      gradeLevel?: number | string | null;
      completedStartDate?: string | null;
      completedEndDate?: string | null;
      completedClassCount?: number | null;
      recordingsEnabled?: boolean;
      meetingMethod?: string;
      comingSoon?: boolean;
      unlisted?: boolean;
      restore?: boolean;
    }
    | null;

  if (!body?.courseId) {
    return NextResponse.json({ error: "Missing course id." }, { status: 400 });
  }

  const title =
    typeof body.title === "string" ? body.title.trim() : undefined;
  const description =
    typeof body.description === "string" ? body.description.trim() : undefined;
  const shortName =
    body.shortName === null
      ? null
      : typeof body.shortName === "string"
        ? body.shortName.trim()
        : undefined;
  const createdBy =
    body.createdBy === null
      ? null
      : typeof body.createdBy === "string" && body.createdBy.trim()
        ? body.createdBy.trim()
        : undefined;
  const maxStudents =
    body.maxStudents === null
      ? null
      : typeof body.maxStudents === "number" && body.maxStudents > 0
        ? Math.floor(body.maxStudents)
        : undefined;
  const donationFee =
    body.donationFee === null
      ? null
      : typeof body.donationFee === "number" && body.donationFee >= 0
        ? body.donationFee
        : undefined;
  // Paid course (PAID_COURSES.md): the fee is paid straight to the tutor.
  const isPaidInput = typeof body.isPaid === "boolean" ? body.isPaid : undefined;
  const paidFeeInput = body.paidFee;
  const touchesPaid = isPaidInput !== undefined || paidFeeInput !== undefined;
  // Grade level drives the tutor's service-hour rate: grade 11/12 courses are
  // worth 2 hours per class instead of 1.5.
  const gradeLevel =
    body.gradeLevel === undefined ? undefined : normalizeGradeLevel(body.gradeLevel);
  const completedStartDate =
    typeof body.completedStartDate === "string" ? body.completedStartDate.trim() : undefined;
  const completedEndDate =
    typeof body.completedEndDate === "string" ? body.completedEndDate.trim() : undefined;
  const completedClassCount =
    typeof body.completedClassCount === "number" ? Math.floor(body.completedClassCount) : undefined;
  const recordingsEnabled =
    typeof body.recordingsEnabled === "boolean" ? body.recordingsEnabled : undefined;
  const comingSoon =
    typeof body.comingSoon === "boolean" ? body.comingSoon : undefined;
  const unlisted =
    typeof body.unlisted === "boolean" ? body.unlisted : undefined;
  // Where the course's classes meet: the website or Discord (legacy).
  const meetingMethod =
    body.meetingMethod === "web" || body.meetingMethod === "discord" ? body.meetingMethod : undefined;
  if (body.meetingMethod !== undefined && meetingMethod === undefined) {
    return NextResponse.json({ error: "Classes meet on the website or on Discord." }, { status: 400 });
  }
  if (meetingMethod !== undefined && !isFounder(role)) {
    return NextResponse.json(
      { error: "Only the founder, CEO, or COO can change where a course's classes meet." },
      { status: 403 }
    );
  }
  if (meetingMethod === "web" && !webMeetingsConfigured()) {
    return NextResponse.json(
      { error: "Classes can't meet on the website yet: its class rooms are not set up on this server. The course stays on Discord." },
      { status: 400 }
    );
  }

  if (title !== undefined && !title) {
    return NextResponse.json({ error: "Title is required." }, { status: 400 });
  }

  if (
    title === undefined &&
    description === undefined &&
    shortName === undefined &&
    createdBy === undefined &&
    maxStudents === undefined &&
    donationFee === undefined &&
    !touchesPaid &&
    gradeLevel === undefined &&
    recordingsEnabled === undefined &&
    meetingMethod === undefined &&
    comingSoon === undefined &&
    unlisted === undefined &&
    body.restore !== true
  ) {
    return NextResponse.json(
      { error: "Nothing to update." },
      { status: 400 }
    );
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  const { data: previousCourse } = await adminClient
    .from("courses")
    .select("id, title, description, short_name, max_students, donation_fee, is_paid, paid_fee, is_co_taught, co_tutor_id, grade_level, completed_start_date, completed_end_date, completed_class_count, created_by, created_by_name, created_by_email, course_classes(starts_at), course_enrollments(count)")
    .eq("id", body.courseId)
    .maybeSingle();

  const updatePayload: {
    title?: string;
    short_name?: string | null;
    description?: string | null;
    max_students?: number | null;
    donation_fee?: number | null;
    is_paid?: boolean;
    paid_fee?: number | null;
    grade_level?: number | null;
    created_by?: string | null;
    created_by_name?: string | null;
    created_by_email?: string | null;
    completed_start_date?: string | null;
    completed_end_date?: string | null;
    completed_class_count?: number | null;
    recordings_enabled?: boolean;
    meeting_method?: "discord" | "web";
    meeting_method_changed_at?: string;
    coming_soon?: boolean;
    unlisted?: boolean;
    deleted_at?: string | null;
  } = {};
  if (title !== undefined) {
    updatePayload.title = title;
  }
  if (body.restore === true) {
    updatePayload.deleted_at = null;
  }
  if (recordingsEnabled !== undefined) {
    // Turning it off exempts the tutor from YanLearn Recorder for this course:
    // no reminder to open it, and the app never claims its classes.
    updatePayload.recordings_enabled = recordingsEnabled;
  }
  if (meetingMethod !== undefined) {
    updatePayload.meeting_method = meetingMethod;
    // The start of the week a course moved to the website keeps its Discord channel.
    updatePayload.meeting_method_changed_at = new Date().toISOString();
  }
  if (comingSoon !== undefined) {
    // Keeps the course under "Coming soon", closed to enrollment, even with
    // class dates (src/lib/comingSoon.ts).
    updatePayload.coming_soon = comingSoon;
  }
  if (unlisted !== undefined) {
    // Hidden from the course list and closed to enrollment (src/lib/unlistedCourses.ts).
    updatePayload.unlisted = unlisted;
  }
  if (description !== undefined) {
    updatePayload.description = description ? description : null;
  }
  if (shortName !== undefined) {
    if (!isFounder(role)) {
      return NextResponse.json(
        { error: "Only the founder can set short name." },
        { status: 403 }
      );
    }
    updatePayload.short_name = shortName || null;
  }
  if (maxStudents !== undefined) {
    if (!isFounder(role)) {
      return NextResponse.json(
        { error: "Only the founder can set max students." },
        { status: 403 }
      );
    }
    updatePayload.max_students = maxStudents;
  }
  if (donationFee !== undefined) {
    if (!isHighRankingChiefExecutive(role)) {
      return NextResponse.json(
        { error: "Only CEO, COO, or founder can set donation fee." },
        { status: 403 }
      );
    }
    updatePayload.donation_fee = donationFee;
  }
  if (gradeLevel !== undefined) {
    if (!isFounder(role)) {
      return NextResponse.json(
        { error: "Only the founder, CEO, or COO can set the course grade level." },
        { status: 403 }
      );
    }
    updatePayload.grade_level = gradeLevel;
  }
  if (completedStartDate !== undefined || completedEndDate !== undefined || completedClassCount !== undefined) {
    if (!isFounder(role)) {
      return NextResponse.json(
        { error: "Only the founder can edit completed course details." },
        { status: 403 }
      );
    }
    if (completedStartDate !== undefined) updatePayload.completed_start_date = completedStartDate || null;
    if (completedEndDate !== undefined) updatePayload.completed_end_date = completedEndDate || null;
    if (completedClassCount !== undefined) updatePayload.completed_class_count = completedClassCount || null;
  }

  if (createdBy === null) {
    if (!isFounder(role)) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }
    updatePayload.created_by = null;
    updatePayload.created_by_name = null;
    updatePayload.created_by_email = null;
  } else if (createdBy !== undefined) {
    if (!isFounder(role)) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const { data: tutorUser, error: tutorError } = await adminClient
      .from("app_users")
      .select("id, email, full_name, role")
      .eq("id", createdBy)
      .maybeSingle();

    if (tutorError || !tutorUser) {
      return NextResponse.json(
        { error: "Unable to find selected tutor." },
        { status: 400 }
      );
    }

    if (resolveUserRole(tutorUser.email, tutorUser.role ?? null) === "student") {
      return NextResponse.json(
        { error: "Selected user is not a tutor." },
        { status: 400 }
      );
    }

    updatePayload.created_by = tutorUser.id;
    updatePayload.created_by_name =
      String(tutorUser.full_name ?? "").trim() || tutorUser.email || null;
    updatePayload.created_by_email = tutorUser.email ?? null;
  }

  // Paid courses. Only senior tutors with a payment note may teach one, a
  // course cannot switch once families have paid or donated, and a paid course
  // never carries a donation fee. Changing the tutor of a paid course runs the
  // same check against the new tutor.
  const wasPaid = Boolean(previousCourse?.is_paid);
  const willBePaid = isPaidInput ?? wasPaid;
  if (touchesPaid || (wasPaid && (createdBy !== undefined || donationFee !== undefined))) {
    if (!previousCourse) {
      return NextResponse.json({ error: "Course not found." }, { status: 404 });
    }
    if (willBePaid && donationFee !== undefined && donationFee !== null) {
      return NextResponse.json(
        { error: "A paid course has no donation fee: families pay the tutor directly." },
        { status: 400 }
      );
    }
    if (willBePaid !== wasPaid) {
      const { count: pendingRequestCount, error: pendingError } = await adminClient
        .from("course_enrollment_requests")
        .select("id", { count: "exact", head: true })
        .eq("course_id", previousCourse.id)
        .eq("status", "pending");
      if (pendingError) {
        return NextResponse.json({ error: "Could not check this course's enrollment requests." }, { status: 503 });
      }
      const nowMs = Date.now();
      const switchBlocker = paidStatusChangeBlocker({
        hasStartedClass: (previousCourse.course_classes ?? []).some(
          (item: { starts_at: string }) => new Date(item.starts_at).getTime() <= nowMs
        ),
        enrollmentCount: previousCourse.course_enrollments?.[0]?.count ?? 0,
        pendingRequestCount: pendingRequestCount ?? 0,
      });
      if (switchBlocker) {
        return NextResponse.json({ error: switchBlocker }, { status: 400 });
      }
    }
    // An edit that changes neither the paid setting nor the tutor (a new
    // title, say) is not held to the tutor's standing again.
    if (willBePaid && (touchesPaid || createdBy !== undefined)) {
      const nextFee = paidFeeInput !== undefined ? paidFeeInput : previousCourse.paid_fee;
      let paidBlocker: string | null;
      try {
        paidBlocker = await findPaidCourseBlocker(adminClient, {
          ownerId: createdBy === undefined ? previousCourse.created_by : updatePayload.created_by,
          coTutorId: previousCourse.is_co_taught ? previousCourse.co_tutor_id : null,
          fee: nextFee,
        });
      } catch {
        return NextResponse.json({ error: "Could not check senior tutor standing." }, { status: 503 });
      }
      if (paidBlocker) {
        return NextResponse.json({ error: paidBlocker }, { status: 400 });
      }
      if (touchesPaid) {
        updatePayload.is_paid = true;
        updatePayload.paid_fee = normalizePaidFee(nextFee);
        updatePayload.donation_fee = null;
      }
    } else if (touchesPaid) {
      updatePayload.is_paid = false;
      updatePayload.paid_fee = null;
    }
  }

  let updateQuery = adminClient
    .from("courses")
    .update(updatePayload)
    .eq("id", body.courseId);

  if (isExecutive(role) && !isFounder(role) && createdBy === undefined) {
    updateQuery = updateQuery.eq("created_by", user.id);
  }

  const { data, error: updateError } = await updateQuery
    .select(
      "id, title, short_name, description, is_completed, completed_start_date, completed_end_date, completed_class_count, max_students, donation_fee, is_paid, paid_fee, grade_level, created_by, created_by_name, created_by_email, is_co_taught, co_tutor_id, co_tutor_name, co_tutor_email, recordings_enabled, meeting_method, coming_soon, unlisted, created_at, deleted_at"
    )
    .single();

  if (updateError || !data) {
    return NextResponse.json(
      {
        error:
          updateError?.message ??
          "Unable to update course. Ensure you own this course.",
      },
      { status: 500 }
    );
  }

  const changedBy = String(user.full_name ?? "").trim() || user.email || "a YanLearn admin";
  const changes: string[] = [];
  if (previousCourse) {
    if (title !== undefined && title !== previousCourse.title) {
      changes.push(`Course name changed from "${previousCourse.title ?? "Untitled"}" to "${title}".`);
    }
    if (
      description !== undefined &&
      (description || null) !== (previousCourse.description ?? null)
    ) {
      changes.push("Course description was updated.");
    }
    if (
      shortName !== undefined &&
      (shortName || null) !== (previousCourse.short_name ?? null)
    ) {
      changes.push(`Short name changed from "${previousCourse.short_name ?? "None"}" to "${shortName || "None"}".`);
    }
    if (
      maxStudents !== undefined &&
      maxStudents !== (previousCourse.max_students ?? null)
    ) {
      changes.push(`Max students changed from ${previousCourse.max_students ?? "Unlimited"} to ${maxStudents ?? "Unlimited"}.`);
    }
    if (
      donationFee !== undefined &&
      !willBePaid &&
      donationFee !== (previousCourse.donation_fee ?? null)
    ) {
      changes.push(`Donation fee changed from ${previousCourse.donation_fee ?? "None"} to ${donationFee ?? "None"}.`);
    }
    if (touchesPaid && willBePaid !== wasPaid) {
      changes.push(
        willBePaid
          ? `This is now a paid course: families pay ${formatPaidFee(data.paid_fee)} directly to the tutor instead of donating to SickKids. The tutor confirms each payment in My courses before management approves the enrollment, and the course earns no community service hours.`
          : "This is no longer a paid course: families donate through the tutor's donation link again, and the course earns community service hours."
      );
    } else if (touchesPaid && willBePaid && Number(previousCourse.paid_fee) !== Number(data.paid_fee)) {
      changes.push(`Course fee changed from ${formatPaidFee(previousCourse.paid_fee)} to ${formatPaidFee(data.paid_fee)}.`);
    }
    if (
      gradeLevel !== undefined &&
      gradeLevel !== (previousCourse.grade_level ?? null)
    ) {
      changes.push(
        `Course grade level changed from ${previousCourse.grade_level ?? "None"} to ${gradeLevel ?? "None"} — every hour taught is now worth ${serviceHourMultiplierForGrade(gradeLevel)} community service hours.`
      );
    }
    if (
      createdBy !== undefined &&
      (data.created_by ?? null) !== (previousCourse.created_by ?? null)
    ) {
      changes.push(`Course tutor changed from "${previousCourse.created_by_name ?? previousCourse.created_by_email ?? "None"}" to "${data.created_by_name ?? data.created_by_email ?? "None"}".`);
    }
    if (
      completedStartDate !== undefined &&
      (completedStartDate || null) !== (previousCourse.completed_start_date ?? null)
    ) {
      changes.push(`Completed-course start date changed from ${previousCourse.completed_start_date ?? "None"} to ${completedStartDate || "None"}.`);
    }
    if (
      completedEndDate !== undefined &&
      (completedEndDate || null) !== (previousCourse.completed_end_date ?? null)
    ) {
      changes.push(`Completed-course end date changed from ${previousCourse.completed_end_date ?? "None"} to ${completedEndDate || "None"}.`);
    }
    if (
      completedClassCount !== undefined &&
      (completedClassCount || null) !== (previousCourse.completed_class_count ?? null)
    ) {
      changes.push(`Completed-course class count changed from ${previousCourse.completed_class_count ?? "None"} to ${completedClassCount || "None"}.`);
    }
  }

  await notifyCourseTutorsOfChanges(adminClient, data.id, changes, changedBy);

  return NextResponse.json({ course: data });
}
