"use client";

import { useId, useState } from "react";
import type { ExerciseCodeComment } from "@/lib/classExercises";

const code = "overflow-auto whitespace-pre-wrap break-words font-mono text-sm [tab-size:4]";
const field = "w-full rounded-lg border border-[var(--border)] bg-[var(--background)] p-2";

export function ExerciseCodeReview({ answer, comments = [] }: {answer: string; comments?: ExerciseCodeComment[]}) {
  const [active, setActive] = useState<number | null>(null);
  const base = useId();
  const valid = comments.filter(c => c.start >= 0 && c.end > c.start && c.end <= answer.length);
  const cuts = [...new Set([0, answer.length, ...valid.flatMap(c => [c.start, c.end])])].sort((a,b) => a-b);
  return <div className="min-w-0 space-y-2">
    <pre aria-label="Submitted code" className={`${code} max-h-72 rounded-lg bg-[var(--surface-muted)] p-2`}>{cuts.slice(0,-1).map((start,i) => {
      const segment = answer.slice(start,cuts[i+1]);
      const marks = valid.map((c,j) => c.start <= start && c.end >= cuts[i+1] ? j : -1).filter(i => i >= 0);
      return marks.length ? <mark key={start} data-comments={marks.join(" ")} onClick={()=>{
        const index=marks[0];setActive(index);
        document.getElementById(base+index)?.scrollIntoView?.({block:"nearest"});
      }} className={marks.includes(active ?? -1) ? "cursor-pointer rounded-sm bg-amber-300 text-slate-950" : "cursor-pointer rounded-sm bg-amber-100 text-slate-950"} aria-describedby={marks.map(j => base + j).join(" ")}>{segment}</mark> : <span key={start}>{segment}</span>;
    })}</pre>
    {!!valid.length && <ol aria-label="Comments on this attempt" className="space-y-2">
      {valid.map((c,i) => <li key={i} id={base+i} data-active={active===i} className="rounded-lg border border-[var(--border)] p-2 data-[active=true]:border-amber-500 data-[active=true]:bg-amber-500/10">
        <button type="button" className="text-left text-sm font-semibold underline" aria-pressed={active===i} onClick={event => {
          setActive(active===i ? null : i);
          event.currentTarget.closest("ol")?.previousElementSibling?.querySelector('[data-comments~="'+i+'"]')?.scrollIntoView?.({block:"nearest"});
        }}>Comment {i+1} · line {answer.slice(0,c.start).split("\n").length}</button>
        <pre className={`${code} max-h-20 text-[var(--muted)]`}>{answer.slice(c.start,c.end)}</pre>
        <p className="whitespace-pre-wrap break-words text-sm">{c.text}</p>
      </li>)}
    </ol>}
  </div>;
}

export function ExerciseCommentEditor({ answer, comments, onChange }: {
  answer: string; comments: ExerciseCodeComment[]; onChange: (comments: ExerciseCodeComment[]) => void;
}) {
  const id = useId();
  const [range,setRange] = useState<{start:number;end:number}|null>(null);
  const [text,setText] = useState("");
  return <div className="min-w-0 space-y-2">
    <label htmlFor={id} className="block text-sm font-semibold">Highlight code to add a comment</label>
    <textarea id={id} rows={7} readOnly spellCheck={false} value={answer} className={`${field} ${code} focus-visible:outline`}
      onSelect={e => {
        const {selectionStart:start,selectionEnd:end} = e.currentTarget;
        setRange(start<end ? {start,end} : null);
      }} />
    <div aria-live="polite" className="min-h-5 text-xs text-[var(--muted)]">{range ? `Selection: line ${answer.slice(0,range.start).split("\n").length}, ${range.end-range.start} characters` : "Select code with a mouse, touch, or Shift + arrow keys."}</div>
    {range && <pre className={code+" max-h-24 rounded bg-amber-100 p-2 text-slate-950"}>{answer.slice(range.start,range.end)}</pre>}
    <label className="block text-sm">Comment on selection
      <textarea rows={2} value={text} onChange={e => setText(e.target.value)} maxLength={1500} className={field} />
    </label>
    <button type="button" className="rounded border border-[var(--border)] px-3 py-1 text-sm disabled:opacity-40"
      disabled={!range || !text.trim() || comments.length>=30} onClick={() => {
        if (!range || !text.trim() || comments.length>=30) return;
        onChange([...comments,{...range,text:text.trim()}]); setText(""); setRange(null);
      }}>Add comment</button>
    {!!comments.length && <div className="space-y-2">
      <ExerciseCodeReview answer={answer} comments={comments}/>
      {comments.map((c,i) => <button type="button" key={i} className="mr-2 text-xs underline" onClick={() => onChange(comments.filter((_,j) => j!==i))}>Remove comment {i+1}<span className="sr-only">: {c.text}</span></button>)}
    </div>}
  </div>;
}
