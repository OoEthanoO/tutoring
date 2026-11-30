-- Reported course chat messages (December 2026). See src/lib/chatReports.ts.
--
-- Anyone in a course's chat can report a message someone else wrote, from the
-- website or the YanLearn app (the App Store requires a way to report content
-- in apps where people message each other). Management is told at once in
-- #management and by email; they remove the message from the chat itself
-- (tutors and management can already delete any message there).
--
-- The message's text is copied into the report, so what was reported stays
-- readable after the author edits or deletes it. One report per person and
-- message: reporting again updates the reason.

create table if not exists public.course_chat_reports (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  message_id uuid not null references public.course_chat_messages(id) on delete cascade,
  reporter_id uuid references public.app_users(id) on delete set null,
  author_id uuid references public.app_users(id) on delete set null,
  reason text not null check (char_length(reason) between 1 and 500),
  message_body text not null check (char_length(message_body) <= 2000),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references public.app_users(id) on delete set null,
  unique (message_id, reporter_id)
);

create index if not exists course_chat_reports_open_idx
  on public.course_chat_reports (created_at desc) where resolved_at is null;

alter table public.course_chat_reports enable row level security;
drop policy if exists "Deny all access" on public.course_chat_reports;
create policy "Deny all access" on public.course_chat_reports for all using (false);

comment on table public.course_chat_reports is
  'Reported course chat messages, one per reporter and message. Service role only; see src/lib/chatReports.ts.';
