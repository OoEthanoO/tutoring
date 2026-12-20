"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import ClassExerciseStudent from "@/components/ClassExerciseStudent";
import { ExerciseCommentEditor, ExerciseCodeReview } from "@/components/ExerciseCodeReview";
import { exerciseOpen, type ExerciseCodeComment, type ExerciseQuestion, type ExerciseState, type ExerciseSubmission } from "@/lib/classExercises";

const small = "rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-sm font-medium disabled:opacity-50";
const action = `${small} bg-emerald-600 text-white hover:bg-emerald-500`;
const input = "block w-full min-w-0 rounded-lg border border-[var(--border)] bg-[var(--background)] p-2 text-sm";
const box = "min-w-0 space-y-2 rounded-lg border border-[var(--border)] p-2.5";

export default function MeetingExercises({ classId, staff }: { classId:string; staff:boolean }) {
  return staff ? <TutorExercises key={classId} classId={classId}/> : <ClassExerciseStudent key={classId} classId={classId} embedded/>;
}
function TutorExercises({ classId }: {classId:string}) {
  const [data, setData] = useState<ExerciseState|null>(null);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [review,setReview] = useState("");
  const [selected,setSelected] = useState("");
  const [composer,setComposer] = useState(false);
  const [prompt,setPrompt] = useState("");
  const [catalog,setCatalog] = useState<{title:string;prompt:string;starter?:string}[]>([]);
  useEffect(() => {
    if (!composer) return;
    const controller = new AbortController();
    fetch("/api/class-exercises/"+classId+"?view=tutor&outline=1",{signal:controller.signal,cache:"no-store"})
      .then(r=>r.ok?r.json():null).then(items=>{ if(Array.isArray(items)) setCatalog(items); })
      .catch(()=>{if(!controller.signal.aborted) setError("Could not load the outline. You can still paste a question.");});
    return ()=>controller.abort();
  },[composer,classId]);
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
        throw new Error(value?.error || "Could not load exercises.");
      }
      setData(value);
    } catch(e) {
      if (nonce===generation.current && !signal.aborted) setError(e instanceof Error ? e.message : "Connection lost.");
    }
  },[url]);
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
      generation.current++; setData(value); return true;
    } catch(e) {
      setError(e instanceof Error ? e.message : "Could not save this exercise change."); return false;
    } finally { inFlight.current=false; setBusy(false); }
  }
  async function publish(e: FormEvent) {
    e.preventDefault();
    const body = {action:"publish", prompt:prompt.trimEnd(), starterCode:starter, language:"python",
      durationSeconds:Math.round(Number(minutes)*60),allowErrors};
    const signature=JSON.stringify(body);
    const id=pendingQuestion.current?.body===signature ? pendingQuestion.current.id : crypto.randomUUID();
    pendingQuestion.current={body:signature,id};
    if (await mutate({...body,id})) {
      pendingQuestion.current=null; setReview(""); setSelected(""); setPrompt(""); setStarter(""); setComposer(false); setAllowErrors(false);
    }
  }
  const current = data?.questions.find(q=>q.id===data.currentQuestionId);
  const q = data?.questions.find(q=>q.id===(review || data.currentQuestionId));
  const attempts = data?.submissions.filter(a=>a.question_id===q?.id) ?? [];
  const latest = attempts.reduce((all,a) => {
    if (!all.has(a.student_id) || all.get(a.student_id)!.attempt < a.attempt) all.set(a.student_id,a);
    return all;
  },new Map<string,ExerciseSubmission>());
  const attempt = attempts.find(a=>a.id===selected);
  const questionOpen=exerciseOpen(current, data?.currentQuestionId ?? null, data?.serverNow ?? 0);

  return <section className="min-w-0 space-y-2 p-2.5 text-[var(--foreground)]" aria-label="Tutor exercises">
    <div className="flex flex-wrap items-center justify-between gap-2">
      {composer ? <h3 className="font-semibold">New Python exercise</h3> :
        <button type="button" className={action} disabled={!data || data.pythonReady === false} onClick={() => setComposer(true)}>Start exercise</button>}
      <Link className="text-sm underline" href="/python-practice" target="_blank" rel="noreferrer">Python practice</Link>
    </div>
    {error && <p className="rounded border border-red-500/50 p-2 text-sm" role="alert">{error}</p>}
    {!data && !error && <p role="status">Loading exercises…</p>}
    {data?.pythonReady === false && <p role="status" className="text-sm">Python exercises for live classes are awaiting database setup. You can rehearse the full flow in the <Link href="/meet/test" className="underline" target="_blank" rel="noreferrer">test classroom</Link>.</p>}

    {composer && <form onSubmit={publish} className={box} aria-label="New Python exercise">
      {!!catalog.length && <label className="block text-sm font-semibold">Python Intermediate · Units 11–20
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
      <details>
        <summary className="cursor-pointer py-1 text-sm text-[var(--muted)]">Exercise options</summary>
        <div className="space-y-2 pt-1">
          <label className="block text-sm">Starter files (optional)
            <textarea rows={3} spellCheck={false} maxLength={30000} className={`${input} font-mono`} value={starter} onChange={e=>setStarter(e.target.value)}/>
          </label>
          <label className="block text-sm">Time limit (minutes)
            <input type="number" className={`${input} max-w-24`} min={1} max={120} required value={minutes} onChange={e=>setMinutes(e.target.value)}/>
          </label>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={allowErrors} onChange={e=>setAllowErrors(e.target.checked)}/>
            Allow submissions with Python errors</label>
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
        {questionOpen
          ? <button type="button" className={small} disabled={busy} onClick={()=>void mutate({action:"stop",questionId:current.id})}>Close submissions</button>
          : data?.pythonReady !== false && <button type="button" className={small} disabled={busy} onClick={()=>void mutate({action:"reopen",questionId:current.id,durationSeconds:900})}>Reopen for 15 min</button>}
      </div>
      <p className="whitespace-pre-wrap break-words text-sm">{current.prompt}</p>
      {current.language==="python" && <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={current.allow_errors ?? false} disabled={busy}
        onChange={e=>void mutate({action:"error_policy",questionId:current.id,allowErrors:e.target.checked})}/>Allow submissions with Python errors</label>}
    </section>}

    {!!data?.questions.length && <section className={box} aria-label="Student submissions">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{review && q ? `Past submissions · exercise ${q.number}` : "Student submissions"}</h3>
        {review && <button type="button" className={small} onClick={()=>{setReview("");setSelected("");}}>Back to current</button>}
      </div>
      <div role="status" className="text-sm text-[var(--muted)]">{latest.size ? `${latest.size} student${latest.size!==1 ? "s" : ""} submitted` : "No submissions yet."}</div>
      {review && q && <p className="whitespace-pre-wrap text-sm">{q.prompt}</p>}
      {attempts.length>0 && <ul className="space-y-1">
        {[...latest.values()].sort((a,b)=>Number(b.status==="pending")-Number(a.status==="pending")).map(a=><li key={a.id}><button type="button" className={`${small} w-full break-words text-left`} aria-pressed={a.id===selected}
          onClick={()=>setSelected(a.id)}>{a.studentName} · Attempt {a.attempt} · {a.status==="correct" ? "Accepted" : a.status==="incorrect" ? "Returned" : "Needs review"}</button></li>)}
      </ul>}
      {attempt && q && <div className="min-w-0">
        <label className="block text-sm">Attempt history
          <select className={input} value={attempt.id} onChange={e=>setSelected(e.target.value)}>
            {attempts.filter(a=>a.student_id===attempt.student_id).map(a=><option key={a.id} value={a.id}>{a.attempt}</option>)}
          </select>
        </label>
        <Grade key={attempt.id} attempt={attempt} question={q} current={current} busy={busy}
          canGrade={latest.get(attempt.student_id)?.id===attempt.id} grade={mutate}/>
      </div>}
      {!review && data.questions.length>1 && <details>
        <summary className="cursor-pointer text-sm text-[var(--muted)]">Past submissions</summary>
        <div className="flex flex-wrap gap-2 pt-2">
          {data.questions.filter(p=>p.id!==current?.id).map(p=><button type="button" key={p.id} className={small} onClick={()=>{setReview(p.id);setSelected("");}}>Exercise {p.number}</button>)}
        </div>
      </details>}
    </section>}
  </section>;
}

