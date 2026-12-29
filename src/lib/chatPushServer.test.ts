import { beforeEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const sendApns = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<unknown[]>>(async () => []));
vi.mock("@/lib/apns", () => ({ isApnsConfigured: () => true, sendApns }));

import { notifyChatMessage } from "./chatPushServer";

const tables: Record<string, Record<string, unknown>[]> = {
  courses: [{ id: "c", title: "Python", created_by: "tutor", co_tutor_id: "cotutor", deleted_at: null, unlisted: false }],
  course_enrollments: ["sam", "cleo"].map((student_id) => ({ course_id: "c", student_id })),
  chat_blocks: [],
  app_users: [{ id: "sam", full_name: "Sam" }, { id: "tutor", full_name: "Tara" }],
  push_devices: ["tutor", "cotutor", "sam", "cleo"].map((id) => ({ user_id: id, token: `phone-${id}`, environment: "production" })),
};
const db = {
  from: (table: string) => {
    let rows = tables[table];
    const builder = {
      select: () => builder,
      eq: (column: string, value: unknown) => ((rows = rows.filter((row) => row[column] === value)), builder),
      in: (column: string, values: unknown[]) => ((rows = rows.filter((row) => values.includes(row[column]))), builder),
      maybeSingle: async () => ({ data: rows[0] ?? null }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows }).then(resolve),
    };
    return builder;
  },
} as unknown as SupabaseClient;

const notified = () => sendApns.mock.calls.flatMap((call) => call[1] as string[]).sort();

beforeEach(() => sendApns.mockClear());

it("notifies the class of an ordinary message", async () => {
  await notifyChatMessage(db, { courseId: "c", messageId: "m", authorId: "sam", body: "hi" });
  expect(notified()).toEqual(["phone-cleo", "phone-cotutor", "phone-tutor"]);
});

it("notifies only the tutors of a private message, and says it is private", async () => {
  await notifyChatMessage(db, { courseId: "c", messageId: "m", authorId: "sam", body: "hi", privateWith: "sam" });
  expect(notified()).toEqual(["phone-cotutor", "phone-tutor"]);
  expect(JSON.stringify(sendApns.mock.calls[0][2])).toContain("Sam (private): hi");
});

it("notifies the student, and no classmate, of the tutor's private answer", async () => {
  await notifyChatMessage(db, { courseId: "c", messageId: "m", authorId: "tutor", body: "yes", privateWith: "sam" });
  expect(notified()).toEqual(["phone-cotutor", "phone-sam"]);
});
