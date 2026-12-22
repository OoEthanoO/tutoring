-- Let tutors change the time on the current question while students are working.
-- Same function as 20261220201800, plus the 'timer' action, under the same room lock.
create or replace function public.class_exercise_action(p_class_id uuid, p_actor uuid, p_action text, p_input jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  room public.class_exercise_rooms%rowtype;
  question public.class_exercise_questions%rowtype;
  submission public.class_exercise_submissions%rowtype;
  previous public.class_exercise_submissions%rowtype;
  stamp timestamptz;
  item_id uuid;
  seconds integer;
  next_number integer;
begin
  insert into public.class_exercise_rooms(class_id) values(p_class_id) on conflict do nothing;
  select * into room from public.class_exercise_rooms where class_id = p_class_id for update;
  stamp := clock_timestamp();

  if p_action = 'publish' then
    item_id := (p_input->>'id')::uuid;
    select * into question from public.class_exercise_questions where id = item_id;
    if found then
      if question.class_id <> p_class_id or question.created_by is distinct from p_actor then
        raise exception 'Question identifier is already in use.';
      end if;
      return to_jsonb(question); -- Retry must not restart the timer or advance again.
    end if;
    seconds := (p_input->>'durationSeconds')::integer;
    if seconds is null or seconds < 10 or seconds > 7200 then
      raise exception 'Choose a duration between 10 seconds and 120 minutes.';
    end if;
    update public.class_exercise_questions set stopped_at = stamp
      where id = room.current_question_id and stopped_at is null;
    select coalesce(max(number), 0) + 1 into next_number from public.class_exercise_questions where class_id = p_class_id;
    if next_number > 100 then raise exception 'This class has reached its limit of 100 questions.'; end if;
    insert into public.class_exercise_questions(id, class_id, number, prompt, opened_at, closes_at, created_by, language, starter_code, allow_errors)
      values(item_id, p_class_id, next_number, p_input->>'prompt', stamp, stamp + make_interval(secs => seconds), p_actor,
             coalesce(p_input->>'language', 'text'), coalesce(p_input->>'starterCode', ''), coalesce((p_input->>'allowErrors')::boolean, false))
      returning * into question;
    update public.class_exercise_rooms set current_question_id = question.id where class_id = p_class_id;
    return to_jsonb(question);

  elsif p_action = 'submit' then
    -- Defense in depth: only an enrolled student may submit, even through the RPC.
    if not exists (select 1 from public.course_enrollments e join public.course_classes c on c.course_id = e.course_id
      where c.id = p_class_id and e.student_id = p_actor) then
      raise exception 'Enroll in this course to submit an answer.';
    end if;
    item_id := (p_input->>'id')::uuid;
    select * into submission from public.class_exercise_submissions where id = item_id;
    if found then
      if submission.student_id <> p_actor or submission.question_id <> (p_input->>'questionId')::uuid
        or not exists (select 1 from public.class_exercise_questions where id = submission.question_id and class_id = p_class_id) then
        raise exception 'Submission identifier is already in use.';
      end if;
      return to_jsonb(submission);
    end if;
    select * into question from public.class_exercise_questions where id = room.current_question_id;
    if question.id is null or question.id <> (p_input->>'questionId')::uuid
      or question.stopped_at is not null or stamp >= question.closes_at then
      raise exception 'This question is closed. Your answer was not submitted.';
    end if;
    select * into previous from public.class_exercise_submissions
      where question_id = question.id and student_id = p_actor order by attempt desc limit 1;
    if previous.id is not null and previous.status <> 'incorrect' then
      raise exception 'Wait for feedback. Only an incorrect answer can be resubmitted.';
    end if;
    if question.language = 'python' and not question.allow_errors and p_input->'syntaxValid' is distinct from 'true'::jsonb then
      raise exception 'Fix Python syntax errors before submitting.';
    end if;
    insert into public.class_exercise_submissions(id, question_id, student_id, attempt, answer, submitted_at)
      values(item_id, question.id, p_actor, coalesce(previous.attempt, 0) + 1, p_input->>'answer', stamp)
      returning * into submission;
    return to_jsonb(submission);

  elsif p_action = 'error_policy' then
    select * into question from public.class_exercise_questions where id = (p_input->>'questionId')::uuid and class_id = p_class_id;
    if question.id is null or question.language <> 'python' or jsonb_typeof(p_input->'allowErrors') is distinct from 'boolean' then
      raise exception 'Choose a Python question and a submission setting.';
    end if;
    update public.class_exercise_questions set allow_errors = (p_input->>'allowErrors')::boolean
      where id = question.id returning * into question;
    return to_jsonb(question);

  elsif p_action = 'reopen' then
    if room.current_question_id is distinct from (p_input->>'questionId')::uuid then
      raise exception 'Only the current question can reopen.';
    end if;
    seconds := (p_input->>'durationSeconds')::integer;
    if seconds is null or seconds < 10 or seconds > 7200 then
      raise exception 'Choose a duration between 10 seconds and 120 minutes.';
    end if;
    update public.class_exercise_questions set stopped_at = null, closes_at = stamp + make_interval(secs => seconds)
      where id = room.current_question_id and (stopped_at is not null or closes_at <= stamp) returning * into question;
    if question.id is null then raise exception 'This exercise is already open.'; end if;
    return to_jsonb(question);

  elsif p_action = 'timer' then
    if room.current_question_id is null or room.current_question_id is distinct from (p_input->>'questionId')::uuid then
      raise exception 'The question has changed. Refresh before changing the timer.';
    end if;
    select * into question from public.class_exercise_questions where id = room.current_question_id;
    if p_input ? 'addSeconds' then
      if question.stopped_at is not null or question.closes_at <= stamp then
        raise exception 'This exercise is closed. Reopen it to add time.';
      end if;
      seconds := (p_input->>'addSeconds')::integer;
      if seconds is null or seconds = 0 or abs(seconds) > 7200 then
        raise exception 'Choose how much time to add or remove.';
      end if;
      update public.class_exercise_questions
        set closes_at = least(stamp + interval '2 hours', greatest(stamp + interval '10 seconds', closes_at + make_interval(secs => seconds)))
        where id = question.id returning * into question;
    else
      seconds := (p_input->>'durationSeconds')::integer;
      if seconds is null or seconds < 10 or seconds > 7200 then
        raise exception 'Choose a duration between 10 seconds and 120 minutes.';
      end if;
      update public.class_exercise_questions set stopped_at = null, closes_at = stamp + make_interval(secs => seconds)
        where id = question.id returning * into question;
    end if;
    return to_jsonb(question);

  elsif p_action = 'stop' then
    if room.current_question_id is distinct from (p_input->>'questionId')::uuid then
      raise exception 'The question has changed. Refresh before stopping it.';
    end if;
    update public.class_exercise_questions set stopped_at = coalesce(stopped_at, stamp)
      where id = room.current_question_id returning * into question;
    return to_jsonb(question);

  elsif p_action = 'grade' then
    select s.* into submission from public.class_exercise_submissions s
      join public.class_exercise_questions q on q.id = s.question_id
      where s.id = (p_input->>'submissionId')::uuid and q.class_id = p_class_id;
    if submission.id is null then raise exception 'Submission not found.'; end if;
    if exists (select 1 from public.class_exercise_submissions where question_id = submission.question_id
      and student_id = submission.student_id and attempt > submission.attempt) then
      raise exception 'This student has resubmitted. Mark their latest answer.';
    end if;
    if p_input->>'status' not in ('correct', 'incorrect') or p_input->>'status' is null then
      raise exception 'Choose correct or incorrect.';
    end if;
    update public.class_exercise_submissions set status = p_input->>'status', feedback = coalesce(p_input->>'feedback', ''),
      code_comments = coalesce(p_input->'comments', code_comments),
      graded_at = stamp, graded_by = p_actor where id = submission.id returning * into submission;
    return to_jsonb(submission);

  elsif p_action = 'claim_announcement' then
    if room.current_question_id is null or room.announced_at is not null or
      room.announcement_claimed_at > stamp - interval '2 minutes' then return 'false'::jsonb; end if;
    update public.class_exercise_rooms set announcement_claimed_at = stamp where class_id = p_class_id;
    return to_jsonb(stamp);
  elsif p_action = 'finish_announcement' then
    update public.class_exercise_rooms set
      announced_at = case when (p_input->>'sent')::boolean then stamp else announced_at end,
      announcement_claimed_at = null
      where class_id = p_class_id and announcement_claimed_at = (p_input->>'claim')::timestamptz;
    return 'true'::jsonb;
  end if;
  raise exception 'Unknown exercise action.';
end;
$$;
revoke all on function public.class_exercise_action(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.class_exercise_action(uuid, uuid, text, jsonb) to service_role;
