"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import ExerciseTimer from "@/components/ExerciseTimer";
import { codeFont } from "@/lib/codeFont";
import PythonWorkbench from "@/components/PythonWorkbench";
import ClassExerciseStudent from "@/components/ClassExerciseStudent";
import { ExerciseCommentEditor, ExerciseCodeReview } from "@/components/ExerciseCodeReview";
import { exerciseOpen, exerciseSecondsLeft, exerciseUnusedSeconds, isCodingCourse, isProse, withPendingComment, type ExerciseCodeComment, type ExerciseQuestion, type ExerciseState, type ExerciseSubmission } from "@/lib/classExercises";

const small = "rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-sm font-medium disabled:opacity-50";
const action = `${small} bg-emerald-600 text-white hover:bg-emerald-500`;
const input = "block w-full min-w-0 rounded-lg border border-[var(--border)] bg-[var(--background)] p-2 text-sm";
const box = "min-w-0 space-y-2 rounded-lg border border-[var(--border)] p-2.5";
type Draft = { feedback: string; comments: ExerciseCodeComment[]; pending: ExerciseCodeComment | null };
const statusText = { pending: "Needs review", correct: "Perfect", incorrect: "Returned" };
const statusDot = { pending: "bg-amber-500", correct: "bg-emerald-500", incorrect: "bg-sky-500" };
const connectionLost = "Connection lost. Reconnecting…";

