"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { getCurrentUser, onAuthChange } from "@/lib/authClient";
import { useChangeGuard, useLiveRefresh } from "@/lib/useLiveRefresh";
import { isFounder, resolveUserRole } from "@/lib/roles";
import { MAX_ENROLLMENT_REJECTION_REASON_LENGTH, parseEnrollmentRejectionReason } from "@/lib/enrollmentRequests";
import { enrollmentApprovalBlocker, formatPaidFee } from "@/lib/paidCourses";

type RequestCourse = {
  id: string;
  title: string;
  created_by?: string | null;
  created_by_name?: string | null;
  created_by_email?: string | null;
  max_students?: number | null;
  // Paid course: the tutor confirms the payment before anyone can approve.
  is_paid?: boolean | null;
  paid_fee?: number | null;
  course_enrollments?: { count: number }[];
};

type StudentApplication = {
  id: string;
  guardian_email: string;
  student_full_name: string;
  school_name: string;
  grade: string;
  parent_guardian_name: string;
  parent_guardian_phone: string;
  consent_name: string;
  created_at: string;
};

type EnrollmentRequest = {
  id: string;
  status: string;
  rejection_reason?: string | null;
  created_at: string;
  payment_confirmed_at?: string | null;
  student_name?: string | null;
  student_email?: string | null;
  course?: RequestCourse | null;
  student_application?: StudentApplication | null;
};

type StatusState = {
  type: "idle" | "error" | "success";
  message: string;
};

