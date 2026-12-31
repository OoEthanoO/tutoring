import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bankSql } from "../../scripts/question-bank-sql.mjs";

// Made-up questions only: the real ones are private and this repository is public.
const questions = [
  { title: "1.1: Quotes", prompt: "Print \"it's\" & \\n, for $5: é 🌟.\n\nThen stop." },
  { title: "1.2: Starter", prompt: "Finish it.", starter: "items = [\n\t'a',\n    \"b\\n\",\n]\n\n# %% file: notes.txt\nhello\r\n\n" },
];
const db = new PGlite();
const apply = (sql: string) => db.exec(`begin; ${sql} commit;`).catch(async error => { await db.exec("rollback"); throw error; });
const stored = async () => (await db.query<{ title: string; prompt: string; starter: string | null }>(
  "select title, prompt, starter from public.python_question_bank order by position")).rows
  .map(({ starter, ...rest }) => ({ ...rest, ...(starter ? { starter } : {}) }));

beforeAll(async () => {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;`);
  const migration = readFileSync("supabase/migrations/20261230230000_python_question_bank.sql", "utf8");
  await db.exec(migration); await db.exec(migration);
}, 30000);
afterAll(async () => { await db.close(); });

describe("the question bank's table and rows", () => {
  it("stores every character of every question, in order", async () => {
    await apply(bankSql(questions));
    expect(await stored()).toEqual(questions);
  });
  it("replaces the whole bank", async () => {
    await apply(bankSql([...questions].reverse())); expect(await stored()).toEqual([...questions].reverse());
    await apply(bankSql(questions)); expect(await stored()).toEqual(questions);
  });
  it("keeps the old bank when the stored rows would differ from the file", async () => {
    const damaged = bankSql([{ title: "1.1: New", prompt: "Print 1." }]).replace("Print 1.", "Print 2.");
    await expect(apply(damaged)).rejects.toThrow("differs from its file");
    expect(await stored()).toEqual(questions);
  });
  it("lets only the server read it", async () => {
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`set role ${role}`);
      await expect(db.query("select * from public.python_question_bank")).rejects.toThrow("permission denied");
      await db.exec("reset role");
    }
    await db.exec("set role service_role"); expect(await stored()).toHaveLength(2); await db.exec("reset role");
  });
  it("refuses a file that is empty, incomplete or repeats a title", () => {
    for (const bad of [[], [{ title: "", prompt: "x" }], [{ title: "x", prompt: "" }], [{ title: "x", prompt: "x", starter: "" }],
      [{ title: "x", prompt: "x", answer: "y" }], [{ title: "x", prompt: "x" }, { title: "x", prompt: "y" }]]) {
      expect(() => bankSql(bad)).toThrow();
    }
  });
});
