"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { clockText, exerciseCanSubmit, exerciseOpen, exerciseSecondsLeft, isProse, type ExerciseState } from "@/lib/classExercises";
import PythonWorkbench from "@/components/PythonWorkbench";
import { codeFont } from "@/lib/codeFont";
import { ranCleanly } from "@/lib/pythonRunner";
import { ExerciseCodeReview } from "@/components/ExerciseCodeReview";
import { useI18n } from "@/lib/i18n/I18nProvider";

const card = "rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-7";
const code = "whitespace-pre-wrap break-words font-mono text-sm leading-relaxed [tab-size:4]";
const written = "whitespace-pre-wrap break-words font-sans text-sm leading-relaxed";
const button = "rounded-full border border-[var(--border)] px-5 py-2 text-sm font-semibold disabled:opacity-40";
type LoadFailure = { kind: "signin" | "enrollment" | "missing" | "connection"; message: string };

export default function ClassExerciseStudent({ classId, embedded = false }: { classId: string; embedded?: boolean }) {
  const { t, locale } = useI18n();
  const [data, setData] = useState<ExerciseState | null>(null);
  const [error, setError] = useState("");
  const [loadFailure, setLoadFailure] = useState<LoadFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [verified, setVerified] = useState<{ question: string; answer: string } | null>(null);
  const [now, setNow] = useState(0);
  const clock = useRef({ server: 0, received: 0 });
  const requestId = useRef<{ question: string; answer: string; id: string } | null>(null);
  const inFlight = useRef(false);
  const generation = useRef(0);
  const url = `/api/class-exercises/${classId}`;

  const accept = useCallback((value: ExerciseState) => {
    if (requestId.current && value.submissions.some(s => s.id === requestId.current?.id)) requestId.current = null;
    clock.current = { server: value.serverNow, received: performance.now() };
    setNow(value.serverNow);
    setData(value);
    setLoadFailure(null);
  }, []);
  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    const version = generation.current;
    try {
      const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10000) });
      const value = await response.json().catch(() => null);
      if (version !== generation.current) return;
      if (!response.ok) {
        if ([401, 403, 404].includes(response.status)) {
          setData(null); setVerified(null); setDrafts({}); requestId.current = null;
          setLoadFailure({
            kind: response.status === 401 ? "signin" : response.status === 403 ? "enrollment" : "missing",
            message: value?.error || "This class exercise is unavailable.",
          });
          return;
        }
        throw new Error(value?.error || "Unable to load the question.");
      }
      if (!value) throw new Error("Unable to load the question.");
      accept(value);
    } catch (err) {
      if (version === generation.current) {
        setLoadFailure({ kind: "connection", message: err instanceof Error ? err.message : "Connection lost. Reconnecting…" });
      }
    } finally { inFlight.current = false; }
  }, [url, accept]);

  useEffect(() => {
    void refresh();
    const poll = setInterval(() => { void refresh(); }, 2000);
    const countdown = setInterval(() => setNow(clock.current.server + performance.now() - clock.current.received), 200);
    return () => {
      clearInterval(poll); clearInterval(countdown);
      // This is a request generation counter, not a DOM ref.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      generation.current++;
    };
  }, [refresh]);

  const question = data?.questions.find(q => q.id === data.currentQuestionId);
  const attempts = data?.submissions.filter(s => s.question_id === question?.id).sort((a, b) => b.attempt - a.attempt) ?? [];
  const latest = attempts[0];
  const open = exerciseOpen(question, data?.currentQuestionId ?? null, now);
  const remaining = exerciseSecondsLeft(question, data?.currentQuestionId ?? null, now);
  const canSubmit = !!data?.canSubmit && !loadFailure && exerciseCanSubmit(open, latest);
  const answer = question ? drafts[question.id] ?? latest?.answer ?? question.starter_code ?? "" : "";
  const isPython = question?.language === "python";
  const prose = isProse(question, data?.courseTitle);
  const needsRun = isPython && !question?.allow_errors;
  const canSendCode = !needsRun || (verified?.question === question?.id && verified?.answer === answer);
  const setAnswer = (value: string) => { setVerified(null); if (question) setDrafts(previous => ({ ...previous, [question.id]: value })); };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!question || !canSubmit || busy || !canSendCode || !answer.trim()) return;
    setBusy(true);
    setError("");
    generation.current++; // An older poll must not overwrite a saved attempt.
    const existing = requestId.current;
    const id = existing?.question === question.id && existing.answer === answer ? existing.id : crypto.randomUUID();
    requestId.current = { question: question.id, answer, id };
    try {
      const response = await fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "submit", id, questionId: question.id, answer }),
        signal: AbortSignal.timeout(15000),
      });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || "Your answer was not submitted. Try again.");
      generation.current++;
      accept(value);
      requestId.current = null; setVerified(null);
      setDrafts(previous => { const next = { ...previous }; delete next[question.id]; return next; });
    } catch (err) { setError(err instanceof Error ? err.message : "Your answer was not submitted. Try again."); }
    finally { setBusy(false); void refresh(); }
  };

  const Wrapper = embedded ? "section" : "main";
  const panel = embedded ? "min-w-0 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5" : card;
  return <Wrapper className={`${codeFont} ${embedded ? "min-w-0 space-y-2.5 p-2.5 text-[var(--foreground)]" : "mx-auto min-h-screen max-w-4xl space-y-6 px-5 py-8 pb-24 text-[var(--foreground)]"}`}>
    {!embedded && <nav className="flex items-center justify-between"><Link href="/" className="text-lg font-semibold">YanLearn</Link><span className="text-sm text-[var(--muted)]">{t("Class exercises")}</span></nav>}
    {!embedded && <header className="space-y-2">
      <h1 className="text-2xl font-semibold">{data?.courseTitle || t("In-class exercises")}</h1>
      {data && <p className="text-[var(--muted)]">{data.classTitle} · {new Date(data.startsAt).toLocaleDateString(locale)}</p>}
      <p className="text-sm text-[var(--muted)]">{t("Keep this page open for every question. Your answers are private to you and your tutors.")}</p>
    </header>}
    {loadFailure && <div role="status" className={panel}>
      {loadFailure.kind === "signin" ? <>
        <p>{t("Sign in to answer this class's exercises.")}</p>
        <Link className={`${button} mt-4 inline-block`} href={`/login?next=${encodeURIComponent(`/class-exercises/${classId}`)}`}>{t("Sign in to YanLearn")}</Link>
      </> : loadFailure.kind === "enrollment" ? <>
        <p>{t("This YanLearn account does not have an approved enrollment in this course.")}</p>
        <p className="mt-2 text-sm text-[var(--muted)]">{t("Check My enrollments. If you enrolled using another account, return to YanLearn, sign out, and sign in with that account's email. Then reopen this class link. Being in the Discord channel does not give another website account access.")}</p>
        <p className="mt-2 text-sm text-[var(--muted)]">{t("If your enrollment is approved on this account, ask your tutor or YanLearn staff for help.")}</p>
        <Link className={`${button} mt-4 inline-block`} href="/?menu=enrolled_courses">{t("My enrollments")}</Link>
      </> : loadFailure.kind === "missing" ? <>
        <p>{t("This class exercise link is unavailable.")}</p>
        <p className="mt-2 text-sm text-[var(--muted)]">{t("Ask your tutor for the link to the current class.")}</p>
      </> : <>
        <p>{t(loadFailure.message)}</p>
        <p className="mt-2 text-sm text-[var(--muted)]">{t("Submissions are disabled until the connection is restored. Your unsent answer stays here.")}</p>
      </>}
    </div>}
    {!data && !loadFailure && <p role="status">{t("Loading class…")}</p>}
    {data && !question && <section className={panel}><h2 className="text-lg font-semibold">{t("Waiting for your tutor")}</h2><p className="mt-2 text-[var(--muted)]">{t("The first question will appear here when your tutor shares it.")}</p></section>}
    {question && <section className={`${panel} space-y-3`}>
      <div className="sticky top-0 z-10 -mx-1 flex flex-wrap items-center justify-between gap-3 bg-[var(--surface)] px-1 py-1.5">
        <h2 aria-live="polite" className="text-lg font-semibold">{t("Question {number}", { number: question.number })}</h2>
        <span role="timer" aria-label={open ? t("{seconds} seconds remaining", { seconds: remaining }) : t("Submissions closed")} className={`rounded-full border px-4 py-1.5 font-mono text-lg tabular-nums ${open && remaining <= 60 ? "border-red-500 text-red-600 dark:text-red-400" : "border-[var(--border)]"}`}>
          {open ? t("{time} left", { time: clockText(remaining) }) : t("Submissions closed")}
        </span>
      </div>
      {typeof data?.perfectCount === "number" && <p className={`text-sm font-medium ${data.perfectCount ? "text-emerald-700 dark:text-emerald-400" : "text-[var(--muted)]"}`}>
        {data.perfectCount === 0 ? t("No one has gotten this perfect yet")
          : data.perfectCount === 1 ? t("1 person has gotten this perfect")
          : t("{count} people have gotten this perfect", { count: data.perfectCount })}
      </p>}
      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{question.prompt}</p>
      {!open && <p className="text-sm text-[var(--muted)]">{t("This question is frozen. Your tutor can still mark answers and give feedback.")}</p>}
      {!data?.canSubmit && <p className="text-sm text-[var(--muted)]">{t("Tutor preview. Enrolled students can submit here; manage responses from the meeting Exercises panel or Recorder.")}</p>}
      {latest && <div aria-live="polite" className="space-y-2 rounded-xl bg-[var(--surface-muted)] p-4">
        <p className="font-semibold">{latest.status === "correct" ? prose ? t("Accepted — you’re done!") : t("Correct — you’re done!")
          : latest.status === "incorrect" ? prose ? t("Returned — revise it using your tutor’s feedback") : t("Incorrect — review your tutor’s feedback") : t("Answer received — waiting for feedback")}</p>
        {latest.feedback && <pre className={prose ? written : code}>{latest.feedback}</pre>}
        {!!latest.code_comments?.length && <ExerciseCodeReview answer={latest.answer} prose={prose} comments={latest.code_comments}/>}
        {latest.status === "incorrect" && <p className="text-sm text-[var(--muted)]">{open ? t("You can revise your answer and resubmit before the timer ends.") : t("The timer has ended. No more submissions are allowed for this question.")}</p>}
      </div>}
      {data?.canSubmit && isPython && (!latest || latest.status==="incorrect") && <form className="min-w-0 space-y-3" onSubmit={submit}>
        <PythonWorkbench key={question.id} code={answer} onCodeChange={setAnswer} maxLength={30000} disabled={busy}
          onValidationChange={validation => setVerified(validation && ranCleanly(validation) ? {question:question.id,answer:validation.code} : null)}/>
        <p className="text-xs text-[var(--muted)]" aria-live="polite">{needsRun ? canSendCode ? t("Latest code ran without errors.") : t("Run your current draft without Python errors to submit.") : t("Your tutor allows submission even if Python reports an error.")}</p>
        <button type="submit" className={button + " bg-emerald-700 text-white"} disabled={!canSubmit||busy||!answer.trim()||!canSendCode}>{busy ? t("Submitting…") : latest ? t("Resubmit code") : t("Submit code")}</button>
        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{t(error)}</p>}
      </form>}
      {data?.canSubmit && !isPython && (!prose || !latest || latest.status === "incorrect") && <form className="space-y-3" onSubmit={submit}>
        <label className="block font-semibold" htmlFor="exercise-answer">{t("Your answer")}</label>
        <textarea id="exercise-answer" rows={10} maxLength={30000} {...(prose ? {} : { spellCheck: false, autoCapitalize: "off", autoCorrect: "off" })}
          className={`${prose ? "text-base leading-relaxed" : code} w-full resize-y rounded-xl border border-[var(--border)] bg-[var(--background)] p-4 disabled:opacity-60`}
          value={canSubmit ? answer : (drafts[question.id] ?? latest?.answer ?? answer)} disabled={!canSubmit || busy}
          onChange={event => setAnswer(event.target.value)}
          onKeyDown={event => {
            if (prose || event.key !== "Tab" || event.shiftKey) return;
            event.preventDefault();
            const input = event.currentTarget;
            const start = input.selectionStart;
            setAnswer(input.value.slice(0, start) + "    " + input.value.slice(input.selectionEnd));
            requestAnimationFrame(() => input.setSelectionRange(start + 4, start + 4));
          }} />
        {!prose && <p className="text-xs text-[var(--muted)]">{t("Line breaks and indentation are preserved. Tab inserts four spaces; Shift+Tab moves to the previous control.")}</p>}
        <button className={button + (prose ? " bg-emerald-700 text-white" : "")} disabled={!canSubmit || busy || !answer.trim()}>{busy ? t("Submitting…") : latest ? t("Resubmit answer") : t("Submit answer")}</button>
        {error && !loadFailure && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{t(error)}</p>}
      </form>}
    </section>}
    {!!data?.submissions.length && <section className="space-y-3"><h2 className="text-lg font-semibold">{t("Your answers & feedback")}</h2>
      {[...data.submissions].reverse().map(submission => { const text = isProse(data.questions.find(q => q.id === submission.question_id), data.courseTitle);
        const look = text ? written : code; return <details key={submission.id} className={panel}>
        <summary className="cursor-pointer font-medium">{t("Question {number} · Attempt {attempt} · {status}", {
          number: data.questions.find(q => q.id === submission.question_id)?.number ?? "",
          attempt: submission.attempt,
          status: submission.status === "correct" ? text ? t("accepted") : t("correct") : submission.status === "incorrect" ? text ? t("returned") : t("incorrect") : t("pending"),
        })}</summary>
        <pre className={`${look} mt-4 text-[var(--muted)]`}>{data.questions.find(q => q.id === submission.question_id)?.prompt}</pre>
        {submission.code_comments?.length
          ? <div className="mt-4"><ExerciseCodeReview answer={submission.answer} prose={text} comments={submission.code_comments}/></div>
          : <pre className={`${look} mt-4`}>{submission.answer}</pre>}
        {submission.feedback && <div className="mt-4 border-t border-[var(--border)] pt-4"><p className="mb-2 font-semibold">{t("Tutor feedback")}</p><pre className={look}>{submission.feedback}</pre></div>}
      </details>; })}
    </section>}
  </Wrapper>;
}
