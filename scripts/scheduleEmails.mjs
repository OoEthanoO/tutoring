// Reads class changes out of the "Course Updated" emails the site sent before
// it kept schedule history (SCHEDULE_REPORTS.md). Pure; the script that uses
// it is recover-schedule-changes.mjs.

const HOUR_MS = 60 * 60 * 1000;
const QUIET_MS = 20 * 60 * 1000; // scheduleQuietPeriodMs in courseScheduleDigest.ts

const unescapeHtml = (value) =>
  value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");

const torontoOffsetMs = (ms) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Toronto", hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
      hour: "numeric", minute: "numeric", second: "numeric",
    }).formatToParts(new Date(ms)).map((part) => [part.type, part.value])
  );
  return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second) - Math.floor(ms / 1000) * 1000;
};

/** "1/6/2027, 5:00 PM" in Toronto, as the emails write it, to epoch ms (NaN when it is not one). */
export const parseTorontoTime = (text) => {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4}),\s*(\d{1,2}):(\d{2})\s*([AP])M$/.exec(String(text).trim());
  if (!match) return Number.NaN;
  const [, month, day, year, hour, minute, half] = match;
  const local = Date.UTC(+year, +month - 1, +day, (+hour % 12) + (half === "P" ? 12 : 0), +minute);
  // Twice, so a time near a clock change uses its own offset.
  const guess = local - torontoOffsetMs(local);
  return local - torontoOffsetMs(guess);
};

const TIME = String.raw`(\d{1,2}\/\d{1,2}\/\d{4},\s*\d{1,2}:\d{2}\s*[AP]M)`;
const MOVED = new RegExp(`was moved from ${TIME} to ${TIME}\\.$`);
const REMOVED = new RegExp(`scheduled for ${TIME} was removed\\.$`);
const ADDED = new RegExp(`was added on ${TIME}\\.$`);
const SHIFTED = /^(\d+) additional class(?:es)? in the schedule (?:was|were) shifted\.$/;

/** The schedule changes one email reports, or null when it reports none. */
export const parseUpdateEmail = (html, sentAt) => {
  const lines = [...String(html ?? "").matchAll(/<li>([\s\S]*?)<\/li>/g)].map((match) => unescapeHtml(match[1]).trim());
  const edit = { at: sentAt, moves: [], removals: [], added: 0, shifted: 0, lines: [] };
  for (const line of lines) {
    const moved = MOVED.exec(line), removed = REMOVED.exec(line), shifted = SHIFTED.exec(line);
    if (moved) edit.moves.push({ from: parseTorontoTime(moved[1]), to: parseTorontoTime(moved[2]) });
    else if (removed) edit.removals.push({ from: parseTorontoTime(removed[1]) });
    else if (ADDED.test(line)) edit.added += 1;
    else if (shifted) edit.shifted = Number(shifted[1]);
    else continue;
    edit.lines.push(line);
  }
  // "Shifted" alone follows a change of length, which moves no class.
  if (edit.moves.length === 0 && edit.shifted > 0) {
    edit.shifted = 0;
    edit.lines = edit.lines.filter((line) => !SHIFTED.test(line));
  }
  return edit.lines.length > 0 ? edit : null;
};

const noCounts = () => ({ total: 0, early: 0, late: 0, afterStart: 0 });
const count = (counts, startMs, changedMs) => {
  counts.total += 1;
  const ahead = startMs - changedMs;
  if (ahead < 0) counts.afterStart += 1;
  else if (ahead >= 24 * HOUR_MS) counts.early += 1;
  else counts.late += 1;
};

/**
 * Leaves out the edits that were still setting the course up: like
 * publishedChangeIdFor, everything until the schedule first stayed the same
 * for 20 minutes after the course was created.
 */
export const afterSetup = (edits, createdAtMs) => {
  const ordered = [...edits].sort((left, right) => Date.parse(left.at) - Date.parse(right.at));
  let last = createdAtMs;
  while (ordered.length && Date.parse(ordered[0].at) - last < QUIET_MS) last = Date.parse(ordered.shift().at);
  return ordered;
};

/** The totals, in the shape parseRecoveredChanges (src/lib/scheduleReport.ts) reads. */
export const summarizeRecovered = (edits, from, to) => {
  const result = {
    from, to, moves: noCounts(), moveEdits: 0, movesWithUnknownNotice: 0, cancellations: noCounts(), addedCount: 0, lines: [],
  };
  for (const edit of edits) {
    const at = Date.parse(edit.at);
    for (const move of edit.moves) count(result.moves, Math.min(move.from, move.to), at);
    for (const removal of edit.removals) count(result.cancellations, removal.from, at);
    if (edit.moves.length) result.moveEdits += 1;
    result.movesWithUnknownNotice += edit.shifted;
    result.addedCount += edit.added;
    for (const text of edit.lines) result.lines.push({ at: edit.at, text });
  }
  return result;
};

/**
 * Which course an email is about. It names only the title and went to the
 * course's tutors, so both must match, at a time the course existed. Returns
 * every course that fits: more than one means it cannot be told.
 */
export const coursesForEmail = (email, courses) => {
  const title = String(email.subject ?? "").replace(/^Course Updated: /, "");
  const at = Date.parse(email.created_at);
  const recipients = new Set([...(email.bcc_addresses ?? []), ...(email.to_addresses ?? [])].map((item) => item.toLowerCase()));
  return courses.filter((course) =>
    String(course.title ?? "your course") === title &&
    Date.parse(course.created_at) <= at &&
    course.tutorEmails.some((address) => recipients.has(address.toLowerCase())));
};
