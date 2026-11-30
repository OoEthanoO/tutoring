import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** push_devices and chat_blocks (src/lib/chatPush.ts). */

const db = new PGlite();
const a = randomUUID(), b = randomUUID();
const migration = readFileSync("supabase/migrations/20261201130000_push_notifications.sql", "utf8");

beforeAll(async () => {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create table app_users(id uuid primary key);`);
  await db.exec(migration);
  await db.exec(migration);
  await db.query("insert into app_users values ($1), ($2)", [a, b]);
}, 30000);
afterAll(async () => { await db.close(); });

describe("push_devices", () => {
  it("takes hex tokens only, one row per token", async () => {
    await db.query("insert into push_devices(token, user_id) values ($1, $2)", ["ab".repeat(32), a]);
    await expect(db.query("insert into push_devices(token, user_id) values ($1, $2)", ["ab".repeat(32), b])).rejects.toThrow();
    await expect(db.query("insert into push_devices(token, user_id) values ('not hex', $1)", [a])).rejects.toThrow();
    await expect(
      db.query("insert into push_devices(token, user_id, environment) values ($1, $2, 'test')", ["cd".repeat(32), a])
    ).rejects.toThrow();
  });
});

describe("chat_blocks", () => {
  it("refuses blocking yourself and twice the same person", async () => {
    await db.query("insert into chat_blocks(blocker_id, blocked_id) values ($1, $2)", [a, b]);
    await expect(db.query("insert into chat_blocks(blocker_id, blocked_id) values ($1, $2)", [a, b])).rejects.toThrow();
    await expect(db.query("insert into chat_blocks(blocker_id, blocked_id) values ($1, $1)", [a])).rejects.toThrow();
  });
  it("goes away with either account, as do the devices", async () => {
    await db.query("delete from app_users where id = $1", [a]);
    expect((await db.query("select count(*)::int as n from chat_blocks")).rows).toEqual([{ n: 0 }]);
    expect((await db.query("select count(*)::int as n from push_devices")).rows).toEqual([{ n: 0 }]);
  });
});
