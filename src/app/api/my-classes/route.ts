import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getRequestUser } from "@/lib/authServer";
import { isFounder, resolveUserRole } from "@/lib/roles";
import { classEndMs } from "@/lib/classTiming";
import { usesWebMeetings } from "@/lib/meetingMethod";
import { isAppRequest } from "@/lib/appClient";
import { hiddenFromStaffInApp } from "@/lib/unlistedCourses";

const supabaseUrl = process.env.SUPABASE_URL ?? "";
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

type CourseClassRow = {
  id: string;
  title: string;
  starts_at: string;
  duration_hours: number | string | null;
};

type EnrolledCourse = {
  id: string;
  title: string;
  deleted_at: string | null;
  created_by_name: string | null;
  created_by_email: string | null;
  meeting_method: string | null;
  course_classes: CourseClassRow[] | null;
};

type EnrollmentStudentRow = {
  student_name: string | null;
  student_email: string | null;
};

type UpcomingClass = {
  id: string;
  course_id: string;
  course_title: string;
  class_title: string;
  starts_at: string;
  duration_hours: number;
  role_in_course: "student" | "tutor" | "founder";
  tutor_name: string;
  students?: { name: string | null; email: string | null }[];
  /** Whether this class is recorded with YanLearn Recorder. */
  recordings_enabled?: boolean;
  /** The class meets in the website's own class room, not on Discord. */
  meets_on_website: boolean;
};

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

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  const role = resolveUserRole(user.email, user.role ?? null);
  const isFounderUser = isFounder(role);

  const nowMs = Date.now();
  const upcomingClasses: UpcomingClass[] = [];
  const seenClassIds = new Set<string>();

  // Fetch classes where user is enrolled as a student
  const { data: enrolledData, error: enrolledError } = await adminClient
    .from("course_enrollments")
    .select(
      "course:courses(id, title, deleted_at, created_by_name, created_by_email, meeting_method, course_classes(id, title, starts_at, duration_hours))"
    )
    .eq("student_id", user.id);

  if (!enrolledError && enrolledData) {
    for (const item of enrolledData) {
      // Supabase types a to-one embed as an array; it is a single object at runtime.
      const course = item.course as unknown as EnrolledCourse | null;
      if (!course || course.deleted_at) continue;
      const classes = course.course_classes || [];
      for (const cls of classes) {
        const startMs = new Date(cls.starts_at).getTime();
        const durationHours = Number.parseFloat(String(cls.duration_hours || "1"));
        const endMs = classEndMs(startMs, durationHours);
        
        if (endMs > nowMs) {
          upcomingClasses.push({
            id: cls.id,
            course_id: course.id,
            course_title: course.title,
            class_title: cls.title,
            starts_at: cls.starts_at,
            duration_hours: durationHours,
            role_in_course: "student",
            tutor_name: course.created_by_name || course.created_by_email || "Unknown tutor",
            meets_on_website: usesWebMeetings(course),
          });
          seenClassIds.add(cls.id);
        }
      }
    }
  }

  // Fetch classes where user is the tutor (creator) or if user is founder, all classes
  let query = adminClient
    .from("courses")
    .select(
      "id, title, created_by, co_tutor_id, created_by_name, created_by_email, deleted_at, recordings_enabled, meeting_method, unlisted, course_classes(id, title, starts_at, duration_hours), course_enrollments(student_name, student_email)"
    )
    .is("deleted_at", null);

  if (!isFounderUser) {
    query = query.or(`created_by.eq.${user.id},co_tutor_id.eq.${user.id}`);
  }

  const inApp = isAppRequest(request.headers.get("user-agent"));
  const { data: taughtData, error: taughtError } = await query;

  if (!taughtError && taughtData) {
    for (const course of taughtData) {
      // In the app an unlisted course is its students' alone (src/lib/unlistedCourses.ts).
      if (inApp && hiddenFromStaffInApp(course)) continue;
      const isUsuallyTutor = course.created_by === user.id || course.co_tutor_id === user.id;
      const classes = course.course_classes || [];
      const enrollments = course.course_enrollments || [];
      const students = enrollments.map((e: EnrollmentStudentRow) => ({
        name: e.student_name,
        email: e.student_email,
      }));

      for (const cls of classes) {
        const startMs = new Date(cls.starts_at).getTime();
        const durationHours = Number.parseFloat(String(cls.duration_hours || "1"));
        const endMs = classEndMs(startMs, durationHours);
        
        if (endMs > nowMs) {
          // A tutor who is also enrolled must still receive their class controls.
          const previous = upcomingClasses.findIndex(c => c.id === cls.id);
          if (previous !== -1) upcomingClasses.splice(previous, 1);
          upcomingClasses.push({
            id: cls.id,
            course_id: course.id,
            course_title: course.title,
            class_title: cls.title,
            starts_at: cls.starts_at,
            duration_hours: durationHours,
            role_in_course: isUsuallyTutor ? "tutor" : "founder",
            tutor_name: course.created_by_name || course.created_by_email || "Unknown tutor",
            students,
            // A website class is recorded by the server; YanLearn Recorder is not involved.
            recordings_enabled: course.recordings_enabled !== false && !usesWebMeetings(course),
            meets_on_website: usesWebMeetings(course),
          });
          seenClassIds.add(cls.id);
        }
      }
    }
  }

  // Sort chronologically ascending
  upcomingClasses.sort(
    (a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime()
  );

  return NextResponse.json({ classes: upcomingClasses });
}
