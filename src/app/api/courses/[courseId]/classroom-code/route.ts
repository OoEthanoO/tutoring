import { NextResponse, type NextRequest } from "next/server";
import { getAdminClient, getRequestUser } from "@/lib/authServer";
import { readClassroomCode } from "@/lib/classroomCode";
import { loadClassroomCode, saveClassroomCode } from "@/lib/classroomCodeServer";
import { canRunCourse, getCourseAccess } from "@/lib/courseAccess";
import { isAllowedRequestOrigin } from "@/lib/requestOrigin";

/** The course's Google Classroom code, for its tutors and management. Students see it in the class room. */
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ courseId: string }> };

const fail = (error: string, status: number) => ({ error: NextResponse.json({ error }, { status }) });

async function access(request: NextRequest, context: Context) {
  const user = await getRequestUser(request);
  if (!user) return fail("Sign in to manage the Google Classroom code.", 401);
  const db = getAdminClient();
  const found = await getCourseAccess(db, user, (await context.params).courseId);
  if (!found) return fail("Course not found.", 404);
  if (!canRunCourse(found.role)) return fail("Only this course's tutors and YanLearn management can change its Google Classroom code.", 403);
  return { db, courseId: found.course.id };
}

export async function GET(request: NextRequest, context: Context) {
  const result = await access(request, context);
  if ("error" in result) return result.error;
  try {
    return NextResponse.json({ code: await loadClassroomCode(result.db, result.courseId) });
  } catch (error) {
    console.error("Google Classroom code did not load:", error);
    return fail("Could not load the Google Classroom code.", 503).error;
  }
}

export async function POST(request: NextRequest, context: Context) {
  if (!isAllowedRequestOrigin(request)) return fail("Invalid request origin.", 403).error;
  const result = await access(request, context);
  if ("error" in result) return result.error;
  const body = await request.json().catch(() => null);
  const code = readClassroomCode(body?.code);
  if (code === undefined) return fail("Enter the class code from Google Classroom. It has only letters and numbers.", 400).error;
  try {
    await saveClassroomCode(result.db, result.courseId, code);
    return NextResponse.json({ code });
  } catch (error) {
    console.error("Google Classroom code did not save:", error);
    return fail("Could not save the Google Classroom code.", 503).error;
  }
}
