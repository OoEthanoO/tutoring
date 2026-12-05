import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { canManageCourses, isFounder, resolveUserRole } from "@/lib/roles";
import { getRequestUser } from "@/lib/authServer";

import { websiteTutorPolicyNotice } from "@/lib/tutorChatPolicy";

const supabaseUrl = process.env.SUPABASE_URL ?? "";
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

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

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  let query = adminClient
    .from("courses")
    .select(
      "id, title, short_name, description, is_completed, completed_start_date, completed_end_date, completed_class_count, max_students, donation_fee, is_paid, paid_fee, grade_level, recordings_enabled, meeting_method, coming_soon, created_by, created_by_name, created_by_email, created_at, deleted_at, course_classes(id, title, starts_at, duration_hours, created_at), course_enrollments(id, student_id, student_name, student_email, created_at)"
    )
    .is("deleted_at", null)
    .order("created_at", { ascending: false });

  if (!isFounder(role)) {
    query = query.eq("created_by", user.id);
  }

  const { data, error: listError } = await query;

  if (listError || !data) {
    return NextResponse.json(
      { error: listError?.message ?? "Failed to load courses." },
      { status: 500 }
    );
  }

  // Enrich enrollments with grade/school from app_users
  const studentIds = Array.from(
    new Set(
      data.flatMap((course: Record<string, unknown>) =>
        ((course.course_enrollments as Array<Record<string, unknown>>) ?? []).map(
          (e) => e.student_id as string
        )
      ).filter(Boolean)
    )
  );

  let gradeSchoolMap = new Map<string, { grade: string; school: string }>();
  if (studentIds.length > 0) {
    const { data: studentData } = await adminClient
      .from("app_users")
      .select("id, grade, school")
      .in("id", studentIds);

    gradeSchoolMap = new Map(
      (studentData ?? []).map((row) => [
        row.id as string,
        { grade: (row.grade as string) ?? "", school: (row.school as string) ?? "" },
      ])
    );
  }

  const enrichedCourses = data.map((course: Record<string, unknown>) => ({
    ...course,
    course_enrollments: (
      (course.course_enrollments as Array<Record<string, unknown>>) ?? []
    ).map((enrollment) => {
      const info = gradeSchoolMap.get(enrollment.student_id as string);
      return {
        ...enrollment,
        student_grade: info?.grade ?? "",
        student_school: info?.school ?? "",
      };
    }),
  }));

  // This checks only assignment and the viewer's device, never chat content.
  const { data: websiteCourses, error: eligibilityError } = await adminClient
    .from("courses")
    .select("id")
    .eq("meeting_method", "web")
    .is("deleted_at", null)
    .eq("unlisted", false)
    .or("created_by.eq." + user.id + ",co_tutor_id.eq." + user.id)
    .limit(1);
  const tutorChatPolicy = !eligibilityError && websiteCourses?.length
    ? await websiteTutorPolicyNotice(adminClient, user.id)
    : null;
  return NextResponse.json({ courses: enrichedCourses, tutorChatPolicy }, { headers: { "Cache-Control": "private, no-store" } });
}
