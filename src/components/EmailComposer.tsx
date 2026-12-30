"use client";

import { useRef, useState } from "react";
import {
  messageLimit, subjectLimit, type EmailAccount, type EmailDirectory, type EmailResult,
} from "@/lib/managementEmail";

const endpoint = "/api/admin/emails/compose";
const field = "mt-1.5 w-full min-w-0 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm font-normal outline-offset-2";
const button = "rounded-full border border-[var(--border)] px-4 py-2 text-sm font-semibold hover:border-[var(--foreground)] disabled:cursor-not-allowed disabled:opacity-50";
const primary = `${button} bg-[var(--foreground)] text-[var(--surface)]`;
const muted = "text-sm text-[var(--muted)]";
const recipientCount = (n: number) => `${n} recipient${n === 1 ? "" : "s"}`;

export default function EmailComposer({ onSent }: { onSent: () => void }) {
  const [open, setOpen] = useState(false);
  const [directory, setDirectory] = useState<EmailDirectory>();
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [courseId, setCourseId] = useState("");
  const [grades, setGrades] = useState<number[]>([]);
  const [selected, setSelected] = useState<EmailAccount[]>([]);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [review, setReview] = useState(false);
  const [sending, setSending] = useState(false);
  const inFlight = useRef(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const loadDirectory = async () => {
    setOpen(true);
    setReview(false);
    setLoading(true);
    setError("");
    setNotice("");
    setCourseId("");
    setGrades([]);
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      if (!response.ok) throw new Error();
      const data: EmailDirectory = await response.json();
      setDirectory(data);
      const ids = new Set(selected.map(person => person.id));
      const remaining = data.accounts.filter(person => ids.has(person.id));
      setSelected(remaining);
      if (remaining.length < ids.size) setNotice("Removed accounts that are no longer available.");
    } catch {
      setDirectory(undefined);
      setError("Unable to load accounts and courses. Try refreshing the list.");
    } finally {
      setLoading(false);
    }
  };

  const accounts = directory?.accounts ?? [];
  const course = directory?.courses.find(item => item.id === courseId);
  const search = query.trim().toLowerCase();
  const matches = search ? accounts.filter(person =>
    person.name.toLowerCase().includes(search) || person.email.includes(search)
  ).slice(0, 10) : [];
  const addresses = new Set(selected.map(person => person.email));
  const add = (people: EmailAccount[]) => {
    const unique = new Map(selected.map(person => [person.email, person]));
    for (const person of people) if (!unique.has(person.email)) unique.set(person.email, person);
    setSelected([...unique.values()]);
    setError("");
    return unique.size - selected.length;
  };
  const addCourse = () => {
    if (!course) return;
    const ids = new Set(course.studentIds);
    const students = accounts.filter(person => ids.has(person.id));
    const count = add(students);
    const missing = ids.size - students.length;
    setNotice(`Added ${recipientCount(count)} from ${course.title}.` +
      (missing ? ` ${missing} without a usable account email skipped.` : ""));
    setCourseId("");
  };

  const gradeCounts = new Map<number, number>();
  for (const { grade } of accounts) if (grade) gradeCounts.set(grade, (gradeCounts.get(grade) ?? 0) + 1);
  const gradeOptions = [...gradeCounts.keys()].sort((a, b) => a - b);
  const addGrades = () => {
    const chosen = [...grades].sort((a, b) => a - b);
    const count = add(accounts.filter(person => person.grade && chosen.includes(person.grade)));
    setNotice(`Added ${recipientCount(count)} from grade${chosen.length === 1 ? "" : "s"} ${chosen.join(", ")}.`);
    setGrades([]);
  };

  const ready = directory && selected.length && subject.trim() && message.trim() && !loading;
  const send = async () => {
    if (!ready || !review || inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountIds: selected.map(person => person.id), subject, message }),
      });
      const result: EmailResult & { error?: string } = await response.json();
      if (!response.ok) {
        setError(result.error || "Check email history before trying again.");
        return;
      }
      const failed = new Set(result.failedIds);
      setSelected(selected.filter(person => failed.has(person.id)));
      setNotice(`Mail server accepted the message for ${recipientCount(result.sentCount)}.`);
      if (failed.size) {
        setError(`Sending failed for ${recipientCount(failed.size)}. Only those recipients remain selected for retry.`);
      } else {
        setSubject("");
        setMessage("");
        setQuery("");
        setOpen(false);
      }
    } catch {
      setError("The send could not be confirmed. Check email history before retrying to avoid duplicates.");
    } finally {
      inFlight.current = false;
      setSending(false);
      setReview(false);
      onSent();
    }
  };

  return (
    <section className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-[var(--foreground)] sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{review ? "Review email" : "Emails"}</h2>
          <p className={muted}>YanLearn sends by Bcc so recipients cannot see each other’s addresses.</p>
        </div>
        {open ? (
          <button type="button" className={button} disabled={sending || loading} onClick={() => {
            setOpen(false); setReview(false); setError(""); setNotice("");
          }}>Hide draft</button>
        ) : (
          <button type="button" className={primary} onClick={loadDirectory}>
            {subject || message || selected.length ? "Resume draft" : "Compose email"}
          </button>
        )}
      </header>

      {open && !review && (
        <div className="space-y-3 border-t border-[var(--border)] pt-4">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold">Add recipients</h3>
            <button type="button" className="text-xs underline underline-offset-4" disabled={loading}
              onClick={loadDirectory}>{loading ? "Loading…" : "Refresh accounts and courses"}</button>
          </div>
          {directory && !loading && (
            <div className="grid gap-4 md:grid-cols-2">
              <div className="min-w-0">
                <label className="text-sm font-medium">YanLearn account
                  <input type="search" className={field} placeholder="Search by name or email"
                    value={query} onChange={event => setQuery(event.target.value)} />
                </label>
                {search && (
                  <div className="mt-2 max-h-48 overflow-y-auto rounded-xl border border-[var(--border)]">
                    {!matches.length && <p className="p-3 text-sm">No matching accounts.</p>}
                    {matches.map(person => (
                      <button type="button" key={person.id} disabled={addresses.has(person.email)}
                        aria-label={`${addresses.has(person.email) ? "Added" : "Add"} ${person.email}`}
                        className="flex w-full items-center justify-between gap-2 p-3 text-left text-sm hover:bg-[var(--surface-muted)] disabled:opacity-50"
                        onClick={() => { add([person]); setQuery(""); setNotice(""); }}>
                        <span className="min-w-0 break-all">{person.name}
                          <span className="block text-xs text-[var(--muted)]">{person.email}</span>
                        </span>
                        <span>{addresses.has(person.email) ? "Added" : "Add"}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="min-w-0">
                <label className="text-sm font-medium">Course
                  <select className={field} value={courseId} onChange={event => setCourseId(event.target.value)}>
                    <option value="">Choose a course</option>
                    {directory.courses.map(item => (
                      <option key={item.id} value={item.id}>
                        {item.title} {item.completed ? "(completed) " : ""}· {item.studentIds.length} enrolled
                      </option>
                    ))}
                  </select>
                </label>
                <button type="button" className={`${button} mt-2`} disabled={!course?.studentIds.length}
                  onClick={addCourse}>Add all students</button>
              </div>
              <fieldset className="min-w-0 md:col-span-2">
                <legend className="text-sm font-medium">Grades</legend>
                {gradeOptions.length ? (
                  <>
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      {gradeOptions.map(grade => (
                        <label key={grade} className="flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--border)] px-3 py-2 text-sm">
                          <input type="checkbox" value={grade} checked={grades.includes(grade)}
                            onChange={() => setGrades(grades.includes(grade)
                              ? grades.filter(item => item !== grade) : [...grades, grade])} />
                          Grade {grade} · {gradeCounts.get(grade)}
                        </label>
                      ))}
                    </div>
                    <button type="button" className={`${button} mt-2`} disabled={!grades.length}
                      onClick={addGrades}>Add selected grades</button>
                  </>
                ) : <p className={muted}>No student has a grade on their account yet.</p>}
              </fieldset>
            </div>
          )}
        </div>
      )}

      {open && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">{recipientCount(selected.length)}</h3>
            {!review && selected.length > 0 &&
              <button type="button" className="text-xs underline underline-offset-4" disabled={loading}
                onClick={() => { setSelected([]); setNotice(""); }}>Clear all</button>}
          </div>
          {selected.length > 0 && (
            <ul className="flex max-h-44 flex-wrap gap-2 overflow-y-auto">
              {selected.map(person => (
                <li key={person.id} className="flex max-w-full items-center gap-2 rounded-xl bg-[var(--surface-muted)] px-3 py-1.5 text-xs">
                  <span className="break-all">{person.name} {person.email}</span>
                  {!review && <button type="button" aria-label={`Remove ${person.email}`} disabled={loading} className="px-1 text-lg"
                    onClick={() => { setSelected(selected.filter(p => p.id !== person.id)); setNotice(""); }}>×</button>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {notice && <p role="status" className={muted}>{notice}</p>}
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      {open && (review ? (
        <>
          <div className="space-y-3 rounded-xl border border-[var(--border)] p-4 text-sm">
            <h3 className="break-words font-semibold">{subject.trim()}</h3>
            <p className="whitespace-pre-wrap break-words">{message.trim()}</p>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" disabled={sending} className={button} onClick={() => setReview(false)}>Edit</button>
            <button type="button" disabled={sending} className={primary} onClick={send}>
              {sending ? "Sending…" : `Send to ${recipientCount(selected.length)}`}
            </button>
          </div>
        </>
      ) : (
        <>
          <label className="block text-sm font-medium">Subject
            <input type="text" className={field} value={subject} maxLength={subjectLimit}
              onChange={event => setSubject(event.target.value)} />
          </label>
          <label className="block text-sm font-medium">Message
            <textarea className={field} rows={7} value={message} maxLength={messageLimit}
              placeholder="Write your message…" onChange={event => setMessage(event.target.value)} />
          </label>
          <div className="flex justify-end">
            <button type="button" className={primary} disabled={!ready}
              onClick={() => { setReview(true); setError(""); setNotice(""); }}>Review email</button>
          </div>
        </>
      ))}
    </section>
  );
}
