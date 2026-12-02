-- Late notices (December 2026): a tutor who tells management about a cancelled
-- class less than 24 hours before it starts gets a late notice, recorded by
-- management in Manage accounts. The fifth becomes a strike and the count starts
-- again; the count also returns to 0 after 3 months without a new one.
-- Rules: src/lib/lateNotices.ts.
alter table public.app_users
add column late_notice_count integer not null default 0 check (late_notice_count >= 0),
add column last_late_notice_at timestamptz;
