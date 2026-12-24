# Chat push notifications (December 2026)

Every course chat message (automatic notices too, sent with no name) is pushed to the YanLearn app on the
phones and iPads of the course's tutor, co-tutor and enrolled students, except
the author and anyone who blocked the author. Management is not notified for
every course it can read. The app hides the banner while that chat is open,
groups notifications per course, and opens the chat when one is tapped.

- Rules and payload: `src/lib/chatPush.ts` (pure, tested).
- Sending: `src/lib/chatPushServer.ts`, called (fire and forget) by
  `postChatMessage` and `postSystemChatMessage` in `courseChatServer.ts`.
- Apple's service: `src/lib/apns.ts`, HTTP/2 with a token (.p8) key, no extra package.
- Devices: `push_devices`, registered by the app at `POST /api/push/devices`
  (`DELETE` on sign-out). Tokens Apple rejects as gone are deleted.
- Blocks: `chat_blocks`, `GET/POST/DELETE /api/chat/blocks`; the app hides
  blocked people's messages and the server sends no notifications for them.
- Migration: `supabase/migrations/20261201130000_push_notifications.sql`.

## Turning it on (once)

Nothing is sent until the server has an APNs key; until then
`isApnsConfigured()` is false and messages work exactly as before.

1. In the Apple Developer account that signs the app (team 29LT93G54W):
   Certificates, Identifiers & Profiles → Keys → **+** → name it
   "YanLearn push", tick **Apple Push Notifications service (APNs)**,
   Register, **Download** the `.p8` file (Apple lets you download it once)
   and note its Key ID.
2. Identifiers → `com.ethanyanxu.yanlearn` → tick **Push Notifications**
   (Xcode's automatic signing usually does this on the first device build).
3. On finprint-host, put the `.p8` file somewhere only the service account can
   read (for example `C:\ProgramData\YanLearn\secrets\apns.p8`) and add to the
   production environment file:

   ```
   APNS_KEY_ID=<the Key ID>
   APNS_TEAM_ID=29LT93G54W
   APNS_KEY_FILE=C:\ProgramData\YanLearn\secrets\apns.p8
   ```

   then redeploy (or restart the web task) so the server reads them.

One key works for both of Apple's services: builds run from Xcode register as
`sandbox`, TestFlight and App Store builds as `production`, and the server
sends each token to the right one.
