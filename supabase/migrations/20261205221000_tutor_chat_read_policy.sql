-- No retrospective penalties. The website opts new student messages in only
-- after the explicitly configured policy start. Never store message text here.
alter table public.course_chat_messages add column if not exists tutor_read_policy boolean not null default false;

create table if not exists public.tutor_chat_read_obligations (
  message_id uuid not null references public.course_chat_messages(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  tutor_id uuid not null references public.app_users(id) on delete cascade,
  sent_at timestamptz not null,
  due_at timestamptz not null,
  read_at timestamptz,
  settled_at timestamptz,
  outcome text check (outcome in ('read', 'waived', 'half_strike')),
  primary key (message_id, tutor_id)
);
create index if not exists tutor_chat_policy_due_idx on public.tutor_chat_read_obligations(due_at,message_id,tutor_id) where settled_at is null;
create index if not exists tutor_chat_policy_tutor_idx on public.tutor_chat_read_obligations(tutor_id,course_id,sent_at);
alter table public.tutor_chat_read_obligations enable row level security;
revoke all on public.tutor_chat_read_obligations from public, anon, authenticated;

create or replace function public.enqueue_tutor_chat_read()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.tutor_read_policy and new.kind = 'message' and new.author_id is not null then
    insert into public.tutor_chat_read_obligations(message_id,course_id,tutor_id,sent_at,due_at)
    select distinct new.id,c.id,t.id,new.created_at,new.created_at + interval '72 hours'
    from public.courses c
    cross join lateral (values (c.created_by),(c.co_tutor_id)) t(id)
    where c.id=new.course_id and c.meeting_method='web' and c.deleted_at is null and not coalesce(c.unlisted,false)
      and t.id is not null and new.author_id<>t.id
      and new.author_id is distinct from c.created_by and new.author_id is distinct from c.co_tutor_id
      and exists (select 1 from public.course_enrollments e where e.course_id=c.id and e.student_id=new.author_id)
      and not exists (select 1 from public.chat_blocks b where b.blocker_id=t.id and b.blocked_id=new.author_id)
    on conflict do nothing;
  end if;
  return new;
end;
$$;
revoke all on function public.enqueue_tutor_chat_read() from public, anon, authenticated;
drop trigger if exists enqueue_tutor_chat_read on public.course_chat_messages;
create trigger enqueue_tutor_chat_read after insert on public.course_chat_messages for each row execute function public.enqueue_tutor_chat_read();

-- Called only after course membership is checked. Older app builds can mark a
-- channel read without an ID. Web sends its last loaded message as a cutoff.
-- Use a single transaction for the badge and durable on-time read evidence.
create or replace function public.record_tutor_chat_read(p_course_id uuid,p_user_id uuid,p_through_message_id uuid default null)
returns timestamptz language plpgsql security definer set search_path = public, pg_temp as $$
declare
  observed timestamptz := statement_timestamp();
  through_at timestamptz := observed;
begin
  if p_through_message_id is not null then
    select m.created_at into through_at from public.course_chat_messages m where m.course_id=p_course_id and m.id=p_through_message_id;
    if through_at is null then raise exception 'Read cutoff must belong to this chat'; end if;
  end if;
  insert into public.course_chat_reads(course_id,user_id,last_read_at)
  values (p_course_id,p_user_id,through_at)
  on conflict (course_id,user_id) do update set last_read_at=greatest(public.course_chat_reads.last_read_at,excluded.last_read_at);

  update public.tutor_chat_read_obligations o set read_at=least(coalesce(o.read_at,observed),observed)
  where o.course_id=p_course_id and o.tutor_id=p_user_id and o.sent_at<=through_at and o.settled_at is null and o.read_at is null;
  return through_at;
end;
$$;
revoke all on function public.record_tutor_chat_read(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.record_tutor_chat_read(uuid,uuid,uuid) to service_role;

-- One durable half strike per (message,tutor). Lock due rows so overlapping
-- cron ticks cannot count twice. Wait briefly behind an in-flight read by
-- retrying locked rows on the next tick. Late reads cannot erase an overdue one.
create or replace function public.settle_tutor_chat_reads(p_policy_start timestamptz)
returns integer language sql security definer set search_path = public, pg_temp as $$
  with due as (
    select o.message_id,o.tutor_id
    from public.tutor_chat_read_obligations o
    where o.settled_at is null and o.due_at <= statement_timestamp() - interval '1 minute'
      and o.sent_at>=p_policy_start
    order by o.due_at,o.message_id,o.tutor_id
    limit 500 for update skip locked
  ), settled as (
    update public.tutor_chat_read_obligations o
    set settled_at=statement_timestamp(),
        outcome=case
          when o.read_at<=o.due_at then 'read'
          when m.deleted_at is not null or m.author_id is null or c.deleted_at is not null or c.meeting_method<>'web'
             or coalesce(c.unlisted,false) or (o.tutor_id is distinct from c.created_by and o.tutor_id is distinct from c.co_tutor_id)
             or exists (select 1 from public.chat_blocks b where b.blocker_id=o.tutor_id and b.blocked_id=m.author_id)
            then 'waived'
          else 'half_strike' end
    from due d,public.course_chat_messages m,public.courses c
    where o.message_id=d.message_id and o.tutor_id=d.tutor_id and m.id=o.message_id and c.id=o.course_id
    returning o.outcome
  ) select count(*)::integer from settled where outcome='half_strike';
$$;
revoke all on function public.settle_tutor_chat_reads(timestamptz) from public, anon, authenticated;
grant execute on function public.settle_tutor_chat_reads(timestamptz) to service_role;

create or replace function public.tutor_chat_strike_counts(p_tutor_ids uuid[])
returns table(tutor_id uuid,strikes numeric) language sql security definer set search_path=public,pg_temp as $$
  select o.tutor_id,count(*)::numeric / 2
  from public.tutor_chat_read_obligations o
  where o.tutor_id=any(p_tutor_ids) and o.outcome='half_strike'
  group by o.tutor_id;
$$;
revoke all on function public.tutor_chat_strike_counts(uuid[]) from public, anon, authenticated;
grant execute on function public.tutor_chat_strike_counts(uuid[]) to service_role;

notify pgrst, 'reload schema';
