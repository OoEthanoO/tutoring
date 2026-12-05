import type { SupabaseClient } from "@supabase/supabase-js";

/** Explicit UTC start. Unset keeps accrual and settlement disabled. */
function configuredTutorChatPolicyStart(): string | null {
  const raw = process.env.YANLEARN_TUTOR_CHAT_POLICY_START ?? "";
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(raw)) return null;
  const at = Date.parse(raw);
  return Number.isFinite(at) && new Date(at).toISOString() === raw.replace("Z", ".000Z") ? raw : null;
}

export function tutorChatPolicyStart(now = Date.now()): string | null {
  const start = configuredTutorChatPolicyStart();
  return start && Date.parse(start) <= now ? start : null;
}

export async function settleTutorChatStrikes(db: SupabaseClient): Promise<number> {
  const start = tutorChatPolicyStart();
  if (!start) return 0;
  const { data, error } = await db.rpc("settle_tutor_chat_reads", { p_policy_start: start });
  if (error) throw error;
  return Number(data) || 0;
}

export async function tutorChatStrikeCounts(db: SupabaseClient, ids: string[]): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  for (let offset = 0; offset < ids.length; offset += 100) {
    const { data, error } = await db.rpc("tutor_chat_strike_counts", { p_tutor_ids: ids.slice(offset, offset + 100) });
    if (error) throw error;
    for (const row of (data ?? []) as { tutor_id: string; strikes: number }[]) result.set(row.tutor_id, Number(row.strikes));
  }
  return result;
}

export async function websiteTutorPolicyNotice(db: SupabaseClient, tutorId: string) {
  const policyActive = Boolean(tutorChatPolicyStart());
  const [device, counts] = await Promise.all([
    db.from("push_devices").select("user_id").eq("user_id", tutorId).eq("environment", "production").limit(1),
    policyActive ? tutorChatStrikeCounts(db, [tutorId]).catch(() => null) : null,
  ]);
  return {
    showInstall: !device.error && (device.data?.length ?? 0) === 0,
    policyActive,
    startsAt: configuredTutorChatPolicyStart(),
    chatStrikes: counts ? (counts.get(tutorId) ?? 0) : null,
  };
}