export default function MeetingExercises({ classId, staff }: { classId:string; staff:boolean }) {
  return staff ? <TutorExercises key={classId} classId={classId}/> : <ClassExerciseStudent key={classId} classId={classId} embedded/>;
}
function TutorExercises({ classId }: {classId:string}) {
  const [data, setData] = useState<ExerciseState|null>(null);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [review,setReview] = useState("");
  const [selected,setSelected] = useState("");
  const [drafts,setDrafts] = useState<Record<string,Draft>>({});
  const [notice,setNotice] = useState("");
  const [received,setReceived] = useState(0);
  const accept = useCallback((value:ExerciseState) => { setReceived(performance.now()); setData(value); },[]);
  const [composer,setComposer] = useState(false);
  const [picked,setPicked] = useState<"text"|"python"|null>(null);
  // Follow the last exercise in this class, otherwise the course's subject.
  const kind = picked ?? data?.questions[0]?.language ?? (isCodingCourse(data?.courseTitle) ? "python" : "text");
  const isPython = kind==="python";
  const [prompt,setPrompt] = useState("");
  const [catalog,setCatalog] = useState<{title:string;prompt:string;starter?:string}[]>([]);
  useEffect(() => {
    if (!composer || !isPython) return;
    const controller = new AbortController();
    fetch("/api/class-exercises/"+classId+"?view=tutor&outline=1",{signal:controller.signal,cache:"no-store"})
      .then(r=>r.ok?r.json():null).then(items=>{ if(Array.isArray(items)) setCatalog(items); })
      .catch(()=>{if(!controller.signal.aborted) setError("Could not load the outline. You can still paste a question.");});
    return ()=>controller.abort();
  },[composer,isPython,classId]);
  const [starter,setStarter] = useState("");
  const [minutes,setMinutes] = useState("15");
  const [allowErrors,setAllowErrors] = useState(false);
  const inFlight=useRef(false);
  const generation=useRef(0);
  const pendingQuestion = useRef<{body:string; id:string}|null>(null);
  const url = `/api/class-exercises/${classId}?view=tutor${review ? `&review=${encodeURIComponent(review)}` : ""}`;
  const refresh = useCallback(async (signal: AbortSignal) => {
    if (inFlight.current) return;
    const nonce=generation.current;
    try {
      const response = await fetch(url,{cache:"no-store",signal});
      const value = await response.json().catch(() => null);
      if (nonce!==generation.current || signal.aborted) return;
      if (!response.ok || !value) {
        if ([401,403,404].includes(response.status)) { setData(null); setSelected(""); }
        if (response.status<500 && value?.error) { setError(value.error); return; }
        throw new Error();
      }
      accept(value); setError(previous=>previous===connectionLost ? "" : previous);
    } catch {
      if (nonce===generation.current && !signal.aborted) setError(connectionLost);
    }
  },[url,accept]);
  useEffect(() => {
    let request: AbortController | null = null;
    const poll=async () => {
      if (document.hidden || request) return;
      const ctrl = new AbortController();
      request=ctrl;
      const timeout=window.setTimeout(()=>ctrl.abort(),8000);
      try { await refresh(ctrl.signal); }
      finally { window.clearTimeout(timeout); if(request===ctrl) request=null; }
    };
    void poll();
    const timer=window.setInterval(()=>void poll(),2500);
    return () => { window.clearInterval(timer); request?.abort(); };
  },[refresh]);
  async function mutate(body:Record<string, unknown>) {
    if (inFlight.current) return false;
    inFlight.current=true; generation.current++;
    setBusy(true); setError("");
    try {
      const res=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
      const value=await res.json().catch(() => null);
      if (!res.ok || !value) {
        if ([401,403].includes(res.status)) { setData(null); setSelected(""); }
        throw new Error(value?.error || "Could not save this exercise change.");
      }
      generation.current++; accept(value); return true;
    } catch(e) {
      setError(e instanceof Error ? e.message : "Could not save this exercise change."); return false;
    } finally { inFlight.current=false; setBusy(false); }
  }
  async function publish(e: FormEvent) {
    e.preventDefault();
    const body = {action:"publish", prompt:prompt.trimEnd(), starterCode:starter, language:kind,
      durationSeconds:Math.round(Number(minutes)*60),allowErrors:isPython && allowErrors};
    const signature=JSON.stringify(body);
    const id=pendingQuestion.current?.body===signature ? pendingQuestion.current.id : crypto.randomUUID();
    pendingQuestion.current={body:signature,id};
    if (await mutate({...body,id})) {
      pendingQuestion.current=null; setReview(""); choose(""); setPrompt(""); setStarter(""); setComposer(false); setAllowErrors(false); setPicked(null);
    }
  }
  const current = data?.questions.find(q=>q.id===data.currentQuestionId);
  const q = data?.questions.find(q=>q.id===(review || data.currentQuestionId));
  const attempts = data?.submissions.filter(a=>a.question_id===q?.id) ?? [];
  const latest = attempts.reduce((all,a) => {
    if (!all.has(a.student_id) || all.get(a.student_id)!.attempt < a.attempt) all.set(a.student_id,a);
    return all;
  },new Map<string,ExerciseSubmission>());
  const order = [...latest.values()].sort((a,b)=>Number(b.status==="pending")-Number(a.status==="pending") || Date.parse(a.submitted_at)-Date.parse(b.submitted_at));
  const waiting = order.filter(a=>a.status==="pending");
  // With nobody chosen, open the longest-waiting answer. Grading it moves on to the next.
  const attempt = attempts.find(a=>a.id===selected) ?? waiting[0];
  const newest = attempt && latest.get(attempt.student_id);
  const history = attempt ? attempts.filter(a=>a.student_id===attempt.student_id).sort((a,b)=>a.attempt-b.attempt) : [];
  const choose = (id:string) => { setSelected(id); setNotice(""); };
  async function grade(graded:ExerciseSubmission, status:"correct"|"incorrect", draft:Draft) {
    const saved = await mutate({action:"grade",submissionId:graded.id,status,feedback:draft.feedback,
      ...(data?.pythonReady!==false ? {comments:withPendingComment(draft.comments,draft.pending)} : {})});
    if (!saved) return;
    setDrafts(all=>Object.fromEntries(Object.entries(all).filter(([id])=>id!==graded.id)));
    setSelected("");
    setNotice(`${graded.studentName}: ${status==="correct" ? "marked perfect" : "returned for revision"}.`);
  }
  const questionOpen=exerciseOpen(current, data?.currentQuestionId ?? null, data?.serverNow ?? 0);

  return <section className={`min-w-0 space-y-2 p-2.5 text-[var(--foreground)] ${codeFont}`} aria-label="Tutor exercises">
    <div className="flex flex-wrap items-center justify-between gap-2">
      {composer ? <h3 className="font-semibold">New exercise</h3> :
        <button type="button" className={action} disabled={!data || data.pythonReady === false} onClick={() => setComposer(true)}>Start exercise</button>}
      {(isPython || current?.language==="python" || isCodingCourse(data?.courseTitle)) &&
        <Link className="text-sm underline" href="/python-practice" target="_blank" rel="noreferrer">Python practice</Link>}
    </div>
    {error && <p className="rounded border border-red-500/50 p-2 text-sm" role="alert">{error}</p>}
    {!data && !error && <p role="status">Loading exercises…</p>}
    {data?.pythonReady === false && <p role="status" className="text-sm">Python exercises for live classes are awaiting database setup. You can rehearse the full flow in the <Link href="/meet/test" className="underline" target="_blank" rel="noreferrer">test classroom</Link>.</p>}

    {composer && <form onSubmit={publish} className={box} aria-label="New exercise">
      <div role="group" aria-label="Answer type" className="flex w-fit flex-wrap gap-1 rounded-lg border border-[var(--border)] p-1">
        {([["text","Written answer"],["python","Python"]] as const).map(([value,name])=><button type="button" key={value} aria-pressed={kind===value} onClick={()=>setPicked(value)}
          className="rounded-md px-3 py-1.5 text-sm font-semibold aria-pressed:bg-emerald-700 aria-pressed:text-white">{name}</button>)}
      </div>
      {isPython && !!catalog.length && <label className="block text-sm font-semibold">Python question bank
        <select className={input + " mt-1 font-normal"} value="" onChange={e=>{
          const item=catalog.find(q=>q.title===e.target.value);
          if(!item || ((starter || prompt) && !window.confirm("Replace the current question and starter files?"))) return;
          setPrompt(item.title+"\n\n"+item.prompt); setStarter(item.starter ?? "");
        }}>
          <option value="">Choose from the course outline…</option>
          {catalog.map(q=><option key={q.title}>{q.title}</option>)}
        </select>
      </label>}
      <label className="block text-sm font-medium">Question
        <textarea required rows={5} maxLength={16000} className={input} value={prompt} onChange={e=>setPrompt(e.target.value)} placeholder="Paste or type what students should solve."/>
      </label>
      <div className="flex flex-wrap items-end gap-1.5">
        <label className="block text-sm font-medium">Time limit (minutes)
          <input type="number" className={`${input} mt-1 !w-24 font-normal`} min={1} max={120} step="any" required value={minutes} onChange={e=>setMinutes(e.target.value)}/>
        </label>
        {["5","10","15","30"].map(m=><button type="button" key={m} aria-label={m+" minutes"} aria-pressed={minutes===m} onClick={()=>setMinutes(m)}
          className={`${small} aria-pressed:bg-emerald-700 aria-pressed:text-white`}>{m}</button>)}
      </div>
      <details>
        <summary className="cursor-pointer py-1 text-sm text-[var(--muted)]">Exercise options</summary>
        <div className="space-y-2 pt-1">
          <label className="block text-sm">{isPython ? "Starter files (optional)" : "Starting text students can edit (optional)"}
            <textarea rows={3} spellCheck={!isPython} maxLength={30000} className={`${input} ${isPython ? "font-mono" : ""}`} value={starter} onChange={e=>setStarter(e.target.value)}/>
          </label>
          {isPython && <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={allowErrors} onChange={e=>setAllowErrors(e.target.checked)}/>
            Allow submissions with Python errors</label>}
        </div>
      </details>
      {questionOpen && <p className="text-xs text-[var(--muted)]">Sharing a new exercise closes the current one.</p>}
      <div className="flex flex-wrap gap-2">
        <button className={action} disabled={busy||!data||data.pythonReady===false||!prompt.trim()} type="submit">Share in meeting</button>
        <button className={small} disabled={busy} type="button" onClick={()=>setComposer(false)}>Close draft</button>
      </div>
    </form>}

    {current && <section className={box} aria-label="Current question controls">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Exercise {current.number} · {questionOpen ? "Open" : "Closed"}</h3>
      </div>
      <LiveTimer question={current} serverNow={data!.serverNow} received={received} busy={busy} mutate={mutate}/>
      <details>
        <summary className="cursor-pointer truncate text-sm">{current.prompt.trim().split("\n")[0]}</summary>
        <p className="whitespace-pre-wrap break-words pt-2 text-sm">{current.prompt}</p>
      </details>
      {current.language==="python" && <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={current.allow_errors ?? false} disabled={busy}
        onChange={e=>void mutate({action:"error_policy",questionId:current.id,allowErrors:e.target.checked})}/>Allow submissions with Python errors</label>}
    </section>}

    {!!data?.questions.length && <section className={box} aria-label="Student submissions">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{review && q ? `Past submissions · exercise ${q.number}` : "Student submissions"}</h3>
        {review && <button type="button" className={small} onClick={()=>{setReview("");choose("");}}>Back to current</button>}
      </div>
      <div role="status" className="text-sm text-[var(--muted)]">
        {notice && <span className="font-medium text-[var(--foreground)]">{notice} </span>}
        {!latest.size ? "No submissions yet." : `${latest.size} submitted · ${waiting.length ? `${waiting.length} to review` : "all reviewed"}`}</div>
      {review && q && <p className="whitespace-pre-wrap text-sm">{q.prompt}</p>}
      {order.length>0 && <ul aria-label="Students" className="flex flex-wrap gap-1.5">
        {order.map(a=>{
          const chosen=a.student_id===attempt?.student_id;
          return <li key={a.student_id} className="max-w-full"><button type="button" aria-pressed={chosen} onClick={()=>choose(a.id)}
            className={`${small} flex max-w-full items-center gap-2 text-left hover:bg-[var(--surface-muted)] aria-pressed:border-emerald-600 aria-pressed:bg-emerald-600/10`}>
            <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${statusDot[a.status]}`}/>
            <span className="min-w-0 truncate">{a.studentName}</span>
            <span className="shrink-0 text-xs font-normal text-[var(--muted)]">{statusText[a.status]}{a.attempt>1 ? ` · try ${a.attempt}` : ""}</span>
          </button></li>;})}
      </ul>}
      {!attempt && order.length>0 && <p className="text-sm">All caught up. Choose a student to look at their work again.</p>}
      {attempt && q && <div className="min-w-0 space-y-2 border-t border-[var(--border)] pt-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <h4 className="mr-auto min-w-0 break-words font-semibold">{attempt.studentName}</h4>
          {history.length>1 && history.map(a=><button type="button" key={a.id} className={`${small} aria-pressed:bg-emerald-700 aria-pressed:text-white`}
            aria-pressed={a.id===attempt.id} onClick={()=>choose(a.id)}>Attempt {a.attempt}</button>)}
        </div>
        {newest!.id!==attempt.id && <p className="text-sm">This is an earlier attempt. Grade the latest one, attempt {newest!.attempt}.</p>}
        <Grade key={attempt.id} attempt={attempt} question={q} prose={isProse(q,data.courseTitle)} current={current} busy={busy} canGrade={newest!.id===attempt.id}
          draft={drafts[attempt.id] ?? {feedback:attempt.feedback ?? "",comments:attempt.code_comments ?? [],pending:null}}
          onDraft={draft=>{setDrafts(all=>({...all,[attempt.id]:draft}));setSelected(attempt.id);}}
          grade={(status,draft)=>void grade(attempt,status,draft)}/>
      </div>}
      {!review && data.questions.length>1 && <details>
        <summary className="cursor-pointer text-sm text-[var(--muted)]">Past submissions</summary>
        <div className="flex flex-wrap gap-2 pt-2">
          {data.questions.filter(p=>p.id!==current?.id).map(p=><button type="button" key={p.id} className={small} onClick={()=>{setReview(p.id);choose("");}}>Exercise {p.number}</button>)}
        </div>
      </details>}
    </section>}
  </section>;
}

/** Ticks on its own, so the rest of the panel does not re-render every second. */
function LiveTimer({question,serverNow,received,busy,mutate}:{
  question:ExerciseQuestion;serverNow:number;received:number;busy:boolean;mutate:(body:Record<string,unknown>)=>Promise<boolean>;
}) {
  const [now,setNow]=useState(serverNow);
  useEffect(()=>{
    const tick=()=>setNow(serverNow+performance.now()-received);
    tick();
    const timer=window.setInterval(tick,250);
    return ()=>window.clearInterval(timer);
  },[serverNow,received]);
  const open=exerciseOpen(question,question.id,now), questionId=question.id;
  return <ExerciseTimer open={open} remaining={exerciseSecondsLeft(question,question.id,now)} unused={exerciseUnusedSeconds(question)} busy={busy}
    onAdd={addSeconds=>void mutate({action:"timer",questionId,addSeconds})}
    onSet={durationSeconds=>void mutate({action:open ? "timer" : "reopen",questionId,durationSeconds})}
    onStop={()=>void mutate({action:"stop",questionId})}/>;
}

function Grade({attempt,question,prose,current,busy,canGrade,draft,onDraft,grade}:{
  attempt:ExerciseSubmission;question:ExerciseQuestion;prose:boolean;current?:ExerciseQuestion;busy:boolean;canGrade:boolean;
  draft:Draft;onDraft:(draft:Draft)=>void;grade:(status:"correct"|"incorrect",draft:Draft)=>void;
}) {
  const [trial,setTrial]=useState<string|null>(null);
  const isPython=question.language==="python";
  const {feedback,comments,pending}=draft;
  const hasFeedback=!!feedback.trim() || withPendingComment(comments,pending).length>0;
  // Selecting code and then typing arrive as separate events: always build on the latest draft.
  const latest=useRef(draft);
  useEffect(()=>{latest.current=draft;});
  const change=(part:Partial<Draft>)=>{latest.current={...latest.current,...part};onDraft(latest.current);};
  return <div className="@container min-w-0">
    <div className="grid min-w-0 gap-3 @3xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="min-w-0 space-y-2">
        {canGrade
          ? <ExerciseCommentEditor answer={attempt.answer} prose={prose} comments={comments} onChange={comments=>change({comments})}
              pending={pending} onPending={pending=>change({pending})}/>
          : <ExerciseCodeReview answer={attempt.answer} prose={prose} comments={comments}/>}
        {isPython && <button type="button" className={small} aria-expanded={trial!==null}
          onClick={()=>setTrial(trial===null ? attempt.answer : null)}>{trial===null ? "Run this code" : "Close test copy"}</button>}
      </div>
      <div className="min-w-0 space-y-2">
        {canGrade ? <>
          <label className="block text-sm font-semibold">Overall feedback
            <textarea value={feedback} onChange={e=>change({feedback:e.target.value})} rows={4} maxLength={10000} className={`${input} mt-1 font-normal`}/>
          </label>
          {question.id!==current?.id && <p className="text-xs text-[var(--muted)]">Students can see feedback on past exercises, but only the current one accepts retries.</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={`${action} !px-4 !py-2`} disabled={busy} onClick={()=>grade("correct",draft)}>Mark perfect</button>
            <button type="button" className={`${small} !px-4 !py-2`} disabled={busy || !hasFeedback} onClick={()=>grade("incorrect",draft)}>Return for revision</button>
          </div>
          {!hasFeedback && <p className="text-xs text-[var(--muted)]">Add feedback or a comment to return it.</p>}
        </> : feedback && <p className="whitespace-pre-wrap text-sm">{feedback}</p>}
      </div>
    </div>
    {trial!==null && <div className="mt-3 space-y-2 border-t border-[var(--border)] pt-3 [--editor-height:12rem]">
      <p className="text-xs text-[var(--muted)]">A private copy. Changes here are not saved or sent to the student.</p>
      <PythonWorkbench code={trial} onCodeChange={setTrial}/>
    </div>}
  </div>;
}
