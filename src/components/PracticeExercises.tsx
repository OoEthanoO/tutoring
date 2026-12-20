"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ExerciseCodeReview, ExerciseCommentEditor } from "@/components/ExerciseCodeReview";
import PythonWorkbench from "@/components/PythonWorkbench";
import { exerciseCommentsValid, type ExerciseCodeComment } from "@/lib/classExercises";
import { useI18n } from "@/lib/i18n/I18nProvider";
import type { PythonValidation } from "@/lib/pythonRunner";

const card = "min-w-0 space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 sm:p-4";
const field = "w-full rounded-lg border border-[var(--border)] bg-[var(--background)] p-2 text-sm";
const button = "rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-semibold hover:bg-[var(--surface-muted)] disabled:cursor-not-allowed disabled:opacity-50";
const durationMs = 180_000;

type Question = { id: number; prompt: string };
type Attempt = { answer: string; feedback: string; comments: ExerciseCodeComment[]; status: "pending" | "approved" | "returned" };

/** Offline exercise rehearsal. No classroom identities, API calls or persistence. */
export default function PracticeExercises() {
  const { t } = useI18n();
  const id = useId();
  const [studentView, setStudentView] = useState(false);
  const switcher = useRef<HTMLDivElement>(null);
  useEffect(() => {
    switcher.current?.scrollIntoView?.({ block: "nearest" });
  }, [studentView]);
  const [prompt, setPrompt] = useState("");
  const [question, setQuestion] = useState<Question | null>(null);
  const [code, setCode] = useState("");
  const [validation, setValidation] = useState<PythonValidation | null>(null);
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [feedback, setFeedback] = useState("");
  const [comments, setComments] = useState<ExerciseCodeComment[]>([]);
  const [allowErrors, setAllowErrors] = useState(false);
  const [now, setNow] = useState(0);
  const [deadline, setDeadline] = useState(0);
  const [reviewError, setReviewError] = useState("");
  const remaining = Math.max(0, Math.ceil((deadline - now) / 1000));
  const open = !!question && remaining > 0;
  const latest = attempts.at(-1);
  const eligible = open && (!latest || latest.status === "returned");
  const ran = validation?.mode === "run" && validation.code === code && validation.result.status === "ok";
  const canSubmit = eligible && !!code.trim() && (allowErrors || ran);

  useEffect(() => {
    if (!deadline) return;
    const tick = window.setInterval(() => {
      const at = Date.now();
      setNow(at);
      if (at >= deadline) window.clearInterval(tick);
    }, 250);
    return () => window.clearInterval(tick);
  }, [deadline]);

  function reopen() {
    const at = Date.now();
    setNow(at);
    setDeadline(at + durationMs);
  }

  function publish() {
    if (!prompt.trim()) return;
    setStudentView(true);
    setQuestion(previous => ({ id: (previous?.id ?? 0) + 1, prompt }));
    setPrompt("");
    setCode("");
    setValidation(null);
    setAttempts([]);
    setAllowErrors(false);
    setFeedback("");
    setComments([]);
    setReviewError("");
    reopen();
  }

  function submit() {
    if (!canSubmit || Date.now() >= deadline) return;
    setStudentView(false);
    setAttempts(previous => !previous.length || previous.at(-1)?.status === "returned"
      ? [...previous, { answer: code, feedback: "", comments: [], status: "pending" }]
      : previous);
    setValidation(null);
  }

  function grade(status: "approved" | "returned") {
    if (latest?.status !== "pending") return;
    if (!exerciseCommentsValid(comments, latest.answer)) {
      setReviewError(t("Select complete characters before adding a code comment."));
      return;
    }
    setStudentView(true);
    setAttempts(previous => previous.at(-1)?.status === "pending"
      ? [...previous.slice(0, -1), { ...latest, status, feedback: feedback.trim(), comments }]
      : previous);
    setReviewError("");
    setFeedback("");
    setComments([]);
  }

  return <section className="min-w-0 space-y-2.5 p-2.5 text-[var(--foreground)]" aria-label={t("Practice Python exercises")}>
    <div ref={switcher} className="flex flex-wrap gap-1" role="group" aria-label={t("Practice Python exercises")}>
      {[false, true].map(student => <button type="button" key={String(student)} aria-pressed={studentView === student}
        className="rounded-lg px-3 py-2 text-sm font-medium hover:bg-[var(--surface-muted)] aria-pressed:bg-emerald-700 aria-pressed:text-white"
        onClick={() => setStudentView(student)}>
        {t(student ? "Practice student view" : "Practice tutor view")}
      </button>)}
    </div>
    {!question && <p className="text-sm text-[var(--muted)]">{t("Try both sides of an exercise on this device. Nothing is saved, graded, or sent to a real class.")}</p>}
    <div className="min-w-0">
      <section hidden={studentView} className={card} aria-label={t("Practice tutor view")}>
        <div className="space-y-2">
          <label htmlFor={id+"prompt"} className="block text-sm font-medium">{t("Paste one Python question")}</label>
          <textarea id={id+"prompt"} className={field} rows={3} maxLength={16000} value={prompt} onChange={event => setPrompt(event.target.value)} />
          {question && <label className="flex items-start gap-2 text-sm">
            <input className="mt-1" type="checkbox" checked={allowErrors} onChange={event => setAllowErrors(event.target.checked)} />
            {t("Allow practice submissions with Python errors")}
          </label>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} disabled={!prompt.trim()} onClick={publish}>{t("Publish practice question")}</button>
            {open && <button type="button" className={button} onClick={() => setDeadline(0)}>{t("Stop practice timer")}</button>}
            {!!question && !open && <button type="button" className={button} onClick={reopen}>{t("Reopen practice submissions")}</button>}
          </div>
        </div>
        {latest?.status === "pending" && <div className="space-y-2 border-t border-[var(--border)] pt-3">
          <h4 className="font-semibold">{t("Review practice attempt {number}", {number: attempts.length})}</h4>
          <ExerciseCommentEditor key={`${question?.id}:${attempts.length}`} answer={latest.answer} comments={comments} onChange={setComments} />
          <label className="block text-sm">{t("Overall practice feedback")}
            <textarea className={field} rows={2} maxLength={10000} value={feedback} onChange={event => setFeedback(event.target.value)} />
          </label>
          {!!reviewError && <p role="alert" className="text-sm">{reviewError}</p>}
          <div className="flex flex-wrap gap-2">
            <button className={button} type="button" onClick={() => grade("approved")}>{t("Approve practice attempt")}</button>
            <button className={button} type="button" onClick={() => grade("returned")}>{t("Return practice attempt")}</button>
          </div>
        </div>}
      </section>
      <section hidden={!studentView} className={card} aria-label={t("Practice student view")}>
        {!question ? <p className="text-sm text-[var(--muted)]">{t("The practice question will appear here when you publish it.")}</p> : <>
          <p className="whitespace-pre-wrap break-words rounded-lg bg-[var(--surface-muted)] p-2 text-sm">{question.prompt}</p>
          <p className="text-sm text-[var(--muted)]">{open
            ? t("Practice time left: {time}", {time: `${Math.floor(remaining/60)}:${String(remaining%60).padStart(2,"0")}`})
            : t("Practice submissions are closed.")}</p>
          {eligible && <>
            <PythonWorkbench key={`${question.id}:${attempts.length}`} code={code} onCodeChange={setCode} onValidationChange={setValidation} />
            {!allowErrors && !ran && <p className="text-sm text-[var(--muted)]">{t("Run this code without Python errors before submitting, or enable the tutor override.")}</p>}
            <button className={button} type="button" disabled={!canSubmit} onClick={submit}>
              {attempts.length ? t("Resubmit practice code") : t("Submit practice code")}
            </button>
          </>}
          {latest && <div className="space-y-2 border-t border-[var(--border)] pt-3">
            <p role="status" className="font-semibold">
              {latest.status === "approved" ? t("Practice attempt approved.")
                : latest.status === "returned" ? t("Practice attempt returned. Revise your code and retry.")
                : t("Practice attempt submitted for review.")}
            </p>
            {latest.feedback && <p className="whitespace-pre-wrap break-words text-sm">{latest.feedback}</p>}
            <ExerciseCodeReview answer={latest.answer} comments={latest.comments} />
          </div>}
          {attempts.length > 1 && <details className="space-y-2">
            <summary className="cursor-pointer text-sm font-semibold">{t("Earlier practice attempts")}</summary>
            {attempts.slice(0,-1).map((attempt, index) => <div className="space-y-2 border-t border-[var(--border)] p-2" key={index}>
              <p className="font-semibold">{t("Practice attempt {number}",{number:index+1})}</p>
              {attempt.feedback && <p className="whitespace-pre-wrap break-words text-sm">{attempt.feedback}</p>}
              <ExerciseCodeReview answer={attempt.answer} comments={attempt.comments}/>
            </div>)}
          </details>}
        </>}
      </section>
    </div>
  </section>;
}
