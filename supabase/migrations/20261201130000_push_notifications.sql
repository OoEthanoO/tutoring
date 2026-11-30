-- Push notifications for course chat messages in the YanLearn app, and chat
-- blocks kept on the server (December 2026). See src/lib/chatPush.ts.
--
-- push_devices: one row per app install that allowed notifications. The
-- token is Apple's address for that install; a token moves to whoever signs
-- in on the device last, and is dropped when Apple says it is no longer valid
-- or the person signs out.
--
-- chat_blocks: who someone has blocked in course chats. The app hides their
-- messages, and the server sends no notification for them.

create table if not exists public.push_devices (
  token text primary key check (token ~ '^[0-9a-f]{32,200}$'),
  user_id uuid not null references public.app_users(id) on delete cascade,
  -- Apple's two push services: builds from Xcode use the sandbox one.
  environment text not null default 'production' check (environment in ('sandbox', 'production')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists push_devices_user_idx on public.push_devices(user_id);

alter table public.push_devices enable row level security;
drop policy if exists "Deny all access" on public.push_devices;
create policy "Deny all access" on public.push_devices for all using (false);

create table if not exists public.chat_blocks (
  blocker_id uuid not null references public.app_users(id) on delete cascade,
  blocked_id uuid not null references public.app_users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

create index if not exists chat_blocks_blocked_idx on public.chat_blocks(blocked_id);

alter table public.chat_blocks enable row level security;
drop policy if exists "Deny all access" on public.chat_blocks;
create policy "Deny all access" on public.chat_blocks for all using (false);

comment on table public.push_devices is 'App installs that receive chat push notifications. Service role only; see src/lib/chatPush.ts.';
comment on table public.chat_blocks is 'Course chat blocks, applied to notifications and the app. Service role only.';
