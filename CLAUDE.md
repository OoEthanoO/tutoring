# YanLearn (tutoring)

Free online tutoring platform (learn.ethanyanxu.com). Next.js App Router +
PostgreSQL/RLS + Discord bot integration. Hosted on native Windows
`YanLaptop` (192.168.18.254; it was `finprint-host` until 2026-11-28, and
older notes still say so) behind Caddy: **pushing to `master` deploys to production**
through the local `yanlearn-deploy` task (September 2026). Since 2026-10-20
the database is self-hosted there too: PostgreSQL 17 behind PostgREST,
still reached with `supabase-js` (hosted Supabase is no longer used). Apply
migrations with `ops\apply-migration.ps1` BEFORE pushing code that reads the
new schema (see "Database" in `SELF_HOSTING.md`). `vercel.json`
disables Vercel Git deployments. The local `yanlearn-reminders` task invokes
the class-reminders tick with a `CRON_SECRET` bearer; cron-job.org is disabled.
DNS is on Cloudflare, with a local updater for the home address. See
`SELF_HOSTING.md` for deployment, rollback, scheduler and DNS procedures.

## Commands

- Install: `npm ci --allow-remote=all` (the `xlsx` dependency is a remote
  tarball; plain `npm ci` fails when remote fetches are disabled).
- Build: `npm run build` (prebuild runs `scripts/generate-commits.js`, which
  creates `src/generated/commits.json` — typecheck fails until it exists).
- Typecheck: `./node_modules/.bin/tsc --noEmit`
- Lint: `./node_modules/.bin/eslint src`
- Tests: `npm test` (vitest; unit tests for pure logic — `src/lib/`
  (discordSync helpers, live-channel overwrites, roles, recorder CORS) and
  `recorder/src/windowmath.js` (window matching). No
  integration/UI tests).
- Local dev needs `.env.local` (database URL/keys, Discord bot token); without
  it the app cannot run against data. The database is loopback-only on
  finprint-host: tunnel to it (`ssh -N -L 3111:127.0.0.1:3111 finprint-host`)
  and set `SUPABASE_URL=http://127.0.0.1:3111`.
- Recorder app: `cd recorder && npm install && node scripts/fetch-ffmpeg.mjs &&
  npm run icons && npm run dev` (Node 20 + Rust stable; macOS also needs the
  Swift helper — see `RECORDER.md`).

## Architecture

- `src/app/api/**` — route handlers. Admin routes gate on
  `isFounder(resolveUserRole(...))` — the founder/CEO/COO trio — via
  `getRequestAuthContext`/`getRequestUser` + `getAdminClient` from
  `src/lib/authServer.ts`. Client admin components use the same `isFounder`
  gate; keep both sides trio-aligned (decided July 2026).
- `src/lib/discordSync.ts` — single owner of Discord guild state. Each run
  kicks human members not linked to a website account (unless listed in
  `approved_discord_accounts` or booked for a trial in `class_trials`), manages
  roles (base + per-course), channels,
  and nicknames. Aborts if the approved-accounts table is missing (by design).
  Every member's nickname is their YanLearn name at every rank (a second
  account takes its owner's); the server owner is skipped, since Discord never
  lets a bot rename them.
  Anything it does not manage is deleted, so removing a role or channel from
  this file is how you retire it. To rename a channel, pass its old name as
  `oldName` to `ensureFixedChannel` so it is renamed in place, keeping its
  history (the Founder/CEO/COO channel became #management that way in
  November 2026; the site finds it with `managementChannelName()`). The supplementary Social Media / Science
  Tutor / Math Tutor / Nonprofit Team / Development Team roles and channels
  were retired that way in September 2026 — do not re-add them. Only the
  Founder, CEO and COO may ping @everyone/@here: each run strips "Mention
  @everyone, @here, and All Roles" from every other role (shadows included),
  and YanBot's own posts never parse @everyone (`src/lib/discordMentions.ts`).
