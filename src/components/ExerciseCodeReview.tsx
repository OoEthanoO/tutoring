"use client";

import { useId, useRef, useState } from "react";
import ReviewSource from "@/components/ReviewSource";
import { canAutoFocus } from "@/lib/autoFocus";
import { withPendingComment, type ExerciseCodeComment } from "@/lib/classExercises";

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

const small = "rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm font-semibold hover:bg-[var(--surface-muted)] disabled:cursor-not-allowed disabled:opacity-40";
const lineLabel = (answer: string, { start, end }: { start: number; end: number }) => {
  const line = (at: number) => answer.slice(0, at).split("\n").length;
  const first = line(start), last = line(end);
  return first === last ? `Line ${first}` : `Lines ${first}–${last}`;
};

/** Code with inline comments. The parent holds the unfinished comment, so grading can include it. */
export function ExerciseCommentEditor({ answer, comments, onChange, pending, onPending }: {
  answer: string; comments: ExerciseCodeComment[]; onChange: (comments: ExerciseCodeComment[]) => void;
  pending: ExerciseCodeComment | null; onPending: (comment: ExerciseCodeComment | null) => void;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const full = comments.length >= 30;
  const add = () => {
    if (!pending?.text.trim() || full) return;
    onChange(withPendingComment(comments, pending));
    onPending(null);
  };
  return <div className="min-w-0 space-y-2">
    <ReviewSource answer={answer} comments={comments} pending={pending}
      onSelect={range => onPending({ ...range, text: pending?.text ?? "" })}
      onPicked={() => { if (canAutoFocus()) box.current?.focus({ preventScroll: true }); }}/>
    {pending ? <div className="space-y-2 rounded-lg border border-emerald-600 p-2.5">
      <label className="block text-sm font-semibold">{`Comment on ${lineLabel(answer, pending).toLowerCase()}`}
        <textarea ref={box} rows={2} value={pending.text} maxLength={1500} className={`${field} mt-1 font-normal`}
          onChange={e => onPending({ ...pending, text: e.target.value })}
          onKeyDown={e => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); add(); }
            else if (e.key === "Escape") { e.stopPropagation(); onPending(null); }
          }}/>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={small} disabled={!pending.text.trim() || full} onClick={add}>Add comment</button>
        <button type="button" className={small} onClick={() => onPending(null)}>Cancel</button>
        <span className="text-xs text-[var(--muted)]">{full ? "30 comments is the limit." : "Ctrl/⌘+Enter adds it."}</span>
      </div>
    </div> : <p className="text-xs text-[var(--muted)]">Select code, or click a line number, to comment on it.</p>}
    {!!comments.length && <ol aria-label="Your comments" className="space-y-1.5">
      {comments.map((c, i) => <li key={i} className="flex items-start gap-2 rounded-lg border border-[var(--border)] p-2 text-sm">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-[var(--muted)]">{lineLabel(answer, c)}</p>
          <p className="whitespace-pre-wrap break-words">{c.text}</p>
        </div>
        <button type="button" className="px-1.5 py-1 text-xs underline disabled:opacity-40" disabled={!!pending?.text.trim()}
          onClick={() => { onChange(comments.filter((_, j) => j !== i)); onPending(c); }}>Edit<span className="sr-only"> comment {i + 1}</span></button>
        <button type="button" className="px-1.5 py-1 text-xs underline"
          onClick={() => onChange(comments.filter((_, j) => j !== i))}>Remove<span className="sr-only"> comment {i + 1}</span></button>
      </li>)}
    </ol>}
  </div>;
}
