import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const sent: string[] = [];
vi.mock("@/lib/notificationsServer", () => ({
  sendDiscordCourseRoleMessage: async (courseId: string, content: (roleId: string) => string) => {
    sent.push(content("role1"));
    return true;
  },
}));

const { announceReadyRecording } = await import("./recordingAnnouncements");

type Row = { id: string; class_id: string; discord_announced_at: string | null };

/** Just enough of the database client for announceReadyRecording. */
const fakeDb = (rows: Row[]) => {
  const query = (table: string) => {
    const filters: ((row: Row) => boolean)[] = [];
    let update: Partial<Row> | null = null;
    const builder = {
      select: () => builder,
      update: (values: Partial<Row>) => {
        update = values;
        return builder;
      },
      eq: (column: keyof Row, value: unknown) => (filters.push((row) => row[column] === value), builder),
      neq: (column: keyof Row, value: unknown) => (filters.push((row) => row[column] !== value), builder),
      is: (column: keyof Row, value: unknown) => (filters.push((row) => row[column] === value), builder),
      not: (column: keyof Row, _op: string, value: unknown) => (filters.push((row) => row[column] !== value), builder),
      limit: () => builder,
      maybeSingle: async () => ({ data: table === "course_classes" ? { title: "Class 2" } : null, error: null }),
      then: (resolve: (value: { data: Row[] | null; error: null }) => void) => {
        const matched = table === "class_recordings" ? rows.filter((row) => filters.every((keep) => keep(row))) : [];
        if (update) for (const row of matched) Object.assign(row, update);
        resolve({ data: matched, error: null });
      },
    };
    return builder;
  };
  return { from: query } as unknown as SupabaseClient;
};

describe("announceReadyRecording", () => {
  beforeEach(() => {
    sent.length = 0;
  });

  it("announces a class's first recording once and marks the later parts without a message", async () => {
    const rows: Row[] = [
      { id: "r1", class_id: "c1", discord_announced_at: null },
      { id: "r2", class_id: "c1", discord_announced_at: null },
      { id: "r3", class_id: "c1", discord_announced_at: null },
    ];
    const db = fakeDb(rows);
    for (const row of [...rows]) {
      expect(await announceReadyRecording(db, { id: row.id, course_id: "k1", class_id: "c1" })).toBe(true);
    }
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("**Class 2** is fully uploaded");
    expect(rows.every((row) => row.discord_announced_at)).toBe(true);
  });

  it("still announces another class", async () => {
    const rows: Row[] = [
      { id: "r1", class_id: "c1", discord_announced_at: "2026-11-29T20:42:00Z" },
      { id: "r2", class_id: "c2", discord_announced_at: null },
    ];
    expect(await announceReadyRecording(fakeDb(rows), { id: "r2", course_id: "k1", class_id: "c2" })).toBe(true);
    expect(sent).toHaveLength(1);
  });
});
