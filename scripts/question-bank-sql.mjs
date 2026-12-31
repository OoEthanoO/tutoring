/**
 * Turns a private JSON file of questions into SQL that replaces the whole
 * Python question bank. The file and its SQL hold the questions, so keep both
 * outside this repository. See "Question bank" in CLASS_EXERCISES.md.
 *
 *   node scripts/question-bank-sql.mjs <questions.json> > <new name>.sql
 *
 * The JSON is an array of { title, prompt, starter? } in the order shown.
 */
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

const field = 31, row = 30, none = 29; // Control characters no question contains.

export function bankHash(questions) {
  const text = questions
    .map(({ title, prompt, starter }, index) => [index + 1, title, prompt, starter ?? String.fromCharCode(none)].join(String.fromCharCode(field)))
    .join(String.fromCharCode(row));
  return createHash("md5").update(text, "utf8").digest("hex");
}

/** The same hash, computed by PostgreSQL from the stored rows. */
export const bankHashSql = `md5(string_agg(concat_ws(chr(${field}), position::text, title, prompt, coalesce(starter, chr(${none}))), chr(${row}) order by position))`;

function check(questions) {
  if (!Array.isArray(questions) || !questions.length) throw new Error("The file must hold at least one question.");
  const titles = new Set();
  questions.forEach((question, index) => {
    const where = `Question ${index + 1}`;
    const { title, prompt, starter, ...rest } = question ?? {};
    if (typeof title !== "string" || !title.trim()) throw new Error(`${where} has no title.`);
    if (typeof prompt !== "string" || !prompt.trim()) throw new Error(`${where} has no prompt.`);
    if (starter !== undefined && (typeof starter !== "string" || !starter)) throw new Error(`${where} has an empty starter; leave it out instead.`);
    if (Object.keys(rest).length) throw new Error(`${where} has unknown fields: ${Object.keys(rest).join(", ")}.`);
    if (/[\u0000\u001d-\u001f]/.test(title + prompt + (starter ?? ""))) throw new Error(`${where} has a control character.`);
    if (titles.has(title)) throw new Error(`${where} repeats the title "${title}".`);
    titles.add(title);
  });
}

/** One transaction (apply-migration.ps1 adds it): any difference from the file undoes the whole replacement. */
export function bankSql(questions) {
  check(questions);
  // ASCII JSON on one line, so no encoding or line-ending step can change it.
  const json = JSON.stringify(questions).replace(/[^\x20-\x7e]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
  if (json.includes("$bank$")) throw new Error("A question contains $bank$.");
  return `-- Replaces every row of the Python question bank. Private: keep out of the repository.
delete from public.python_question_bank;
insert into public.python_question_bank (position, title, prompt, starter)
select n, item->>'title', item->>'prompt', item->>'starter'
from jsonb_array_elements($bank$${json}$bank$::jsonb) with ordinality as source(item, n);
do $check$ begin
  if (select count(*) from public.python_question_bank) <> ${questions.length}
    or (select ${bankHashSql} from public.python_question_bank) is distinct from '${bankHash(questions)}' then
    raise exception 'The stored question bank differs from its file.';
  end if;
end $check$;
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  if (!process.argv[2]) throw new Error("Pass the questions' JSON file.");
  process.stdout.write(bankSql(JSON.parse(readFileSync(process.argv[2], "utf8"))));
}