- `src/app/api/cron/class-reminders/route.ts` — cron tick (auth:
  `CRON_SECRET` bearer). Runs the Discord sync, sends email/Discord reminders,
  and creates/updates temporary live class voice channels under the "Live"
  category (tutor early access 15 min before start, students 5 min). Persists
  a sync health snapshot to `site_settings.discord_sync_status` (shown in
  Admin → Manage accounts → Admin Tools; sync failures do not send Discord
  notifications). Also records attendance from voice states and warns absent
  tutors/students — see `CLASS_PRESENCE_WARNINGS.md`; the timing rules are
  pure functions in `src/lib/tutorPresence.ts`. Tutors can open breakout
  rooms from My classes: extra voice channels in the Live category that copy
  the class channel's access (`discord_breakout_rooms`,
  `src/lib/breakoutRooms*.ts`, `api/classes/[classId]/breakout-rooms`). Being
  in any of a class's rooms counts as being in the class for attendance, tutor
  warnings, live-channel cleanup and the Recorder (`isInClassCall`); rooms are
  deleted with their class channel, and orphans are swept each tick.
- Teaching → Readme (`src/components/ReadmeMenu.tsx`, executives only) is
  the tutor handbook; it replaced the Discord #readme channel in October 2026
  (discordSync no longer manages that channel, so it is deleted — do not re-add it).
  It describes what the site, YanBot and Recorder actually do (reminder times,
  presence warnings, live channels, breakout rooms, Zen mode, exercises,
  recordings, trials, service hours), so update it with any tutor-facing change.
- `src/components/DashboardMenus.tsx` — home page tab router; admin panels
  live in `AdminUserManager.tsx` (Admin → Manage accounts). Admin Tools
  there includes "Course needs": the trio types courses nobody teaches yet,
  YanBot asks the tutors to send course requests in the executives channel
  (never the everyone channel; the obsolete Chief Executive role is never
  pinged), and the courses stay on a running list (`course_needs` table) that
  every executive sees in Course requests until the trio removes them. Adding is what announces — a
  course already on the list is not announced twice (`src/lib/courseNeeds.ts`,
  `api/course-needs`, `CourseNeedsList.tsx`).
- Trial guests: Admin → Manage accounts → Trial classes books one scheduled
  class by name and Discord ID, without a website account. `class_trials`
  and `classTrials.ts` grant member overwrites only from 5 minutes before to
  30 minutes after class, never tutor/course roles. Sync revokes expired
  access and disconnects guests only if they have no other access. Preserve
  trial rows after revocation/class deletion for permission cleanup. See
  `TRIAL_CLASSES.md`; apply its migration before deployment.
- Zen mode: tutors/co-tutors toggle a course's current and remaining classes
  in My classes (`courses.zen_mode_enabled`, `api/courses/[courseId]/zen-mode`).
  `zenModeServer.ts` applies voice restrictions and tracks only Zen-owned mutes;
  cron/guild sync retry and restore them. New/recovered/breakout channels must
  use `prepareZenVoice`. Preserve the mute ledger and restore only permission
  bits, never old channel access. See `ZEN_MODE.md` and its migration.
- Founder-taught courses ran on Schoolhouse rather than Discord; from
  2026-09-08 (Toronto) their classes use the same live voice channels,
  reminders and attendance as everyone else. The rule is per class, not per
  course, and lives in `classUsesDiscordVoiceSystem`
  (`src/lib/discordLiveChannels.ts`) — see `ZOOM_INTEGRATION.md`.
- `src/lib/roles.ts` — role model: student/executive tiers up to founder;
  `founderEmails` is hardcoded there. Junior Executive was retired in
  September 2026: an executive who owns or co-teaches no course holds the
  **Pending** Discord role instead of Executive — never both — unless the trio
  ticks "Executive without a course" (`app_users.pending_role_exempt`) in
  Manage accounts. The rule is `src/lib/executiveStanding.ts`; `discordSync`
  applies it and deletes the old Junior Executive guild role. An executive
  still Pending six calendar months after `tutor_promoted_at` is turned back
  into a student by the class-reminders cron (`src/lib/pendingExecutives.ts`,
  pure; `pendingExecutivesServer.ts`): never anyone exempt, teaching, above
  Executive, without a promotion date, or with a course request in review.
  They are emailed and #management is told. CEO Shadow is a
  seeded custom role at the Executive permission level: it grants no CEO or
  founder authority and sits alongside the member's Executive/Pending standing.
