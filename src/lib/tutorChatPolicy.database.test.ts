import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { tutorChatPolicyStart } from "./tutorChatPolicy";

const db = new PGlite();
const ids = Object.fromEntries(["tutor","co","student","web","discord","unlisted"].map(k => [k,randomUUID()]));
const start = new Date(Date.now() - 7 * 86400000).toISOString();
const ago = (hours: number) => new Date(Date.now() - hours * 3600000).toISOString();
const migration = readFileSync("supabase/migrations/20261205221000_tutor_chat_read_policy.sql","utf8");

beforeAll(async () => {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
     create table app_users(id uuid primary key);
     create table courses(id uuid primary key,created_by uuid,co_tutor_id uuid,meeting_method text,deleted_at timestamptz,unlisted boolean);
     create table course_enrollments(course_id uuid,student_id uuid);
     create table chat_blocks(blocker_id uuid,blocked_id uuid);
     create table course_chat_messages(id uuid primary key,course_id uuid,author_id uuid,kind text,created_at timestamptz,deleted_at timestamptz);
     create table course_chat_reads(course_id uuid,user_id uuid,last_read_at timestamptz,primary key (course_id,user_id));`);
  await db.exec(migration);
  await db.exec(migration);
  await db.query("insert into app_users values ($1),($2),($3)", [ids.tutor,ids.co,ids.student]);
  await db.query("insert into courses values ($1,$4,$5,'web',null,false),($2,$4,$5,'discord',null,false),($3,$4,$5,'web',null,true)", [ids.web,ids.discord,ids.unlisted,ids.tutor,ids.co]);
  await db.query("insert into course_enrollments values ($1,$4),($2,$4),($3,$4)", [ids.web,ids.discord,ids.unlisted,ids.student]);
}, 30000);
afterAll(async () => { await db.close(); });

async function send(courseId: string, authorId: string, hourAge: number, policy = true, kind = "message") {
  const id = randomUUID();
  await db.query("insert into course_chat_messages(id,course_id,author_id,kind,created_at,tutor_read_policy) values($1,$2,$3,$4,$5,$6)",[id,courseId,authorId,kind,ago(hourAge),policy]);
  return id;
}
async function outcomes(id: string) {
  const {rows} = await db.query<{tutor_id:string;outcome:string|null}>("select tutor_id,outcome from tutor_chat_read_obligations where message_id=$1",[id]);
  return Object.fromEntries(rows.map(r=>[r.tutor_id,r.outcome]));
}
async function mark(tutor:string,id?:string) {
  await db.query("select record_tutor_chat_read($1,$2,$3)",[ids.web,tutor,id ?? null]);
}
async function settle() {
  return (await db.query<{n:number}>("select settle_tutor_chat_reads($1) as n",[start])).rows[0].n;
}
describe("website tutor chat policy", () => {
  it("only tracks opted-in, enrolled student messages on listed website courses", async () => {
    const active = await send(ids.web,ids.student,1);
    expect(await outcomes(active)).toEqual({[ids.tutor]:null,[ids.co]:null});
    for (const id of [
      await send(ids.web,ids.student,96,false), await send(ids.discord,ids.student,96),
      await send(ids.unlisted,ids.student,96), await send(ids.web,ids.tutor,96),
      await send(ids.web,ids.student,96,true,"system"),
    ]) expect(await outcomes(id)).toEqual({});
  });
  it("counts exactly half each; a late read does not erase the half strike or get counted twice", async () => {
    const id = await send(ids.web,ids.student,80);
    await mark(ids.tutor,id);
    expect(await settle()).toBe(2);
    expect(await outcomes(id)).toEqual({[ids.tutor]:"half_strike",[ids.co]:"half_strike"});
    expect(await settle()).toBe(0);
    const {rows} = await db.query<{strikes:string}>("select strikes from tutor_chat_strike_counts(array[$1]::uuid[])",[ids.tutor]);
    expect(Number(rows[0].strikes)).toBe(0.5);
  });
  it("preserves an on-time read while not marking a message added after the displayed cutoff", async () => {
    const first = await send(ids.web,ids.student,2);
    const later = await send(ids.web,ids.student,1);
    await mark(ids.tutor,first);
    const {rows} = await db.query<{message_id:string;read_at:Date|null}>("select message_id,read_at from tutor_chat_read_obligations where tutor_id=$1 and message_id in ($2,$3)",[ids.tutor,first,later]);
    const timing = Object.fromEntries(rows.map(r=>[r.message_id,r.read_at]));
    expect(timing[first]).not.toBeNull();expect(timing[later]).toBeNull();
    await db.query("update tutor_chat_read_obligations set due_at=case when tutor_id=$1 then read_at + interval '1 second' else now() - interval '2 minutes' end, read_at=case when tutor_id=$1 then read_at-interval '4 minutes' else read_at end where message_id=$2",[ids.tutor,first]);
    await db.query("update tutor_chat_read_obligations set due_at=now()-interval '2 minutes' where message_id=$1",[first]);
    await settle();
    expect(await outcomes(first)).toEqual({[ids.tutor]:"read",[ids.co]:"half_strike"});
  });
  it("does not count withdrawn or blocked messages and disallows public settlement", async () => {
    const deleted = await send(ids.web,ids.student,88);
    await db.query("update course_chat_messages set deleted_at=now() where id=$1",[deleted]);
    const blocked = await send(ids.web,ids.student,88);
    await db.query("insert into chat_blocks values ($1,$2)",[ids.tutor,ids.student]);
    await settle();
    expect(await outcomes(deleted)).toEqual({[ids.tutor]:"waived",[ids.co]:"waived"});
    expect(await outcomes(blocked)).toEqual({[ids.tutor]:"waived",[ids.co]:"half_strike"});
    await db.exec("set role anon");
    try { await expect(settle()).rejects.toThrow(); } finally { await db.exec("reset role"); }
  });
});
it("requires an explicit valid activated UTC start",()=>{
  vi.stubEnv("YANLEARN_TUTOR_CHAT_POLICY_START","");
  try {
    expect(tutorChatPolicyStart()).toBeNull();
    vi.stubEnv("YANLEARN_TUTOR_CHAT_POLICY_START","2026-02-30T00:00:00Z");expect(tutorChatPolicyStart()).toBeNull();
    vi.stubEnv("YANLEARN_TUTOR_CHAT_POLICY_START","2026-12-06T00:00:00Z");
    expect(tutorChatPolicyStart(Date.parse("2026-12-05T00:00:00Z"))).toBeNull();
    expect(tutorChatPolicyStart(Date.parse("2026-12-07T00:00:00Z"))).toBe("2026-12-06T00:00:00Z");
  } finally { vi.unstubAllEnvs(); }
});
