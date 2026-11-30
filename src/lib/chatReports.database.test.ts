import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** The course_chat_reports table's own guarantees (src/lib/chatReports.ts). */

const db = new PGlite();
const reporter = randomUUID(), author = randomUUID(), course = randomUUID(), message = randomUUID();
const migration = readFileSync("supabase/migrations/20261201120000_chat_reports.sql", "utf8");
const report = (reason = "spam", by = reporter) =>
  db.query(
    "insert into course_chat_reports(course_id, message_id, reporter_id, author_id, reason, message_body) values ($1,$2,$3,$4,$5,'hi')",
    [course, message, by, author, reason]
  );

beforeAll(async () => {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create table app_users(id uuid primary key);
    create table courses(id uuid primary key);
    create table course_chat_messages(id uuid primary key, course_id uuid references courses(id) on delete cascade);
  `);
  await db.exec(migration);
  await db.exec(migration);
  await db.query("insert into app_users values ($1), ($2)", [reporter, author]);
  await db.query("insert into courses values ($1)", [course]);
  await db.query("insert into course_chat_messages values ($1, $2)", [message, course]);
}, 30000);
afterAll(async () => { await db.close(); });

describe("course_chat_reports", () => {
  it("keeps one report per person and message", async () => {
    await report();
    await expect(report("again")).rejects.toThrow();
  });
  it("needs a reason of at most 500 characters", async () => {
    await expect(report("", author)).rejects.toThrow();
    await expect(report("x".repeat(501), author)).rejects.toThrow();
  });
  it("keeps a report when the reporter's account is deleted, and drops it with the message", async () => {
    await db.query("delete from app_users where id = $1", [reporter]);
    expect((await db.query("select reporter_id from course_chat_reports")).rows).toEqual([{ reporter_id: null }]);
    await db.query("delete from course_chat_messages where id = $1", [message]);
    expect((await db.query("select count(*)::int as n from course_chat_reports")).rows).toEqual([{ n: 0 }]);
  });
});