- `recorder/` — **YanLearn Recorder**, the Tauri 2 desktop app (macOS +
  Windows) tutors must run for every class from 2026-09-09; see `RECORDER.md`.
  Server side: `src/app/api/recorder/**` (bearer-token endpoints the app calls),
  `src/app/api/recordings/**` (student playback: token + range-proxy stream),
  `src/lib/recorderPolicy.ts` (phases / lock / compliance / 7-day expiry — pure,
  unit tested), `src/lib/recordings.ts` (access checks, playback tokens, expiry
  sweep). Recording is per course: `courses.recordings_enabled` (copied from
  the tick on the course request, changeable later by the trio in Manage
  courses). A course with it off is invisible to the recorder — the tick never
  claims its classes, the cron never warns its tutor, and the dashboard notice
  is hidden. Courses that existed before September 2026 were migrated to off. The class-reminders cron runs the expiry sweep and the "recorder not
  open" warning. Admin → Manage accounts → Recorders shows each tutor's
  recorder: connected or not (heartbeat within 90 s), what it is doing, and its
  version against the latest release (`api/admin/recorder-status`,
  `src/lib/recorderPresence.ts`). Recordings live in a private S3-compatible bucket (Cloudflare R2 /
  Backblaze B2 free tier — `src/lib/recordingStorage.ts`, env `RECORDINGS_S3_*`;
  Supabase Storage is deliberately not used) and are only reached through the
  stream endpoint (per-viewer token → 2-minute presigned URL). Release builds come from
  `.github/workflows/recorder-release.yml` on `recorder-v*` tags; installed apps
  then update themselves from that release's signed `latest.json`, but only
  while no class is armed, recording, or uploading (see "Automatic updates" in
  `RECORDER.md`). First-time installs use the public `/recorder` page, whose
  stable platform links resolve the recommended installer from the latest release.
  Tutors can record the whole display or only windows they tick, in which case
  only the focused shared window is recorded and anything else freezes the
  picture. A shared window is captured on its own — Windows.Graphics.Capture /
  ScreenCaptureKit, never a crop of the screen — so notifications and windows
  drawn over it stay out of the recording (`windowfeed.rs`,
  `recorder/wincapture/main.swift`); never add a crop fallback.
- Late notices (December 2026): a tutor who tells management about a cancelled
  class less than 24 hours before it gets a late notice, which the trio records
  in Manage accounts (`app_users.late_notice_count`, `last_late_notice_at`); the
  site cannot see when the tutor got in touch, so it is never automatic. The
  fifth becomes a strike (the usual executives-channel warning, worded for late
  notices) and the count starts again; `discordSync` resets the count after 3
  months without a new one, beside the strike decay. Not telling management at
  all is still a strike on its own. Rules: `src/lib/lateNotices.ts`; apply
  `20261202120000_late_notices.sql` before deployment.
- Paid courses (November 2026): a course with `courses.is_paid` has a fee
  the family pays straight to the tutor, not a SickKids donation; the site
  never handles the money. Only senior tutors (`app_users.senior_tutor`, a
  tick the trio sets in Manage accounts) may teach one, the tutor needs a
  payment note, the course's own tutor must mark each payment as received
  before an enrollment can be approved, and a paid course earns no service
  hours. Every rule is a pure function in `src/lib/paidCourses.ts`; enforce
  them server-side, never only in the interface. See `PAID_COURSES.md`; apply
  `20261120120000_paid_courses.sql` before deployment.
- Create course (November 2026): the trio can create a course directly,
  without a course request (Teaching → Course requests → Create course,
  `api/admin/courses`, `CourseDirectCreator.tsx`). The form is parsed by the
  pure `src/lib/newCourse.ts`; the route checks the tutors are executives and
  the paid-course rules, and the tutors are emailed and pinged in the
  executives channel unless management teaches it alone. Approving a request
  and creating directly write the course through the same
  `insertCourseWithClasses` (`src/lib/courseCreation.ts`), so keep any new
  course column in that one place.
