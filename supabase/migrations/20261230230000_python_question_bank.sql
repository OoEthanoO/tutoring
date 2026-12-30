-- The Python question bank (December 2026). See "Question bank" in CLASS_EXERCISES.md.
--
-- The questions are private to their owner (src/lib/questionBankAccess.ts) and
-- this repository is public, so they live only here: never put their text in a
-- migration, test or seed file. The rows come from scripts/question-bank-sql.mjs.
--
-- Safe to apply twice, and safe with the website version that still reads the
-- questions from its own code. To undo: drop table public.python_question_bank;

create table if not exists public.python_question_bank (
  position smallint primary key check (position > 0),
  title text not null unique check (title <> ''),
  prompt text not null check (prompt <> ''),
  -- Null when students start from an empty editor.
  starter text check (starter <> '')
);

alter table public.python_question_bank enable row level security;
drop policy if exists "Deny all access" on public.python_question_bank;
create policy "Deny all access" on public.python_question_bank for all using (false);
revoke all on table public.python_question_bank from public, anon, authenticated;

comment on table public.python_question_bank is
  'Python exercises offered to the bank''s owner only. Service role only; see CLASS_EXERCISES.md.';
