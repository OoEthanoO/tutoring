import type { getAdminClient } from "@/lib/authServer";

export type BankQuestion = { title: string; prompt: string; starter?: string };

/**
 * Every question in order. The bank is optional: without it the tutor types or
 * pastes a question, so a missing table or failed read is an empty bank.
 */
export async function readQuestionBank(db: ReturnType<typeof getAdminClient>): Promise<BankQuestion[]> {
  const { data, error } = await db.from("python_question_bank").select("title, prompt, starter").order("position");
  if (error) {
    console.error("The Python question bank could not be read:", error.message);
    return [];
  }
  return (data ?? []).map(({ title, prompt, starter }) => ({ title, prompt, ...(starter ? { starter } : {}) }));
}