function Grade({attempt,question,current,busy,canGrade,grade}:{
  attempt:ExerciseSubmission;question:ExerciseQuestion;current?:ExerciseQuestion;busy:boolean;canGrade:boolean;
  grade:(body:Record<string,unknown>)=>Promise<boolean>;
}) {
  const [feedback,setFeedback]=useState(attempt.feedback ?? "");
  const [comments,setComments]=useState<ExerciseCodeComment[]>(attempt.code_comments ?? []);
  const act=(status:"correct"|"incorrect")=>grade({
    action:"grade",submissionId:attempt.id,status,feedback,...(question.language==="python" ? {comments} : {}),
  });
  return <div className="mt-2 min-w-0 space-y-2">
    {question.language==="python"
      ? canGrade ? <ExerciseCommentEditor answer={attempt.answer} comments={comments} onChange={setComments}/>
        : <ExerciseCodeReview answer={attempt.answer} comments={comments}/>
      : <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded bg-[var(--surface-muted)] p-2 text-sm">{attempt.answer}</pre>}
    {canGrade ? <>
      <label className="block text-sm">General feedback (optional)
        <textarea value={feedback} onChange={e=>setFeedback(e.target.value)} rows={3} maxLength={10000} className={input}/>
      </label>
      {question.id!==current?.id && <p className="text-xs text-[var(--muted)]">Students can see feedback on past exercises, but only the current one accepts retries.</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={action} disabled={busy} onClick={()=>void act("correct")}>Mark perfect</button>
        <button type="button" className={small} disabled={busy || (!feedback.trim() && !comments.length)} onClick={()=>void act("incorrect")}>Return for revision</button>
      </div>
    </> : feedback && <p className="whitespace-pre-wrap text-sm">{feedback}</p>}
  </div>;
}
