import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** The change log's trigger and the first fill of the tables (SCHEDULE_REPORTS.md). */

const db = new PGlite();
const migration = readFileSync("supabase/migrations/20261230120000_schedule_reports.sql", "utf8");
const running = randomUUID(), soon = randomUUID(), noTutor = randomUUID(), imported = randomUUID(), empty = randomUUID();
const course = randomUUID(), lesson = randomUUID();
const log = async (courseId = course) =>
  (await db.query<{ kind: string; edit_id: string; old_starts_at: Date | null; new_starts_at: Date | null; class_id: string }>(
    "select * from course_schedule_changes where course_id = $1 order by id", [courseId])).rows;

beforeAll(async () => {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create table courses(id uuid primary key, is_completed boolean not null default false, coming_soon boolean not null default false,
      created_by_name text, created_by_email text, deleted_at timestamptz);
    create table course_classes(id uuid primary key default gen_random_uuid(), course_id uuid not null references courses(id) on delete cascade,
      title text not null default 'Class', starts_at timestamptz not null, duration_hours numeric(4,2) not null default 1);
  `);
  await db.query(`insert into courses(id, is_completed, coming_soon, created_by_name) values
    ($1, false, false, 'Tutor'), ($2, false, true, 'Tutor'), ($3, false, false, null), ($4, true, false, 'Tutor'), ($5, false, false, 'Tutor')`,
    [running, soon, noTutor, imported, empty]);
  for (const id of [running, running, soon, noTutor, imported]) {
    await db.query("insert into course_classes(course_id, starts_at) values ($1, '2027-01-12T22:00:00Z')", [id]);
  }
  await db.exec(migration);
  // Applying it twice must change nothing: courses made in between keep their history.
  await db.query("insert into courses(id, created_by_name) values ($1, 'Tutor')", [course]);
  await db.query("insert into course_classes(course_id, starts_at) values ($1, '2027-01-12T22:00:00Z')", [course]);
  await db.exec(migration);
  await db.exec("grant all on all tables in schema public to service_role");
}, 30000);
beforeEach(async () => {
  await db.query("delete from course_classes where course_id = $1", [course]);
  await db.query("insert into course_classes(id, course_id, starts_at) values ($1, $2, '2027-01-12T22:00:00Z')", [lesson, course]);
  await db.query("delete from course_schedule_changes where course_id = $1", [course]);
});
afterAll(async () => { await db.close(); });

describe("the first fill", () => {
  it("records existing classes and marks only courses already open as partial", async () => {
    expect((await log(running)).map((row) => row.kind)).toEqual(["initial", "initial"]);
    expect((await log(soon)).map((row) => row.kind)).toEqual(["initial"]);
    const { rows } = await db.query<{ course_id: string; partial: boolean; last: boolean }>(
      `select course_id, partial, published_change_id = (select max(id) from course_schedule_changes c where c.course_id = t.course_id) as last
       from course_schedule_tracking t`);
    expect(rows).toEqual([{ course_id: running, partial: true, last: true }]);
  });
});

describe("the change log", () => {
  it("records a move with both times, and ignores a rename or an unchanged time", async () => {
    await db.query("update course_classes set title = 'Class 1', starts_at = starts_at where id = $1", [lesson]);
    expect(await log()).toEqual([]);
    await db.query("update course_classes set starts_at = '2027-01-13T22:00:00Z' where id = $1", [lesson]);
    const [row] = await log();
    expect(row.kind).toBe("moved");
    expect([row.old_starts_at?.toISOString(), row.new_starts_at?.toISOString()]).toEqual(["2027-01-12T22:00:00.000Z", "2027-01-13T22:00:00.000Z"]);
  });

  it("does not take 70 minutes saved again for a change of length", async () => {
    await db.query("update course_classes set duration_hours = 70.0 / 60 where id = $1", [lesson]);
    await db.query("update course_classes set duration_hours = 70.0 / 60 where id = $1", [lesson]);
    expect((await log()).map((row) => row.kind)).toEqual(["resized"]);
  });

  it("groups one save's classes, and keeps later changes without an id apart", async () => {
    const second = randomUUID(), edit = randomUUID();
    await db.query("insert into course_classes(id, course_id, starts_at) values ($1, $2, '2027-01-19T22:00:00Z')", [second, course]);
    for (const id of [lesson, second]) {
      await db.query("update course_classes set starts_at = starts_at + interval '1 hour', schedule_edit_id = $2 where id = $1", [id, edit]);
    }
    await db.query("update course_classes set starts_at = starts_at + interval '1 hour' where id = $1", [lesson]);
    const moves = (await log()).filter((row) => row.kind === "moved").map((row) => row.edit_id);
    expect(moves.slice(0, 2)).toEqual([edit, edit]);
    expect(moves[2]).not.toBe(edit);
  });

  it("keeps a cancelled class, and records changes made as service_role", async () => {
    await db.exec("set role service_role");
    try { await db.query("delete from course_classes where id = $1", [lesson]); } finally { await db.exec("reset role"); }
    const rows = await log();
    expect(rows.map((row) => [row.kind, row.class_id])).toEqual([["removed", lesson]]);
  });

  it("lets a course be deleted for good, and its history goes with it", async () => {
    const gone = randomUUID();
    await db.query("insert into courses(id, created_by_name) values ($1, 'Tutor')", [gone]);
    await db.query("insert into course_classes(course_id, starts_at) values ($1, now()), ($1, now())", [gone]);
    await db.query("delete from courses where id = $1", [gone]);
    expect(await log(gone)).toEqual([]);
    expect((await db.query("select 1 from courses where id = $1", [gone])).rows).toEqual([]);
  });

  it("is closed to everyone but the service role", async () => {
    const { rows } = await db.query<{ relrowsecurity: boolean }>(
      "select relrowsecurity from pg_class where relname in ('course_schedule_changes', 'course_schedule_tracking')");
    expect(rows).toEqual([{ relrowsecurity: true }, { relrowsecurity: true }]);
  });
});