- Post-course feedback (November 2026): when a course's last class ends,
  its students get one email (claimed in `courses.feedback_invited_at` by
  the class-reminders cron) and an optional form at the top of My
  enrollments for 30 days (`course_feedback`). Management sees responses with
  names (Admin → Course feedback); tutors see them without names, and only
  after the form closes (My courses). Rules are pure in
  `src/lib/courseFeedback.ts`. See `COURSE_FEEDBACK.md`; apply
  `20261122120000_course_feedback.sql` before deployment.
- Email (November 2026): every email goes through `deliverEmail` in
  `src/lib/mailer.ts` (nodemailer over SMTP; env `SMTP_USER`,
  `SMTP_PASSWORD`, `EMAIL_FROM`, `SMTP_HOST`, `SMTP_PORT`). Since 2026-11-26
  production sends through SMTP2GO's free plan as
  `learn@notifications.ethanyanxu.com` (Gmail-sent mail landed in Spam). It
  replaced the Resend API; never call an email API with `fetch` again. Each
  send is recorded in `email_log`, which Admin → Emails reads. SMTP2GO's free
  plan allows 1,000 emails a month and rejects everything after that,
  password resets included, so keep group emails in Bcc (`sendBccEmail`, at
  most 50 recipients a message) and avoid mass emails. See `EMAIL.md`;
  apply `20261124120000_email_log.sql` before deployment.
- Classes and chat on the website (November 2026): a course meets on
  Discord or on the website (`courses.meeting_method`; new courses get `web`
  only once the `LIVEKIT_*` settings exist, and the trio can switch a course
  in Manage courses). Website classes run on a self-hosted LiveKit media
  server: `/meet/<classId>`, rules in the pure `src/lib/meetRules.ts`
  (students may only send a microphone, nothing in Zen mode, never data, so
  the whiteboard is read-only for them), server work in `meetServer.ts`,
  routes in `api/meet/**`. Every website class is recorded by a LiveKit
  egress of `/meet/recording-view`, finished by `api/meet/webhook`. Each
  course has a chat channel on the site (`courseChat*.ts`, `api/chat/**`),
  which is also the only meeting chat. Anything that reasons about Discord
  voice must exclude website classes with `usesWebMeetings`. Discord is
  retired for students when no upcoming class uses it
  (`discordRetirement.ts`). See `WEB_MEETINGS.md`; apply
  `20261128120000_web_meetings_and_chat.sql` before deployment.
- Coming soon (November 2026): a course with no class dates, no tutor, or
  `courses.coming_soon` ticked by the trio in Manage courses is listed under
  "Coming soon" and nobody can enroll in it; the enroll route refuses it too,
  and `GET /api/courses` sends no fee, donation, donation link or payment
  note for it, so no view shows a price.
  The one rule is `isComingSoonCourse` in `src/lib/comingSoon.ts`, used by
  both the course list and `api/courses/[courseId]/enroll`. Apply
  `20261130120000_course_coming_soon.sql` before deployment.
- Unlisted (December 2026): a course with `courses.unlisted`, ticked by the
  trio in Manage courses, is left out of `GET /api/courses` for everyone but
  management, its tutor and co-tutor, and its enrolled students; the enroll
  route refuses it (management adds students in Manage enrollments), and the
  impact numbers skip it with its classes, enrollments and attendance. Made
  for the App Store review demo course. Rule: `src/lib/unlistedCourses.ts`;
  apply `20261201140000_course_unlisted.sql` before deployment.

