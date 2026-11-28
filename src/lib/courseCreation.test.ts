import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { insertCourseWithClasses, type NewCourseRow } from "@/lib/courseCreation";

const course: NewCourseRow = {
  title: "Algebra",
  description: null,
  max_students: null,
  donation_fee: null,
  is_paid: false,
  paid_fee: null,
  grade_level: null,
  created_by: "tutor-1",
  created_by_name: "Tutor One",
  created_by_email: null,
  is_co_taught: false,
  co_tutor_id: null,
  co_tutor_name: null,
  co_tutor_email: null,
  recordings_enabled: true,
};

/** Captures what is inserted into `courses`. */
const fakeDb = () => {
  const inserted: Record<string, unknown>[] = [];
  const db = {
    from: () => ({
      insert: (row: Record<string, unknown>) => {
        inserted.push(row);
        return { select: () => ({ single: async () => ({ data: { id: "course-1" }, error: null }) }) };
      },
    }),
  };
  return { db: db as unknown as SupabaseClient, inserted };
};

describe("insertCourseWithClasses", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("creates the course on the website once the media server is configured", async () => {
    vi.stubEnv("LIVEKIT_URL", "wss://media.example.test");
    vi.stubEnv("LIVEKIT_API_KEY", "key");
    vi.stubEnv("LIVEKIT_API_SECRET", "secret");
    const { db, inserted } = fakeDb();
    expect(await insertCourseWithClasses(db, course, [])).toEqual({ ok: true, courseId: "course-1", classesAdded: true });
    expect(inserted[0]).toMatchObject({ title: "Algebra", is_completed: false, meeting_method: "web" });
  });

  it("keeps a new course on Discord until then", async () => {
    vi.stubEnv("LIVEKIT_URL", "");
    vi.stubEnv("LIVEKIT_API_KEY", "");
    vi.stubEnv("LIVEKIT_API_SECRET", "");
    const { db, inserted } = fakeDb();
    await insertCourseWithClasses(db, course, []);
    expect(inserted[0]).toMatchObject({ meeting_method: "discord" });
  });
});
