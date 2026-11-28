-- Course chat and class meetings on the website (November 2026).
--
-- Until now every course had a Discord text channel and its classes ran in
-- Discord voice channels. From this change a course says where its classes
-- meet: 'discord' (the legacy method) or 'web' (the site's own class room).
-- Every course that exists when this runs stays on Discord; the website sets
-- 'web' on the courses it creates once the media server is configured (see
-- src/lib/meetingMethod.ts), and the trio can move a running course over in
-- Manage courses.
--
-- All tables here are reached only through the service role.

alter table public.courses
  add column if not exists meeting_method text not null default 'discord'
  check (meeting_method in ('discord', 'web'));

-- Set once, the first time no upcoming class uses Discord any more.
alter table public.site_settings
  add column if not exists discord_retired_at timestamptz;

-- Course chat: one channel per course. author_id null is YanBot.
create table if not exists public.course_chat_messages (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  author_id uuid references public.app_users(id) on delete set null,
  -- message | system
  kind text not null default 'message',
  body text not null,
  reply_to_id uuid references public.course_chat_messages(id) on delete set null,
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz,
  deleted_by uuid references public.app_users(id) on delete set null
);
create index if not exists course_chat_messages_course_created_idx
  on public.course_chat_messages (course_id, created_at desc);
alter table public.course_chat_messages enable row level security;
create policy "Deny all access" on public.course_chat_messages for all using (false);

create table if not exists public.course_chat_reads (
  course_id uuid not null references public.courses(id) on delete cascade,
  user_id uuid not null references public.app_users(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (course_id, user_id)
);
alter table public.course_chat_reads enable row level security;
create policy "Deny all access" on public.course_chat_reads for all using (false);

-- One row per class that met on the website.
create table if not exists public.meeting_sessions (
  class_id uuid primary key references public.course_classes(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  -- The media server's recording job for the main room, while one runs.
  egress_id text,
  egress_started_at timestamptz,
  recording_id uuid references public.class_recordings(id) on delete set null,
  -- Bumped on every change clients must pick up (rooms, assignments).
  revision bigint not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.meeting_sessions enable row level security;
create policy "Deny all access" on public.meeting_sessions for all using (false);

create table if not exists public.meeting_breakout_rooms (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.course_classes(id) on delete cascade,
  number integer not null,
  created_at timestamptz not null default now(),
  closed_at timestamptz
);
create unique index if not exists meeting_breakout_rooms_open_number_idx
  on public.meeting_breakout_rooms (class_id, number) where closed_at is null;
alter table public.meeting_breakout_rooms enable row level security;
create policy "Deny all access" on public.meeting_breakout_rooms for all using (false);

-- Which open room a student belongs in. No row means the main room.
create table if not exists public.meeting_breakout_assignments (
  class_id uuid not null references public.course_classes(id) on delete cascade,
  user_id uuid not null references public.app_users(id) on delete cascade,
  room_id uuid not null references public.meeting_breakout_rooms(id) on delete cascade,
  primary key (class_id, user_id)
);
alter table public.meeting_breakout_assignments enable row level security;
create policy "Deny all access" on public.meeting_breakout_assignments for all using (false);

-- The whiteboard is a log of operations, replayed for anyone who joins late
-- and for the recording. room_key is 'main' or 'b<number>'.
create table if not exists public.meeting_whiteboard_ops (
  id bigint generated always as identity primary key,
  class_id uuid not null references public.course_classes(id) on delete cascade,
  room_key text not null default 'main',
  page integer not null default 0,
  -- stroke | erase | clear
  kind text not null,
  stroke_id text,
  data jsonb,
  author_id uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists meeting_whiteboard_ops_class_idx
  on public.meeting_whiteboard_ops (class_id, room_key, id);
alter table public.meeting_whiteboard_ops enable row level security;
create policy "Deny all access" on public.meeting_whiteboard_ops for all using (false);

create table if not exists public.meeting_whiteboard_state (
  class_id uuid not null references public.course_classes(id) on delete cascade,
  room_key text not null default 'main',
  is_open boolean not null default false,
  page integer not null default 0,
  page_count integer not null default 1,
  updated_at timestamptz not null default now(),
  primary key (class_id, room_key)
);
alter table public.meeting_whiteboard_state enable row level security;
create policy "Deny all access" on public.meeting_whiteboard_state for all using (false);

-- Attendance taken on the website has no Discord account behind it.
alter table public.class_attendance alter column discord_user_id drop not null;
alter table public.class_attendance
  add column if not exists source text not null default 'discord';

-- Recordings made by the media server, not by YanLearn Recorder.
alter table public.class_recordings
  add column if not exists source text not null default 'recorder';
alter table public.class_recordings add column if not exists egress_id text;

notify pgrst, 'reload schema';
