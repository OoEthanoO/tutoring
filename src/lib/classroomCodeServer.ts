import type { SupabaseClient } from "@supabase/supabase-js";

const table = "course_classroom_codes";

/** Throws when the code can't be read. */
export const loadClassroomCode = async (db: SupabaseClient, courseId: string): Promise<string | null> => {
  const { data, error } = await db.from(table).select("code").eq("course_id", courseId).maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.code as string | undefined) ?? null;
};

/**
 * For the class room: a code that can't be read must never keep anyone out of
 * class, including while the site runs ahead of its migration.
 */
export const classroomCodeForMeeting = (db: SupabaseClient, courseId: string): Promise<string | null> =>
  loadClassroomCode(db, courseId).catch(() => null);

export const saveClassroomCode = async (db: SupabaseClient, courseId: string, code: string | null): Promise<void> => {
  const { error } = code
    ? await db.from(table).upsert({ course_id: courseId, code, updated_at: new Date().toISOString() })
    : await db.from(table).delete().eq("course_id", courseId);
  if (error) throw new Error(error.message);
};
