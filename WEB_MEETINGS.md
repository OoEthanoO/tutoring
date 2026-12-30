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
- The meeting's Chat button counts unread messages from other people while the
  chat panel is closed (`useChatUnread.ts`); automatic notices do not count.
- Chat: one channel per course. Outside a class it polls every 3 seconds; in a
  class the server nudges the room so it refreshes at once. There is no
  separate meeting chat. A member can write privately to the tutor and
  co-tutor; the row's `kind` is `private:<member id>`, and every read filters
  on it (`readableKinds`). Replies to one are always private. Management does
  not see them unless one is reported, and they do not count for the tutor
  read policy.

## Showing code and documents

On a half-width window, chat and exercises stack between the presentation and
call controls; on a wider window they dock beside the presentation. Only one
panel is shown at a time, and a started exercise editor keeps its draft while
the student briefly switches to chat.

The live and practice rooms request unscaled capture in Safari with
`resizeMode: { ideal: "none" }`. Once Safari starts the selected track, YanLearn
requests the pixel dimensions exposed by that source. If it only reports the
current size, YanLearn requests at least 3840×2160 as an ideal. It restores
the original constraints if the picture shrinks. Other browsers get a
3840×2160 ideal capture request at selection time.

To verify 2× scaling, start a new share in **Test your class room**. For a
whole 3840×2160 display that looks like 1920×1080, check for **Captured**
3840×2160 and then **Sent** 3840×2160. A single window or a selection of
windows can have different dimensions. Safari controls the available pixels.
The page never multiplies the reported size by the meeting window’s scale.

YanLearn requests text encoding, allows up to 16 Mb/s at 15 fps and prioritizes
resolution during congestion. The screen-share bitrate ceiling divides a 56 Mb/s
per-room budget across remote connections. With 16 receivers the ceiling is
3.5 Mb/s at 6 fps per viewer. These are upper bounds. Other rooms and cameras
also use the server uplink. The presenter sees the capture dimensions and,
when available, the actual outbound frame size. Students see the dimensions
their browsers decode. Network conditions and device limits can lower these values. Choose **Enlarge screen share**
to fill the meeting window. Use **Left window** or **Right window** to magnify a tiled pair or choose **150%**, **200%** or **Actual size** to read fine text. Actual size uses
one CSS pixel per decoded video pixel. Scroll the picture to pan. **Fit** resets the view. Escape returns to class.
The app only sees the sources the browser picker provides; if Safari combines
the VS Code and Docs windows into one video, their individual size still
depends on Safari. Rehearse at normal zoom using **Test your class room** on
two devices. If the combined view is too small, share one larger window at a
time rather than exposing a whole display.

### Pausing a share

**Pause sharing** (`sharePause.ts`) keeps the share published but swaps its live
track for a still of the last picture, marked "Paused", and mutes the share's
sound. The class, the recording and late joiners see the still. The media library
holds only the still while paused, so a reconnection cannot send the live screen.
**Resume sharing** puts the live track back without the browser's picker. Pausing
does not affect the microphone, camera, whiteboard or recording.

## Google Classroom code

Tutors and management can give a website course a Google Classroom code, in My
classes or at the top of the class room (`ClassroomCode.tsx`,
`api/courses/[courseId]/classroom-code`). Everyone in the class sees it there with
a copy button, within seconds of a change; saving it empty removes it. A pasted
invite link works too. It lives in `course_classroom_codes`, not on `courses`,
because anyone who has the code can join. Apply
`20261229120000_course_classroom_codes.sql` before deployment. Without it classes
run as before, but no code can be loaded or saved.

The class room also has the practice room's microphone level bar
(`meet/MicLevel.tsx`) beside Mute, for anyone who may speak. Next to it, in both
rooms, is the name of the microphone in use, seen only by its owner. It appears once
the microphone has been turned on, stays while muted, and follows a change of device.

## Practice room

`/meet/test` (linked from My classes and Help) lets anyone signed in try the class
room before a real class: whether the device reaches the media server, a microphone
level bar, "Record 5 seconds" (plays back what the microphone sends, echo cancellation
included), a test sound, the camera and screen sharing. Each account has its own room,
`practice_<userId>` (`practiceRoomName` in `meetRules.ts`), so nobody meets anyone else;
opening the page on a second device of the same account shows and plays the first, as
a class would. The pass (`issuePracticeToken`, `api/meet/test`) lasts an hour
and permits audio and video only. The resolution badge reports the decoded
video on the device viewing the share. The room closes a minute after the last
device leaves and holds at most four; there is no class attendance or recording.

**Class exercises** in the practice room starts a browser-local tutor/student
simulation. It works before connecting to media and does not publish into a real
lesson or store actual submissions or feedback on the server.

## Recording

Every website class is recorded, whatever `courses.recordings_enabled` says.
Recording starts 5 minutes before the class (`recordingIsDue` in
`meetRules.ts`), or when the first member of staff enters the main room if that
is later. Staff who are in earlier see "Recording starts at …" in the header, and
their page's state requests start it on time, also from a hidden tab.
`ensureRecording` starts a LiveKit **room composite egress**: the egress service opens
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

## What is installed

**Now on finprint-host (checked 2026-12-24):** task `Finprint YanLearn LiveKit`
runs the media server (signalling on 7880, media on TCP 7881 and UDP 7882).
The recorder and Redis are the containers `finprint-livekit-egress` and
`finprint-livekit-redis` in WSL `Ubuntu-24.04`. Task `Finprint YanLearn Media
Boot` refreshes their addresses at each start. The settings are in
`C:\Users\ethan\YanLaptop-migration-20261215\private-livekit`. The website uses
`wss://learn.ethanyanxu.com`, which Caddy passes to 7880.

## Earlier setup on YanLaptop (2026-11-28, no longer used)

The media server ran on YanLaptop (Windows, 24 cores, Ethernet), set up over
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
6. Recording: the header shows "Recording" from 5 minutes before the class; after the class the recording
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

