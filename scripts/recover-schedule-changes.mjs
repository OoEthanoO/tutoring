// Finds class changes made before schedule history began, for courses that
// were already running then, in the "Course Updated" emails kept in email_log.
// See "Courses that were already running" in SCHEDULE_REPORTS.md for what this
// cannot find. It sends nothing, and writes nothing unless --save is given.
//
//   node scripts/recover-schedule-changes.mjs                    all such courses
//   node scripts/recover-schedule-changes.mjs --course "Python"  titles containing this
//   node scripts/recover-schedule-changes.mjs --save             also add it to their reports
//
// Reads SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from .env.local. Apply
// 20261230120000_schedule_reports.sql first.
import { createClient } from "@supabase/supabase-js";
import dotenv from "dotenv";
import { afterSetup, coursesForEmail, parseUpdateEmail, summarizeRecovered } from "./scheduleEmails.mjs";

dotenv.config({ path: ".env.local", quiet: true });
const args = process.argv.slice(2);
const save = args.includes("--save");
const wanted = args.includes("--course") ? String(args[args.indexOf("--course") + 1] ?? "").toLowerCase() : "";

const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local.");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });

const all = async (page) => {
  const rows = [];
  for (;;) {
    const { data, error } = await page(rows.length, rows.length + 499);
    if (error) throw new Error(error.message);
    if (!data.length) return rows;
    rows.push(...data);
  }
};

const tracking = (await all((from, to) =>
  db.from("course_schedule_tracking").select("course_id, tracked_from, partial").order("course_id").range(from, to)
)).filter((row) => row.partial);
const trackedFrom = new Map(tracking.map((row) => [row.course_id, row.tracked_from]));

const courseRows = await all((from, to) =>
  db.from("courses").select("id, title, created_at, created_by, co_tutor_id, created_by_email, co_tutor_email").order("id").range(from, to));
const users = await all((from, to) => db.from("app_users").select("id, email").order("id").range(from, to));
const emailOf = new Map(users.map((user) => [user.id, user.email]));
// Every course takes part in the matching, so a repeat of the same title by
// the same tutor is noticed instead of being credited to the wrong one.
const courses = courseRows.map((course) => ({
  ...course,
  tutorEmails: [emailOf.get(course.created_by), emailOf.get(course.co_tutor_id), course.created_by_email, course.co_tutor_email].filter(Boolean),
}));

const emails = await all((from, to) =>
  db.from("email_log").select("id, created_at, subject, html, to_addresses, bcc_addresses")
    .like("subject", "Course Updated: %").order("id").range(from, to));
const { data: firstEmail } = await db.from("email_log").select("created_at").order("id").limit(1).maybeSingle();

const editsByCourse = new Map();
let unclear = 0;
for (const email of emails) {
  const edit = parseUpdateEmail(email.html, email.created_at);
  if (!edit) continue;
  const matches = coursesForEmail(email, courses);
  if (matches.length !== 1) {
    unclear += 1;
    console.log(`Not counted, ${matches.length ? "fits more than one course" : "fits no course"}: ${email.created_at} ${email.subject}`);
    continue;
  }
  const id = matches[0].id;
  // From then on the database itself records every change.
  if (!trackedFrom.has(id) || Date.parse(email.created_at) >= Date.parse(trackedFrom.get(id))) continue;
  editsByCourse.set(id, [...(editsByCourse.get(id) ?? []), edit]);
}

const breakdown = (counts) =>
  `${counts.early} with 24 h or more, ${counts.late} with less${counts.afterStart ? `, ${counts.afterStart} after the start` : ""}`;

let shown = 0;
for (const course of courses.filter((item) => trackedFrom.has(item.id))) {
  if (wanted && !String(course.title).toLowerCase().includes(wanted)) continue;
  const edits = afterSetup(editsByCourse.get(course.id) ?? [], Date.parse(course.created_at));
  if (edits.length === 0) continue;
  shown += 1;
  const from = [course.created_at, firstEmail?.created_at ?? course.created_at].sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  const found = summarizeRecovered(edits, from, trackedFrom.get(course.id));
  console.log(`\n${course.title} (created ${course.created_at.slice(0, 10)})`);
  console.log(`  At least ${found.moves.total + found.movesWithUnknownNotice} moves in ${found.moveEdits} edits (${breakdown(found.moves)}, ${found.movesWithUnknownNotice} of unknown notice)`);
  console.log(`  At least ${found.cancellations.total} cancellations (${breakdown(found.cancellations)}), ${found.addedCount} classes added`);
  for (const line of found.lines) console.log(`    ${line.at}  ${line.text}`);
  if (save) {
    const { error } = await db.from("course_schedule_tracking").update({ recovered: found }).eq("course_id", course.id);
    console.log(error ? `  NOT SAVED: ${error.message}` : "  Saved to its schedule report.");
  }
}
console.log(`\n${shown} course(s) with recovered changes; ${unclear} email(s) not counted. The email log starts ${firstEmail?.created_at ?? "empty"}: anything earlier is missing.`);