export default function ManageEnrollmentsMenu() {
  const [isFounderAccess, setIsFounderAccess] = useState(false);
  const [requests, setRequests] = useState<EnrollmentRequest[]>([]);
  const [status, setStatus] = useState<StatusState>({
    type: "idle",
    message: "",
  });
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState("");
  // A background read that overlapped this reviewer's own approval or rejection would put the
  // old state back.
  const changes = useChangeGuard();

  useEffect(() => {
    const load = async () => {
      const user = await getCurrentUser();
      const role = resolveUserRole(user?.email ?? null, user?.role ?? null);
      setIsFounderAccess(isFounder(role));
    };

    load();
    return onAuthChange(load);
  }, []);

  // The first load shows "Loading" and any error. Background refreshes (payments a tutor has just
  // confirmed, new requests, decisions made elsewhere) change the list quietly and keep messages.
  const fetchRequests = useCallback(async (background: boolean) => {
    const startedAt = changes.snapshot();
    if (!background) {
      setIsLoading(true);
      setStatus({ type: "idle", message: "" });
    }

    const response = await fetch("/api/enrollments");
    if (!response.ok) {
      if (!background) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: string }
          | null;
        setStatus({
          type: "error",
          message: payload?.error ?? "Unable to load enrollment requests.",
        });
        setIsLoading(false);
      }
      return;
    }

    const data = (await response.json()) as {
      requests: EnrollmentRequest[];
    };
    if (background && !changes.stillCurrent(startedAt)) {
      return;
    }
    setRequests(data.requests ?? []);
    setIsLoading(false);
  }, [changes]);

  useEffect(() => {
    if (!isFounderAccess) {
      return;
    }
    void fetchRequests(false);
  }, [isFounderAccess, fetchRequests]);

  useLiveRefresh(() => fetchRequests(true), { enabled: isFounderAccess });

  const updateRequest = async (
    requestId: string,
    action: "approve" | "reject" | "expand_and_approve"
  ) => {
    const target = requests.find((request) => request.id === requestId);
    const student = target?.student_name || target?.student_email || "student";
    const course = target?.course?.title || "this course";

    let finalAction = action;
    const reason = action === "reject" ? parseEnrollmentRejectionReason(rejectionReason) : null;
    if (action === "reject" && !reason) {
      setStatus({ type: "error", message: `Enter a rejection reason (1–${MAX_ENROLLMENT_REJECTION_REASON_LENGTH} characters).` });
      return;
    }

    if (action === "approve" && target?.course?.max_students) {
      const enrolled = target.course.course_enrollments?.[0]?.count ?? 0;
      if (enrolled >= target.course.max_students) {
        const confirmed = window.confirm(
          `"${course}" is currently full (${enrolled}/${target.course.max_students}).\n\nApproving this student will increase the max student count from ${target.course.max_students} to ${target.course.max_students + 1} to accommodate them.\n\nDo you want to continue?`
        );
        if (!confirmed) return;
        finalAction = "expand_and_approve";
      } else {
        if (!window.confirm(`Approve enrollment for ${student} in ${course}?`)) return;
      }
    } else if (action === "approve") {
      if (!window.confirm(`Approve enrollment for ${student} in ${course}?`)) return;
    }

    changes.begin();
    setPendingId(requestId);
    setStatus({ type: "idle", message: "" });

    try {
      const response = await fetch(`/api/enrollments/${requestId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: finalAction, rejectionReason: reason, submittedAt: target?.created_at }),
      });
      const payload = (await response.json().catch(() => null)) as
        | { error?: string; request?: Partial<EnrollmentRequest>; emailSent?: boolean }
        | null;
      if (!response.ok) throw new Error(payload?.error ?? "Unable to update request.");

      setRequests(current => current.map(item => item.id === requestId
        ? { ...item, ...payload?.request }
        : item));
      setRejectingId(null);
      setRejectionReason("");
      setStatus({
        type: action === "reject" && payload?.emailSent === false ? "error" : "success",
        message: action === "reject" && payload?.emailSent === false
          ? "Enrollment rejected and reason saved, but the email could not be sent."
          : finalAction === "expand_and_approve"
            ? "Enrollment approved (max students expanded)."
            : finalAction === "approve"
              ? "Enrollment approved."
              : "Enrollment rejected. The reason has been emailed to the applicant.",
      });
    } catch (error) {
      setStatus({
        type: "error",
        message: error instanceof Error ? error.message : "Unable to update request.",
      });
    } finally {
      changes.end();
      setPendingId(null);
    }
  };

  if (!isFounderAccess) {
    return null;
  }

  return (
    <section className="space-y-6 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
      <header className="space-y-1">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--muted)]">
          Enrollments
        </p>
        <h2 className="text-lg font-semibold text-[var(--foreground)]">
          Manage enrollment requests
        </h2>
        <p className="text-sm text-[var(--muted)]">
          This page approves and rejects requests. To change a course itself (its title,
          description, limit or fee), use{" "}
          <Link href="/?menu=manage_courses" className="font-semibold text-[var(--foreground)] underline underline-offset-2">
            Manage courses
          </Link>
          .
        </p>
      </header>

      {status.type !== "idle" ? (
        <div
          className={
            status.type === "error"
              ? "rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-400"
              : "rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-400"
          }
        >
          {status.message}
        </div>
      ) : null}

      {isLoading ? (
        <p className="text-sm text-[var(--muted)]">Loading requests...</p>
      ) : null}

      {!isLoading && requests.length === 0 ? (
        <p className="text-sm text-[var(--muted)]">
          No pending enrollment requests.
        </p>
      ) : null}

      <div className="space-y-3">
        {requests.map((request) => {
          const isPending = pendingId === request.id;
          const app = request.student_application;
          const approvalBlocker = enrollmentApprovalBlocker({
            courseIsPaid: request.course?.is_paid === true,
            paymentConfirmedAt: request.payment_confirmed_at,
          });

          return (
            <div
              key={request.id}
              className="space-y-4 rounded-xl border border-[var(--border)] px-4 py-4"
            >
              <div className="flex flex-col gap-1">
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-semibold text-[var(--foreground)]">
                  {request.course?.title ?? "Course"}
                  {request.course?.id ? (
                    <a
                      href={`/?menu=manage_courses&course=${encodeURIComponent(request.course.id)}&edit=1`}
                      className="text-xs font-semibold text-[var(--muted)] underline underline-offset-2 hover:text-[var(--foreground)]"
                    >
                      Edit course
                    </a>
                  ) : null}
                </p>
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  <p className="text-xs font-semibold text-[var(--foreground)]">
                    Student: {request.student_name || "Unknown"} ({request.student_email || "No email"})
                  </p>
                  <p className="text-xs text-[var(--muted)]">
                    Tutor: {request.course?.created_by_name || request.course?.created_by_email || "Unknown"}
                  </p>
                  <p className="text-xs text-[var(--muted)]">
                    Requested: {new Date(request.created_at).toLocaleString()}
                  </p>
                  {request.course?.max_students ? (
                    <p className="text-xs font-medium text-[var(--muted)]">
                      Enrollment: {request.course.course_enrollments?.[0]?.count ?? 0}/{request.course.max_students}
                    </p>
                  ) : null}
                </div>
                {request.course?.is_paid ? (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                      Paid course · {formatPaidFee(request.course.paid_fee)} to the tutor
                    </span>
                    {request.status === "approved" ? null : request.payment_confirmed_at ? (
                      <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                        The tutor marked the payment as received on {new Date(request.payment_confirmed_at).toLocaleDateString()}.
                      </span>
                    ) : (
                      <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                        Waiting for the tutor to mark the payment as received.
                      </span>
                    )}
                  </div>
                ) : null}
              </div>

              {app ? (
                <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3">
                  <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">
                    Student Application Form
                  </p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <p className="text-[10px] text-[var(--muted)]">Student Full Name</p>
                      <p className="text-xs font-medium text-[var(--foreground)]">{app.student_full_name}</p>
                    </div>
                    <div className="space-y-1">
                      <p className="text-[10px] text-[var(--muted)]">Grade & School</p>
                      <p className="text-xs font-medium text-[var(--foreground)]">{app.grade} · {app.school_name}</p>
                    </div>
                    <div className="space-y-1">
                      <p className="text-[10px] text-[var(--muted)]">Parent/Guardian Name</p>
                      <p className="text-xs font-medium text-[var(--foreground)]">{app.parent_guardian_name}</p>
                    </div>
                    <div className="space-y-1">
                      <p className="text-[10px] text-[var(--muted)]">Parent/Guardian Contact</p>
                      <p className="text-xs font-medium text-[var(--foreground)]">{app.guardian_email} · {app.parent_guardian_phone}</p>
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <p className="text-[10px] text-[var(--muted)]">Consent Signature</p>
                      <p className="text-xs font-medium text-[var(--foreground)] italic">{app.consent_name}</p>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border border-amber-100 bg-amber-50/50 p-3 dark:border-amber-900/50 dark:bg-amber-950/30">
                  <p className="text-[10px] text-amber-700 font-medium dark:text-amber-400">
                    No application form found for this student.
                  </p>
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-1 items-center">
                {request.status === "rejected" && (
                  <div className="w-full pb-2 text-xs font-semibold text-red-500">
                    This request was previously rejected. You can still approve it.
                    {request.rejection_reason && (
                      <p className="mt-2 whitespace-pre-wrap break-words font-normal text-[var(--foreground)]">
                        Reason: {request.rejection_reason}
                      </p>
                    )}
                  </div>
                )}
                {request.status === "approved" && (
                  <div className="w-full pb-2 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                    This request was approved.
                  </div>
                )}
                {request.status !== "approved" && (
                  <button
                    type="button"
                    disabled={isPending || Boolean(approvalBlocker)}
                    title={approvalBlocker ?? undefined}
                    onClick={() => updateRequest(request.id, "approve")}
                    className="rounded-full border border-emerald-300 px-4 py-2 text-xs font-semibold text-emerald-600 transition hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-70 dark:border-emerald-700 dark:text-emerald-400 dark:hover:bg-emerald-950/30"
                  >
                    {isPending ? "Updating..." : "Approve"}
                  </button>
                )}
                {request.status !== "rejected" && request.status !== "approved" && (
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => { setRejectingId(request.id); setRejectionReason(""); setStatus({ type: "idle", message: "" }); }}
                    className="rounded-full border border-[var(--border)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:border-[var(--foreground)] disabled:cursor-not-allowed disabled:opacity-70"
                  >
                    Reject
                  </button>
                )}
              </div>
              {rejectingId === request.id && request.status === "pending" && (
                <form className="space-y-3 rounded-xl border border-[var(--border)] p-4" onSubmit={event => {
                  event.preventDefault();
                  void updateRequest(request.id, "reject");
                }}>
                  <label htmlFor={`rejection-reason-${request.id}`} className="block text-sm font-semibold text-[var(--foreground)]">
                    Rejection reason
                  </label>
                  <p className="text-xs text-[var(--muted)]">This reason will be emailed to the applicant. They can correct their application and enroll again.</p>
                  <textarea
                    id={`rejection-reason-${request.id}`}
                    value={rejectionReason}
                    onChange={event => setRejectionReason(event.target.value)}
                    required
                    maxLength={MAX_ENROLLMENT_REJECTION_REASON_LENGTH}
                    rows={4}
                    disabled={isPending}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-sm text-[var(--foreground)]"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button type="submit" disabled={isPending || !rejectionReason.trim()} className="rounded-full bg-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--background)] disabled:opacity-50">
                      {isPending ? "Rejecting…" : "Reject and email reason"}
                    </button>
                    <button type="button" disabled={isPending} onClick={() => { setRejectingId(null); setRejectionReason(""); }} className="rounded-full border border-[var(--border)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] disabled:opacity-50">Cancel</button>
                  </div>
                </form>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