- YanLearn app support (December 2026): the iOS/iPadOS app (`~/yanlearn-app`,
  separate repo) uses the site's own API with the `session` cookie; native
  requests have no Origin header, which `isAllowedRequestOrigin` accepts. For
  the App Store the site has chat reports (`course_chat_reports`, rules in
  `src/lib/chatReports.ts`, `api/chat/[courseId]/messages/[messageId]/report`,
  Report in `CourseChat.tsx`; management hears in #management and by email),
  self-service account deletion (`api/auth/delete-account`, password again;
  refused for management, while impersonating, and for tutors with classes
  to come; rules in `src/lib/accountDeletion.ts`) and a public `/privacy`
  page, which must stay true to what the site collects. Apply
  `20261201120000_chat_reports.sql` before deployment. Every chat message is
  also pushed to members' phones once an APNs key is configured
  (`push_devices`, `chat_blocks`, `src/lib/chatPush*.ts`, `src/lib/apns.ts`);
  see `PUSH_NOTIFICATIONS.md` and apply `20261201130000_push_notifications.sql`.

## Conventions

- Versions (December 2026): the website has a release number in
  `package.json` (`version`, semantic: MAJOR.MINOR.PATCH, started at 1.0.0),
  shown in the footer as "Version x.y.z", which opens the version history at
  `/updates` (the release notes, below). Since 1.0.5 no commit count is shown
  anywhere: `/commits` redirects to `/updates`, and the footer keeps polling
  `/api/commits` only to notice a new deploy and offer a reload. Raise it in the same push as any change people
  will notice: `npm run release:patch` for fixes, `release:minor` for new
  features, `release:major` for a big rework. Each runs `npm version`, which
  needs a clean working tree, commits "Release website x.y.z" and tags
  `web-vx.y.z` (the `web-` prefix keeps it apart from the Recorder's
  `recorder-v*` tags, which trigger its release workflow). Push with
  `git push --follow-tags`. The iOS app has its own version (`~/yanlearn-app`).
- Release notes and #updates (December 2026): YanBot posts each new version of
  the website or the app in Discord's #updates (#commits until then, renamed
  in place by `discordSync.ts`), with its notes from `src/data/releases.json`
  (newest first; `src/lib/releaseAnnouncements.ts`, run by the class-reminders
  cron). It no longer posts commits. Before `npm run release:*`, add the new
  website version's entry and commit it: npm's `version` step runs
  `scripts/check-release-notes.mjs`, which refuses a release without notes.
  When an app version goes live on the App Store, add an `"app"` entry and
  deploy. Write notes for tutors and families, one sentence each. A fresh
  channel gets only each product's newest version; after that every newer
  version is posted once, oldest first. `/updates` lists every version of both
  products from the same file; add `notes_zh` (Simplified Chinese) for it.
- Live lists: there is no push channel (no Supabase Realtime on the
  self-hosted database), so a list that must stay current polls with
  `useLiveRefresh` (`src/lib/useLiveRefresh.ts`: every 5 s while the tab is
  visible, at once on return, never overlapping). Pair it with
  `useChangeGuard` so a refresh that overlapped the viewer's own change can't
  put the old state back, and keep background refreshes quiet (no loading
  state, no clearing of messages). Used by My courses' payments to confirm
  and Manage enrollments.
- Migrations: `supabase/migrations/<timestamp>_<name>.sql`; every table gets
  `enable row level security` + a deny-all policy (access is service-role
  only). Apply them to the self-hosted database with
  `ops\apply-migration.ps1` over SSH BEFORE deploying code that references
  the new schema; it runs them as `yanlearn_owner`, so `service_role` gets the
  new objects automatically. Never apply them to the old Supabase project.
- The database URL is the runtime setting `SUPABASE_URL`, never
  `NEXT_PUBLIC_SUPABASE_URL`, which Next.js would bake into each build
  (`src/lib/databaseUrl.test.ts` enforces this).
- Reading a whole table: PostgREST truncates every response at `db-max-rows`
  (1000, as on Supabase), and a long `.in()` id list is rejected
  for URL length. Use `fetchAllRows` and `chunks` from
  `src/lib/supabasePaging.ts` (see `api/admin/users`).
- Feature/ops docs are root-level `*.md` files (e.g. `ZOOM_INTEGRATION.md`,
  `DISCORD_APPROVED_ACCOUNTS.md`).
- Root-level `*.js`/`*.mjs` scripts are ad-hoc DB utilities that read
  `.env.local` (service role) — not part of the app.
