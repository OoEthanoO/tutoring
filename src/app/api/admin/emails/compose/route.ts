import { NextResponse, type NextRequest } from "next/server";
import { getAdminClient, getRequestUser } from "@/lib/authServer";
import { isExecutive, isFounder, resolveAccountRole } from "@/lib/roles";
import { chunks, fetchAllRows, idChunkSize } from "@/lib/supabasePaging";
import { isEmailConfigured } from "@/lib/mailer";
import { sendBccEmail } from "@/lib/notificationsServer";
import { messageLimit, parseGrade, subjectLimit, type EmailDirectory, type EmailResult } from "@/lib/managementEmail";

const error = (message: string, status: number) => NextResponse.json({ error: message }, { status });

async function checkAccess(request: NextRequest) {
  const user = await getRequestUser(request);
  if (!user) return error("Sign in to manage email.", 401);
  if (!isFounder(resolveAccountRole(user))) return error("Only management can send email.", 403);
}

// An account address must be one mailbox, never an SMTP address list or group.
function mailbox(value: string | null) {
  const address = value?.trim().toLowerCase() ?? "";
  return /^[^\s@,;:<>()"\\]+@[^\s@,;:<>()"\\]+\.[^\s@,;:<>()"\\]+$/.test(address) ? address : "";
}

export async function GET(request: NextRequest) {
  const denied = await checkAccess(request);
  if (denied) return denied;

  try {
    const db = getAdminClient();
    const [users, courses, enrollments] = await Promise.all([
      fetchAllRows((from, to) => db.from("app_users")
        .select("id, full_name, email, grade, role, custom_role, custom_roles(role_level)")
        .order("full_name").order("id").range(from, to)),
      fetchAllRows((from, to) => db.from("courses").select("id, title, created_by_name, is_completed")
        .is("deleted_at", null).order("is_completed").order("title").order("id").range(from, to)),
      fetchAllRows((from, to) => db.from("course_enrollments").select("course_id, student_id")
        .order("course_id").order("student_id").range(from, to)),
    ]);
    // Tutors have a grade too, so only a student's grade is sent to the browser.
    const accounts = users.map(user => {
      const grade = isExecutive(resolveAccountRole(user)) ? undefined : parseGrade(user.grade);
      return {
        id: user.id, name: user.full_name?.trim() || "", email: mailbox(user.email),
        ...(grade ? { grade } : {}),
      };
    }).filter(account => account.email);
    // Enrollment, not a site's global role or an application, makes someone
    // a student of this course. Never use the old student_email snapshot.
    const students = new Map<string, string[]>();
    for (const row of enrollments) {
      const ids = students.get(row.course_id) ?? [];
      ids.push(row.student_id);
      students.set(row.course_id, ids);
    }
    const directory: EmailDirectory = {
      accounts,
      courses: courses.map(course => ({
        id: course.id, title: [course.title, course.created_by_name].filter(Boolean).join(" · "),
        completed: course.is_completed,
        studentIds: students.get(course.id) ?? [],
      })),
    };
    return NextResponse.json(directory, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return error("Could not load accounts and courses. Please try again.", 503);
  }
}

const accountId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

export async function POST(request: NextRequest) {
  const denied = await checkAccess(request);
  if (denied) return denied;
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return error("Expected JSON.", 415);
  }
  const body = await request.json().catch(() => null);
  if (!Array.isArray(body?.accountIds) || !body.accountIds.length ||
      !body.accountIds.every((id: unknown) => typeof id === "string" && accountId.test(id))) {
    return error("Choose at least one YanLearn account.", 400);
  }
  if (typeof body.subject !== "string" || !body.subject.trim() ||
      body.subject.length > subjectLimit || /[\r\n]/.test(body.subject) ||
      typeof body.message !== "string" || !body.message.trim() || body.message.length > messageLimit) {
    return error("Enter a single-line subject and a message within the length limits.", 400);
  }
  if (!isEmailConfigured()) return error("Email delivery is not configured. Nothing was sent.", 503);

  // The browser chooses accounts only. Resolve every address before sending
  // the first batch so a failed lookup can't cause a partial mailing.
  const ids = [...new Set<string>(body.accountIds)];
  const addresses = new Map<string, string>();
  try {
    const db = getAdminClient();
    for (const batch of chunks(ids, idChunkSize)) {
      const users = await fetchAllRows((from, to) => db.from("app_users").select("id, email")
        .in("id", batch).order("id").range(from, to));
      for (const user of users) {
        const email = mailbox(user.email);
        if (email) addresses.set(user.id, email);
      }
    }
  } catch {
    return error("Could not check the recipients. Nothing was sent.", 503);
  }
  if (addresses.size !== ids.length) {
    return error("An account is no longer available. Refresh the recipients before sending. Nothing was sent.", 409);
  }

  const text = body.message.trim().replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/\r\n?|\n/g, "<br>");
  const { sentCount, failed } = await sendBccEmail(
    [...new Set(addresses.values())], body.subject.trim(), `<div>${text}</div>`
  );
  const refused = new Set(failed.map(item => item.email));
  const result: EmailResult = {
    sentCount, failedIds: ids.filter(id => refused.has(addresses.get(id)!)),
  };
  return NextResponse.json(result);
}
