# Classes and chat on the website

November 2026. A course says where its classes meet in `courses.meeting_method`:
`discord` (the legacy method: voice channels, YanLearn Recorder) or `web` (the
site's own class room). Every course also has a chat channel on the site.

Status when this was written: the code is complete and unit tested, but **no
class has ever run on it**. No media server existed yet, so the class room, the
whiteboard between two devices, breakout moves, Zen mode on a live room and
recording have not been tried end to end. Do the checklist at the bottom before
moving a real course.

## What happens to which course

- Courses that exist when the migration runs stay on Discord.
- A course created afterwards gets `web` **only once the media server is
  configured** (`meetingMethodForNewCourse(webMeetingsConfigured())`, in
  `insertCourseWithClasses` and `POST /api/courses`). Until the `LIVEKIT_*`
  settings exist, new courses are still Discord courses.
- The trio can move a running course either way in Manage courses ("Classes
  meet on"). A course moved to the website keeps its Discord channel and
  role for a week (`courses.meeting_method_changed_at`,
  `inDiscordChannelGrace`): the next sync posts a notice in the channel
  saying where the class now meets and when the channel goes, and the sync
  after the week removes it with its history. Moving it back makes new ones.
- Discord is retired for students only when management has allowed it
  (Admin, Site Settings, "Allow Discord to be retired for students";
  `site_settings.discord_retirement_allowed`, off by default) and no upcoming
  class uses it (`src/lib/discordRetirement.ts`, `discordIsRetired`): website
  meetings are configured, at least one website course exists, and the count
  of upcoming Discord classes is a real zero. The cron then sets
  `site_settings.discord_retired_at`; from the next tick the sync removes
  students from the server (executives, approved accounts, booked trial
  guests and the owner stay) and the site stops offering Connect Discord to
  students. Turning the switch off clears the date. It is off until the
  YanLearn app exists: until then Discord is how students and tutors reach
  each other quickly.

## The pieces

| Piece | Where |
|---|---|
| Rules (who may enter when, who may send what, identities) | `src/lib/meetRules.ts` |
| Access, tokens, breakout rooms, whiteboard log, Zen, recording | `src/lib/meetServer.ts` |
| Media server settings and room names | `src/lib/meetConfig.ts` |
| "Something changed" messages into live rooms | `src/lib/meetNudge.ts` |
| Whiteboard as data (operation log, replay) | `src/lib/whiteboard.ts` |
| Routes | `src/app/api/meet/**` |
| Class room page, recording view | `src/app/meet/**`, `src/components/meet/**` |
| Course chat | `src/lib/courseChat*.ts`, `src/app/api/chat/**`, `src/components/chat/**` |
| Who someone is to a course | `src/lib/courseAccess.ts` |

The media server is LiveKit (open source, self-hosted). The site never carries
audio or video itself: it hands a browser a short-lived pass (a signed token)
into one room, and the pass says what that browser may send.

- **Staff** are the course's tutors, and management standing in. They may send a
  camera, a microphone, a screen share with its sound, and data (the
  whiteboard).
- **Students** may send a microphone only, and nothing at all in Zen mode. They
  can never send data, which is what makes the whiteboard read-only: the media
  server refuses it, whatever a modified page tries.
- A student is one connection (a second one replaces the first). Staff
  identities carry a device id, so a tutor can be on a computer and a tablet at
  once. "Second device" joins silent so the two do not echo.
- Zen mode for a website course does not touch Discord: the zen-mode route
  saves the flag and `applyWebZen` changes every connected student's permission
  on the media server, which also ends what they are sending.
- Breakout rooms are separate media rooms (`class_<id>_b<n>`). The server
  decides which room a student's pass is for; moving a student removes them
  from the old room and their page rejoins the right one. Closing the rooms
  deletes them on the media server, which sends everyone back to the main room.
- The whiteboard is a log (`meeting_whiteboard_ops`). A tutor's device shows a
  stroke, sends it to the room directly, and saves it; anyone joining late, and
  the recording, replay the saved log.
- Discreet visits (November 2026): management can tick "Join discreetly" in
  the lobby. The pass is LiveKit-hidden (no one else's participant list shows
  it) and listen-only: no microphone, camera, screen or data, so it can't
  draw or speak (`discreetPermissions` in `meetRules.ts`; only
  `canJoinDiscreetly("management")`). It never starts the recording, neither
  when joining nor from the page's state requests (`?discreet=1`), and
  management never counts as attendance. A chat message would still show the
  sender's name. The tutor handbook says management may observe any class.
- Attendance: asking for a pass or the room's state writes `class_attendance`
  (`source = 'web'`, no Discord id). Management visiting is not attendance.
- Chat: one channel per course. Outside a class it polls every 3 seconds; in a
  class the server nudges the room so it refreshes at once. There is no
  separate meeting chat.

## Showing code and documents

On a half-width window, chat and exercises stack between the presentation and
call controls; on a wider window they dock beside the presentation. Only one
panel is shown at a time, and a started exercise editor keeps its draft while
the student briefly switches to chat.

The live and practice rooms ask Safari for its native capture size rather than
setting a size constraint. Other browsers get a 2560×1440 ideal capture request.
The stream targets up to 6 Mb/s at 15 fps and prioritizes resolution over frame
rate so code and document text stay legible. Choose **Enlarge screen share**
to fill the meeting window, then press Escape or **Back to class view**.
The app only sees the sources the browser picker provides; if Safari combines
the VS Code and Docs windows into one video, their individual size still
depends on Safari. Rehearse at normal zoom using **Test your class room** on
two devices. If the combined view is too small, share one larger window at a
time rather than exposing a whole display.

## Practice room

`/meet/test` (linked from My classes and Help) lets anyone signed in try the class
room before a real class: whether the device reaches the media server, a microphone
level bar, "Record 5 seconds" (plays back what the microphone sends, echo cancellation
included), a test sound, the camera and screen sharing. Each account has its own room,
`practice_<userId>` (`practiceRoomName` in `meetRules.ts`), so nobody meets anyone else;
opening the page on a second device of the same account shows and plays the first, as
a class would. The pass (`issuePracticeToken`, `api/meet/test`) lasts an hour
and permits annotation data in this account-only room. For two-device rehearsal,
join on the Mac normally; on the second device, select the silent annotation
option before joining. That companion can view and draw but cannot publish
microphone, camera or screen media. The resolution badge reports the decoded
video on the device viewing the share. The room closes a minute after the last
device leaves and holds at most four; there is no class attendance or recording.

**Class exercises** in the practice room starts a browser-local tutor/student
simulation. It works before connecting to media and does not publish into a real
lesson or store actual submissions or feedback on the server.

## Recording

Every website class is recorded, whatever `courses.recordings_enabled` says.
When the first member of staff enters the main room, `ensureRecording` starts a
LiveKit **room composite egress**: the egress service opens
`/meet/recording-view` in its own Chrome (the same stage the class sees, with
no controls), records it, and uploads an MP4 to the existing recordings bucket
(`RECORDINGS_S3_*`). When the job ends LiveKit calls `/api/meet/webhook`, the
`class_recordings` row becomes `ready`, the usual 7-day expiry starts, and
YanBot posts in the course chat. Students watch it where they watch Recorder
recordings today.

Not recorded: breakout rooms. A class whose egress fails carries on; staff see
"Not recording yet" in the room's header, and the next member of staff to enter
the main room starts another job.

## Setting up the media server

Planned host: the second computer (24 cores, on Ethernet). It can run the media
server alone at first; the website can stay on finprint-host.

1. **LiveKit server** (has a native Windows build; one process).
   - Public name, for example `meet.ethanyanxu.com`, proxied by Caddy to the
     server's port 7880 (WebSocket) so browsers can use `wss://`.
   - Router: forward the media ports to that computer. With LiveKit's defaults
     that is TCP 7881 and one UDP port (7882) or a UDP range, as its
     configuration says. Check the current LiveKit self-hosting page for the
     exact keys before opening ports; this file was written from memory of
     them.
   - `webhook.urls: [https://learn.ethanyanxu.com/api/meet/webhook]` with
     `webhook.api_key` set to the same API key.
2. **Redis**, on the same computer. Egress and the server talk through it.
3. **Egress** needs Docker (so WSL 2 or Docker Desktop on Windows): the
   `livekit/egress` image, with the same API key, secret and Redis address.
   LiveKit's guidance is at least 4 CPUs and 4 GB per instance, and **one
   instance records one room at a time**, so run as many instances as classes
   can overlap (four has been the all-time peak).
4. **Website settings** (`secrets\production.json`):
   - `LIVEKIT_URL` = `wss://meet.ethanyanxu.com`
   - `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`
   - `LIVEKIT_API_URL` only if the website should reach the server by another
     address than the public one.
   - `NEXT_PUBLIC_SITE_URL` and `RECORDINGS_S3_*` are already there; recording
     needs both.
5. Apply `supabase/migrations/20261128120000_web_meetings_and_chat.sql`
   **before** deploying this code: several existing queries now read
   `courses.meeting_method`.

The egress container must be able to open `https://learn.ethanyanxu.com` (for
the recording view) and reach the bucket.

## What is installed (YanLaptop, 2026-11-28)

The media server runs on YanLaptop (Windows, 24 cores, Ethernet), set up over
SSH. Everything is under `C:\ProgramData\YanLearnMeet` (Administrators and
SYSTEM only): `bin\livekit-server.exe` (1.13.11, checksum verified),
`livekit.yaml`, `keys.json` (the API key and secret, generated there), `logs`.

- Task `yanlearn-livekit` (SYSTEM, at startup) runs the LiveKit server
  natively: signalling on 7880, media on TCP 7881 and UDP 7882, with
  `use_external_ip` and `advertise_internal_ip`, so devices at home and the
  recorder use the local address and everyone else the public one.
- Task `yanlearn-wsl` (at startup, as ethan) keeps the WSL Ubuntu running;
  without it Windows stops the distribution when nobody is logged in to it.
- Inside WSL (default NAT networking; mirrored networking was tried and the
  recorder could not reach LiveKit's media ports): Docker Engine, a `redis`
  container bound to loopback, and `egress1` (`livekit/egress:v1.15.0`), both
  `--restart unless-stopped`. `/opt/egress/start.sh` (systemd unit
  `egress-host`) rewrites the recorder's `ws_url` to the Windows side's
  gateway address at each boot.
- Firewall rules: `yanlearn-livekit-tcp` (7881), `yanlearn-livekit-udp` (7882),
  `yanlearn-livekit-wsl` (7880 from the WSL subnet only), `sshd-all` (22).

Checked: the API answers with the keys; the recorder joins a room. Not
checked: a recording with real audio and video, anything from outside the
house, a restart of the laptop.

Done since: YanLaptop's Ethernet adapter has the fixed address 192.168.18.254
(set on the laptop itself, outside the router's automatic range, because the
router's reservation page is locked), and the router forwards TCP 7881 and
UDP 7882 to it.

Still to do: the public `wss://` name (Caddy on
finprint-host can proxy it to YanLaptop's 7880, which needs one more firewall
rule); the `LIVEKIT_*` settings in the website's production secrets; then the
migration and the deploy.

## Before the first real class

With a test course set to "Website" and two or three accounts:

1. Tutor and student can enter at the right times; a non-enrolled account
   cannot.
2. Student: microphone works; no camera, screen share or pen is offered.
   Turning Zen mode on mutes the student mid-sentence and off gives it back.
3. Tutor: camera, screen share with sound (Chrome offers tab or system audio;
   Safari and Firefox may share no sound), whiteboard.
4. Tutor on a second device with "second device" ticked: no echo; strokes drawn
   on the tablet appear on the computer and for the student as they are
   written; a student who joins late sees the whole board.
5. Breakout rooms: open, split, move one student, visit a room, close.
6. Recording: the header shows "Recording"; after the class the recording
   appears in My enrollments and plays, with the board and the screen share in
   it; the chat gets YanBot's notice.
7. Attendance shows the student as present.
8. Chat: post, reply, edit, delete; a second account sees it within seconds.

## Known gaps

- Trial guests have no website account, so trials are refused for website
  classes.
- Staff reminders (executives channel, management pings) still go to Discord
  for website classes.
- A website course has no Discord channel or role (`courseHasDiscordChannel`
  in `discordSync.ts`); its chat is the website's.
- Chat has no attachments, reactions, pins or mentions, and no notifications
  beyond the unread dot.
- `HelpMenu`, `HomeMenu` and the public pages still describe classes as being on
  Discord.

## Annotating a shared screen

While sharing a window from the computer, open the same meeting on the second
device under the tutor account and choose **This is my second device** to keep it
silent. Optionally enlarge the shared view, then choose **Annotate share** and
draw with a finger, pen, or mouse. **Done annotating** stops drawing without
hiding the existing marks. Use **Clear share ink** to remove them for everyone.

Marks are live overlays scoped to the shared video, not the whiteboard or its
saved pages. They are visible to students while the share is active and to the
recording viewer when it receives them live. Ending the share clears that
annotation session. Test with a real Safari Mac and a second device before
class: verify the same mark stays in place at different window widths, then
stop and re-share to confirm the previous marks no longer appear.
