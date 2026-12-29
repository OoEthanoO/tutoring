import { PGlite } from "@electric-sql/pglite";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { readClassroomCode } from "./classroomCode";
import { classroomCodeForMeeting } from "./classroomCodeServer";

it("reads codes and invite links, and treats empty as none", () => {
  expect(readClassroomCode(" abc123x ")).toBe("abc123x");
  expect(readClassroomCode("https://classroom.google.com/c/NzEy?cjc=abc123x")).toBe("abc123x");
  expect(readClassroomCode("  ")).toBeNull();
  expect(readClassroomCode(null)).toBeNull();
  for (const bad of [undefined, 1234567, "abc", "abc 123", "https://classroom.google.com/c/NzEy", "<b>hello</b>"]) {
    expect(readClassroomCode(bad), String(bad)).toBeUndefined();
  }
});

it("never keeps anyone out of class when the code can't be read", async () => {
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: null, error: { message: "no table" } }) };
  expect(await classroomCodeForMeeting({ from: () => query } as unknown as SupabaseClient, "course")).toBeNull();
});

it("keeps one code per course, out of reach of browsers", async () => {
  const db = new PGlite();
  const sql = readFileSync("supabase/migrations/20261229120000_course_classroom_codes.sql", "utf8");
  await db.exec("create role authenticated; create table courses(id uuid primary key); insert into courses values('11111111-1111-4111-8111-111111111111')");
  await db.exec(sql);
  await db.exec(sql); // Safe to run twice.
  const add = (code: string) => db.query("insert into course_classroom_codes(course_id, code) values('11111111-1111-4111-8111-111111111111', $1)", [code]);
  await expect(add("not a code")).rejects.toThrow();
  await add("abc123x");
  await expect(add("other99")).rejects.toThrow();
  await db.exec("grant all on course_classroom_codes to authenticated; set role authenticated");
  expect((await db.query("select * from course_classroom_codes")).rows).toEqual([]);
  await db.exec("reset role; delete from courses");
  expect((await db.query("select * from course_classroom_codes")).rows).toEqual([]);
  await db.close();
}, 30000);
