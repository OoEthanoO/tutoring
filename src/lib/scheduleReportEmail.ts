import type { Notice, NoticeCounts, RecoveredChanges, ReportClass, ReportSlot, ScheduleReport } from "@/lib/scheduleReport";

/** The end-of-course report as an email to management (SCHEDULE_REPORTS.md). */

const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const noticeText: Record<Notice, string> = {
  early: "24 hours or more ahead",
  late: "less than 24 hours ahead",
  after_start: "after it was due to start",
};

export const noticeBreakdown = (counts: NoticeCounts): string => {
  const parts = [`${counts.early} with 24 hours' notice or more`, `${counts.late} with less than 24 hours' notice`];
  if (counts.afterStart > 0) parts.push(`${counts.afterStart} entered after the class was due to start`);
  return parts.join(", ");
};

const recoveredMoveText = (recovered: RecoveredChanges): string => {
  const total = recovered.moves.total + recovered.movesWithUnknownNotice;
  if (total === 0) return "0 moves";
  const unknown = recovered.movesWithUnknownNotice > 0 ? `, ${recovered.movesWithUnknownNotice} with unknown notice` : "";
  return `${plural(total, "move")} in ${plural(recovered.moveEdits, "edit")} (${noticeBreakdown(recovered.moves)}${unknown})`;
};

export type ScheduleReportEmailInput = {
  title: string;
  tutorNames: string[];
  report: ScheduleReport;
  /** Set when the course was already running when tracking began. */
  partialSince: string | null;
  recovered: RecoveredChanges | null;
  siteUrl: string;
  timeZone: string;
};

export const scheduleReportEmail = (input: ScheduleReportEmailInput): { subject: string; html: string } => {
  const { title, tutorNames, report, partialSince, recovered, siteUrl, timeZone } = input;
  const dateTime = (value: string) =>
    new Date(value).toLocaleString("en-US", {
      timeZone, weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
    });
  const day = (value: string) =>
    new Date(value).toLocaleDateString("en-US", { timeZone, month: "long", day: "numeric", year: "numeric" });
  const slotText = (slot: ReportSlot) => `${dateTime(slot.startsAt)} (${slot.minutes} min)`;

  const finalText = (lesson: ReportClass) => {
    if (!lesson.final) return "Cancelled";
    const planned = lesson.published ?? lesson.added;
    const same = planned && Date.parse(planned.startsAt) === Date.parse(lesson.final.startsAt) && planned.minutes === lesson.final.minutes;
    return same && lesson.published ? "As published" : slotText(lesson.final);
  };
  const steps = (lesson: ReportClass) => [
    ...(lesson.added ? [`Added ${dateTime(lesson.added.changedAt)}`] : []),
    ...lesson.steps.map((step) => {
      if (step.kind === "moved") return `Moved from ${dateTime(step.from)} to ${dateTime(step.to)}, entered ${dateTime(step.changedAt)}, ${noticeText[step.notice]}`;
      if (step.kind === "resized") return `Length changed from ${step.fromMinutes} to ${step.toMinutes} min, entered ${dateTime(step.changedAt)}`;
      return `Cancelled ${dateTime(step.changedAt)}, ${noticeText[step.notice]}`;
    }),
  ];

  const cell = 'style="border:1px solid #ddd;padding:6px 8px;text-align:left;vertical-align:top"';
  const rows = report.classes.map((lesson) => `<tr>
<td ${cell}>${lesson.number ?? "Added"}</td>
<td ${cell}>${lesson.published ? escapeHtml(slotText(lesson.published)) : "Not published"}</td>
<td ${cell}>${escapeHtml(finalText(lesson))}</td>
<td ${cell}>${steps(lesson).map((line) => escapeHtml(line)).join("<br/>") || "None"}</td>
</tr>`).join("\n");

  const summary = [
    `<strong>Classes:</strong> ${report.publishedCount} published, ${report.finalCount} on the final schedule.`,
    report.cancellations.total === 0
      ? "<strong>Cancelled:</strong> none."
      : `<strong>Cancelled:</strong> ${plural(report.cancellations.total, "class", "classes")} (${noticeBreakdown(report.cancellations)}).`,
    report.moves.total === 0
      ? "<strong>Moved:</strong> none."
      : `<strong>Moved:</strong> ${plural(report.moves.total, "move")} of ${plural(report.movedClassCount, "class", "classes")}, made in ${plural(report.moveEdits, "edit")} (${noticeBreakdown(report.moves)}).`,
    ...(report.addedCount > 0 ? [`<strong>Added later:</strong> ${plural(report.addedCount, "class", "classes")}.`] : []),
    ...(report.resizes > 0 ? [`<strong>Length changed:</strong> ${plural(report.resizes, "time")}.`] : []),
    `<strong>Ended up at a different time than published:</strong> ${plural(report.differentTimeCount, "class", "classes")}.`,
  ];

  const partialNote = partialSince
    ? `<p><strong>These counts are not complete.</strong> This course was already running when YanLearn began keeping schedule history on ${escapeHtml(day(partialSince))}. "Published" below means its schedule on that day, and changes made before then are not in the counts above.</p>`
    : "";
  const recoveredNote = recovered
    ? `<p><strong>Before that, from old update emails (${escapeHtml(day(recovered.from))} to ${escapeHtml(day(recovered.to))}):</strong> at least ${plural(recovered.cancellations.total, "cancellation")}${recovered.cancellations.total > 0 ? ` (${noticeBreakdown(recovered.cancellations)})` : ""} and ${recoveredMoveText(recovered)}. Emails do not hold every change, so the real numbers may be higher.</p>
<ul>${recovered.lines.map((line) => `<li>${escapeHtml(dateTime(line.at))}: ${escapeHtml(line.text)}</li>`).join("")}</ul>`
    : "";

  return {
    subject: `Schedule report: ${title}${tutorNames.length ? ` (${tutorNames.join(" and ")})` : ""}`,
    html: `<p><strong>${escapeHtml(title)}</strong>${tutorNames.length ? `, taught by ${escapeHtml(tutorNames.join(" and "))},` : ""} has ended. This is how its classes compared with the schedule it was published with.</p>
<ul>${summary.map((line) => `<li>${line}</li>`).join("")}</ul>
${partialNote}
${recoveredNote}
<table style="border-collapse:collapse;font-size:14px">
<tr><th ${cell}>Class</th><th ${cell}>Published</th><th ${cell}>Final schedule</th><th ${cell}>Changes</th></tr>
${rows}
</table>
<p>Notice is counted from when management entered the change on the website, not from when the tutor asked for it. Every move counts, even one that puts a class back, and one edit can move several classes. A class that was missed but never removed from the website still shows on the final schedule. Times are ${escapeHtml(timeZone)}.</p>
<p>The latest version is under <a href="${siteUrl}/?menu=schedule_reports">Admin, Schedule reports</a>. Only management can see it.</p>`,
  };
};
