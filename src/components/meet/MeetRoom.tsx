"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import ExercisePanel from "./ExercisePanel";
import { Room, RoomEvent } from "livekit-client";
import CourseChat from "@/components/chat/CourseChat";
import { lazy, Suspense } from "react";
const MeetingExercises = lazy(() => import("@/components/MeetingExercises"));
import { isSafari, screenShareCaptureOptions, screenSharePublishOptions } from "@/components/meet/screenShare";
import { RoomAudio, Stage, useRoomMedia } from "@/components/meet/roomMedia";
import { useSharePause } from "@/components/meet/sharePause";
import { useBoard } from "@/components/meet/useBoard";
import { useChatUnread } from "@/components/meet/useChatUnread";
import { unreadLabel } from "@/lib/courseChat";
import { useLiveRefresh } from "@/lib/useLiveRefresh";
import { nudgeTopic } from "@/lib/meetRules";
import { boardColours, boardWidths, maxBoardPages } from "@/lib/whiteboard";
import { maxBreakoutRooms } from "@/lib/breakoutRooms";
import { useI18n } from "@/lib/i18n/I18nProvider";
import CameraButton from "@/components/meet/CameraButton";
import MicLevel from "@/components/meet/MicLevel";
import ClassroomCode from "@/components/ClassroomCode";

/**
 * A class that meets on the website. Everyone hears the class, sees what the
 * tutor shares and reads the course chat beside it. Only staff get a camera,
 * screen share, the whiteboard pen and the breakout rooms; a student gets a
 * microphone, unless the course is in Zen mode. The server decides all of
 * that when it hands out the pass into the room, so nothing here is a rule,
 * only what is offered on screen.
 *
 * A tutor can open the class on a second device (a tablet for the board) with
 * "second device" ticked: it joins silent, so the two devices do not echo.
 */

type Student = { userId: string; name: string; assigned: number | null; connectedIn: string | null };

type Info = {
  window: "early" | "open" | "closed";
  opensAt?: string;
  classId: string;
  courseId: string;
  courseTitle: string;
  classTitle: string;
  startsAt: string;
  staff: boolean;
  /** "tutor", "management" or "student": management may join discreetly. */
  role?: string;
  zen?: boolean;
  roomKey?: string;
  rooms?: number[];
  recording?: boolean;
  /** When recording will start, while that is still ahead. */
  recordingStartsAt?: string | null;
  students?: Student[];
  currentExerciseId?: string | null;
  classroomCode?: string | null;
};

type Status = "idle" | "connecting" | "connected" | "reconnecting";

const decoder = new TextDecoder();
type T = ReturnType<typeof useI18n>["t"];
const roomLabel = (key: string, t: T) => (key === "main" ? t("Main room") : t("Room {number}", { number: key.slice(1) }));
const clock = (iso: string, locale: string) =>
  new Date(iso).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
const newDeviceId = () => Math.random().toString(36).slice(2, 10).padEnd(8, "0");

const button =
  "rounded-lg px-2 py-2 text-xs sm:text-sm lg:px-3 font-medium transition disabled:cursor-not-allowed disabled:opacity-50";
const idle = `${button} bg-neutral-800 text-neutral-100 hover:bg-neutral-700`;
const active = `${button} bg-emerald-600 text-white hover:bg-emerald-500`;
const danger = `${button} bg-red-600 text-white hover:bg-red-500`;

export default function MeetRoom({ classId }: { classId: string }) {
  const { t, locale } = useI18n();
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [joined, setJoined] = useState(false);
  const [companion, setCompanion] = useState(false);
  // Management only: hidden from everyone else and listen-only (meetRules.ts).
  const [discreet, setDiscreet] = useState(false);
  const [room, setRoom] = useState<Room | null>(null);
  const [roomKey, setRoomKey] = useState("main");
  const [status, setStatus] = useState<Status>("idle");
  const [boardSignal, setBoardSignal] = useState(0);
  const [panel, setPanel] = useState<"chat" | "people" | "rooms" | "exercises" | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [exercisesVisited, setExercisesVisited] = useState(false);
  const [exerciseUnread, setExerciseUnread] = useState(false);
  const panelRef = useRef<typeof panel>(null);
  const seenExerciseIds = useRef(new Set<string>());
  const [tool, setTool] = useState<"pen" | "eraser">("pen");
  // Full board, on this device only: everything but the board and its pen bar is hidden.
  const [boardMax, setBoardMax] = useState(false);
  const [colour, setColour] = useState<string>(boardColours[0]);
  const [width, setWidth] = useState<number>(boardWidths[1]);
  const [roomCount, setRoomCount] = useState(2);
  const [busy, setBusy] = useState(false);
  const [deviceId] = useState(newDeviceId);

  const roomRef = useRef<Room | null>(null);
  const wantedRoom = useRef("main");
  const connecting = useRef(false);
  const leaving = useRef(false);
  const joinedRef = useRef(false);
  const companionRef = useRef(false);
  const discreetRef = useRef(false);
  const connectRef = useRef<() => Promise<void>>(async () => undefined);
  const refreshRef = useRef<() => Promise<void>>(async () => undefined);
  const courseIdRef = useRef("");

  const base = `/api/meet/${classId}`;

  const connect = useCallback(async () => {
    if (connecting.current) return;
    connecting.current = true;
    setStatus(roomRef.current ? "reconnecting" : "connecting");
    try {
      const response = await fetch(`${base}/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ device: deviceId, room: wantedRoom.current, discreet: discreetRef.current }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.error || "Could not join the class.");
        if (response.status === 410 || response.status === 403 || response.status === 404) {
          joinedRef.current = false;
          setJoined(false);
          setStatus("idle");
          void refreshRef.current();
          return;
        }
        throw new Error("retry");
      }
      const previous = roomRef.current;
      roomRef.current = null;
      if (previous) {
        previous.removeAllListeners();
        await previous.disconnect();
      }
      const next = new Room({
        // Ask for as many pixels as the picture really covers, on high-density screens too.
        adaptiveStream: { pixelDensity: "screen" },
        dynacast: true,
      });
      next.on(RoomEvent.DataReceived, (payload, _participant, _kind, topic) => {
        if (topic !== nudgeTopic) return;
        try {
          const kind = (JSON.parse(decoder.decode(payload)) as { t?: string }).t;
          if (kind === "chat") {
            window.dispatchEvent(new CustomEvent("yl-chat-refresh", { detail: { courseId: courseIdRef.current } }));
          } else if (kind === "state") {
            void refreshRef.current();
          } else if (kind === "board") {
            setBoardSignal((value) => value + 1);
          }
        } catch {
          // Not a nudge.
        }
      });
      next.on(RoomEvent.Disconnected, () => {
        // Taken out of the room (moved to another one, or the room closed) or the connection dropped: ask where to be.
        if (roomRef.current !== next || leaving.current) return;
        setStatus("reconnecting");
        window.setTimeout(() => void connectRef.current(), 800);
      });
      await next.connect(data.url, data.token);
      roomRef.current = next;
      wantedRoom.current = data.roomKey;
      setRoom(next);
      setRoomKey(data.roomKey);
      setStatus("connected");
      setError("");
      if (!companionRef.current) await next.startAudio().catch(() => undefined);
    } catch {
      setError((current) => current || "Could not reach the class room. Trying again…");
      if (joinedRef.current && !leaving.current) window.setTimeout(() => void connectRef.current(), 3000);
    } finally {
      connecting.current = false;
    }
  }, [base, deviceId]);

  const refresh = useCallback(async () => {
    const discreetParam = discreetRef.current && joinedRef.current ? "&discreet=1" : "";
    const response = await fetch(`${base}/state?room=${encodeURIComponent(wantedRoom.current)}${discreetParam}`, { cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      setError(data.error || "Could not load the class.");
      return;
    }
    setInfo(data as Info);
    if (!joinedRef.current) return;
    if (data.window === "closed") {
      leaving.current = true;
      joinedRef.current = false;
      setJoined(false);
      void roomRef.current?.disconnect();
      return;
    }
    const exerciseId = (data as Info).currentExerciseId;
    if (data.window === "open" && !data.staff && exerciseId && !seenExerciseIds.current.has(exerciseId)) {
      seenExerciseIds.current.add(exerciseId);
      if (panelRef.current === null) {
        setExerciseUnread(false);
        setExercisesVisited(true);
        setPanel("exercises");
      } else if (panelRef.current !== "exercises") {
        setExerciseUnread(true);
      }
    }
    // Moved to another room (or the room this device was in has closed).
    if (data.roomKey && data.roomKey !== wantedRoom.current && !connecting.current) {
      wantedRoom.current = data.roomKey;
      void connectRef.current();
    }
  }, [base]);

  useEffect(() => {
    connectRef.current = connect;
    refreshRef.current = refresh;
    panelRef.current = panel;
    companionRef.current = companion;
    discreetRef.current = discreet;
    courseIdRef.current = info?.courseId ?? "";
  });

  useEffect(() => {
    void refreshRef.current();
    return () => {
      leaving.current = true;
      void roomRef.current?.disconnect();
    };
  }, []);

  const chatUnread = useChatUnread(joined ? info?.courseId ?? "" : "", panel === "chat");
  useLiveRefresh(refresh, { intervalMs: joined ? 3000 : 15000 });

  // useLiveRefresh rests while the tab is hidden, but the server starts the recording when a
  // tutor's page asks for the state. A tutor waiting for the class in another tab must not
  // delay it, so their page keeps asking until the recording is on.
  const awaitingRecording = joined && info?.staff === true && !discreet && info.recording !== true;
  useEffect(() => {
    if (!awaitingRecording) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "hidden") void refreshRef.current().catch(() => undefined);
    }, 15000);
    return () => window.clearInterval(timer);
  }, [awaitingRecording]);

  const media = useRoomMedia(room);
  const share = useSharePause(room, t("Paused"));
  // A discreet visit watches and listens only: no staff controls, even for management.
  const staff = info?.staff === true && !discreet;
  const board = useBoard({
    room,
    loadUrl: joined && status !== "idle" ? `${base}/board?room=${roomKey}` : null,
    saveUrl: staff ? `${base}/board` : null,
    roomKey,
    refreshSignal: boardSignal,
  });

  const boardIsOpen = board.state.isOpen;
  // A second device is there for the board, so it shows the board full the moment it opens.
  // Nobody's full board outlives the board itself (it can be closed from another device).
  useEffect(() => {
    if (!boardIsOpen) setBoardMax(false);
    else if (companion) setBoardMax(true);
  }, [boardIsOpen, companion]);
  useEffect(() => {
    if (!boardMax) leaveFullscreen();
  }, [boardMax]);

  const toggleBoardMax = () => {
    if (boardMax) {
      setBoardMax(false);
      return;
    }
    setBoardMax(true);
    // Also hide the browser's own bars where the device allows it (not on iPhone); the layout works either way.
    enterFullscreen();
  };

  const join = () => {
    leaving.current = false;
    joinedRef.current = true;
    companionRef.current = companion;
    setJoined(true);
    setPanel(!companion && info?.staff && window.matchMedia("(min-width: 64rem)").matches ? "chat" : null);
    void connect();
  };

  const leave = () => {
    leaving.current = true;
    joinedRef.current = false;
    setJoined(false);
    setStatus("idle");
    const current = roomRef.current;
    roomRef.current = null;
    setRoom(null);
    void current?.disconnect();
  };

  const local = room?.localParticipant ?? null;
  const canSpeak = local?.permissions?.canPublish !== false && !companion;

  const attempt = async (action: () => Promise<unknown>, failure: string) => {
    setNotice("");
    try {
      await action();
    } catch (problem) {
      // The browser's own reason, so "it did not start" can be told apart: refused by the
      // person or a saved site setting, refused by the computer's privacy settings, or a fault.
      const name = problem instanceof Error ? problem.name : "";
      if (name === "NotAllowedError") {
        // Safari holds a "Never for this website" answer until it is restarted, while its
        // settings show nothing saved (seen on 2026-11-28), so its users get that advice.
        setNotice(
          isSafari()
            ? t(
                "{failure} Safari refused it for this site. If you chose “Never for this website”, quit Safari completely (Cmd+Q), reopen it and join again; Safari’s settings will not show the refusal.",
                { failure }
              )
            : t(
                "{failure} The browser refused it for this site. Allow it in the browser's settings for learn.ethanyanxu.com (and, on a Mac, in System Settings → Privacy & Security), then reload this page.",
                { failure }
              )
        );
      } else if (name === "AbortError") {
        setNotice("");
      } else {
        setNotice(name ? `${failure} (${name})` : failure);
      }
    }
  };

  const toggleMic = () =>
    local &&
    attempt(
      () => local.setMicrophoneEnabled(!local.isMicrophoneEnabled),
      t("Your microphone could not be turned on. Check that this site may use it.")
    );
  const toggleCamera = () =>
    local &&
    attempt(
      () => local.setCameraEnabled(!local.isCameraEnabled),
      t("Your camera could not be turned on. Check that this site may use it.")
    );
  const toggleScreen = () =>
    local &&
    attempt(
      () => local.setScreenShareEnabled(
        !local.isScreenShareEnabled,
        screenShareCaptureOptions(navigator.userAgent),
        screenSharePublishOptions(room?.remoteParticipants.size ?? 0),
      ),
      t("Screen sharing did not start.")
    );
  const togglePause = () =>
    attempt(share.toggle, share.paused ? t("Sharing did not resume.") : t("Sharing could not be paused. The class can still see your screen."));

  const post = async (path: string, body: unknown, failure: string) => {
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || failure);
      return data;
    } catch (problem) {
      setNotice(problem instanceof Error ? problem.message : failure);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const breakout = async (body: Record<string, unknown>) => {
    const data = await post(`${base}/breakout`, { ...body, room: wantedRoom.current }, t("Breakout rooms did not answer."));
    if (data) setInfo((current) => (current ? { ...current, ...data } : current));
  };

  const toggleZen = async () => {
    if (!info) return;
    const data = await post(`/api/courses/${info.courseId}/zen-mode`, { enabled: !info.zen }, t("Could not change Zen mode."));
    if (data) setInfo((current) => (current ? { ...current, zen: data.enabled } : current));
  };

  const visit = (key: string) => {
    if (key === wantedRoom.current) return;
    wantedRoom.current = key;
    void connect();
  };

  // --- Before and after the class -----------------------------------------------

  if (!info) {
    return (
      <Shell>
        <p className="text-sm text-neutral-300">{error ? t(error) : t("Loading your class…")}</p>
        {error ? <HomeLink /> : null}
      </Shell>
    );
  }

  if (!joined) {
    return (
      <Shell>
        <p className="text-sm text-neutral-400">{info.courseTitle}</p>
        <h1 className="text-2xl font-semibold text-white">{info.classTitle}</h1>
        {info.window === "early" ? (
          <p className="text-sm text-neutral-300">
            {t("Class starts at {start}. The room opens for you at {opens}; this page will let you in then.", {
              start: clock(info.startsAt, locale),
              opens: clock(info.opensAt ?? info.startsAt, locale),
            })}
          </p>
        ) : info.window === "closed" ? (
          <p className="text-sm text-neutral-300">
            {t("This class has ended. Its recording will appear in My enrollments.")}
          </p>
        ) : (
          <>
            <p className="text-sm text-neutral-300">
              {info.staff
                ? t("You can share your screen, turn on your camera and write on the whiteboard. The class is recorded.")
                : info.zen
                  ? t(
                      "This class is in Zen mode: you will hear and see the class, and your microphone stays off. Use the chat to ask questions. The class is recorded."
                    )
                  : t("You will hear and see the class and can turn on your microphone to speak. The class is recorded.")}
            </p>
            {info.staff ? (
              <label className="flex items-start gap-2 text-sm text-neutral-200">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={companion}
                  onChange={(event) => setCompanion(event.target.checked)}
                />
                <span>
                  {t(
                    "This is my second device (for example a tablet for the whiteboard). It joins with no sound and no microphone, so it does not echo."
                  )}
                </span>
              </label>
            ) : null}
            {info.role === "management" ? (
              <label className="flex items-start gap-2 text-sm text-neutral-200">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={discreet}
                  onChange={(event) => setDiscreet(event.target.checked)}
                />
                <span>
                  {t(
                    "Join discreetly: no one in the class can see that you are here. You can watch and listen, but not speak, present or draw. A message in the chat would still show your name."
                  )}
                </span>
              </label>
            ) : null}
            <button type="button" className={active} onClick={join}>
              {discreet ? t("Join discreetly") : t("Join class")}
            </button>
          </>
        )}
        {error ? <p className="text-sm text-red-300">{t(error)}</p> : null}
        <HomeLink />
      </Shell>
    );
  }

  // --- In the class ---------------------------------------------------------------

  const rooms = info.rooms ?? [];
  const students = info.students ?? [];
  const boardOpen = board.state.isOpen;
  const panelTitle = panel === "chat" ? t("Chat") : panel === "rooms" ? t("Breakout rooms") : t("People");
  const togglePanel = (value: NonNullable<typeof panel>) => {
    if (value === "exercises") {
      setExercisesVisited(true);
      setExerciseUnread(false);
    }
    setPanel((current) => current === value ? null : value);
  };

  return (
    <div
      className="fixed inset-0 flex select-none flex-col bg-neutral-950 text-neutral-100"
      style={{ overscrollBehavior: "none", WebkitTouchCallout: "none" }}
    >
      <RoomAudio media={media} silent={companion} />
      <header className={`${boardMax ? "hidden" : "flex"} shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-neutral-800 px-4 py-2`}>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{info.classTitle}</p>
          <p className="truncate text-xs text-neutral-400">
            {info.courseTitle} · {roomLabel(roomKey, t)}
          </p>
        </div>
        <ClassroomCode
          courseId={info.courseId}
          code={info.classroomCode ?? null}
          canEdit={staff}
          onSaved={(classroomCode) => setInfo((current) => (current ? { ...current, classroomCode } : current))}
        />
        <div className="ml-auto flex flex-wrap items-center gap-2 text-xs">
          {status !== "connected" ? (
            <span className="rounded bg-amber-500/20 px-2 py-1 text-amber-200">
              {status === "reconnecting" ? t("Reconnecting…") : t("Connecting…")}
            </span>
          ) : null}
          {share.paused ? (
            <span role="status" className="rounded bg-amber-500/20 px-2 py-1 text-amber-200">{t("Sharing paused: others see a still picture")}</span>
          ) : null}
          {discreet ? (
            <span className="rounded bg-sky-500/20 px-2 py-1 text-sky-200">
              {t("Discreet: no one else can see you are here")}
            </span>
          ) : null}
          {info.zen ? <span className="rounded bg-indigo-500/20 px-2 py-1 text-indigo-200">{t("Zen mode")}</span> : null}
          {info.recording ? (
            <span className="rounded bg-red-500/20 px-2 py-1 text-red-200">● {t("Recording")}</span>
          ) : info.staff && info.recordingStartsAt ? (
            <span className="rounded bg-neutral-500/20 px-2 py-1 text-neutral-200">
              {t("Recording starts at {time}", { time: clock(info.recordingStartsAt, locale) })}
            </span>
          ) : info.staff && roomKey === "main" ? (
            <span className="rounded bg-amber-500/20 px-2 py-1 text-amber-200">{t("Not recording yet")}</span>
          ) : null}
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        <main className={`${expanded && panel === "exercises" && !boardMax ? "hidden" : "flex"} min-h-0 min-w-0 flex-1 flex-col ${boardMax ? "p-2" : "p-3"}`}>
          {staff && boardOpen ? (
            <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
              {boardColours.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-label={t("Pen colour {value}", { value })}
                  onClick={() => {
                    setColour(value);
                    setTool("pen");
                  }}
                  className={`h-7 w-7 rounded-full ring-2 ${colour === value && tool === "pen" ? "ring-white" : "ring-transparent"}`}
                  style={{ backgroundColor: value }}
                />
              ))}
              {boardWidths.map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => {
                    setWidth(value);
                    setTool("pen");
                  }}
                  className={width === value && tool === "pen" ? active : idle}
                >
                  {value === boardWidths[0] ? t("Fine") : value === boardWidths[1] ? t("Medium") : t("Thick")}
                </button>
              ))}
              <button type="button" className={tool === "eraser" ? active : idle} onClick={() => setTool("eraser")}>
                {t("Eraser")}
              </button>
              <button type="button" className={idle} onClick={board.undo}>
                {t("Undo")}
              </button>
              <button
                type="button"
                className={idle}
                onClick={() => {
                  if (window.confirm(t("Clear this page for everyone?"))) board.clearPage();
                }}
              >
                {t("Clear page")}
              </button>
              <span className="ml-auto flex items-center gap-2">
                <button
                  type="button"
                  className={boardMax ? active : idle}
                  aria-pressed={boardMax}
                  title={boardMax ? t("Show the rest of the class again") : t("Show only the board, as large as this screen allows")}
                  onClick={toggleBoardMax}
                >
                  {boardMax ? t("Exit full board") : t("Full board")}
                </button>
                <button
                  type="button"
                  className={idle}
                  disabled={board.state.page === 0}
                  onClick={() => board.goToPage(board.state.page - 1)}
                >
                  ‹
                </button>
                <span>
                  {t("Page {page} of {count}", { page: board.state.page + 1, count: board.state.pageCount })}
                </span>
                <button
                  type="button"
                  className={idle}
                  disabled={board.state.page + 1 >= maxBoardPages}
                  onClick={() => board.goToPage(board.state.page + 1)}
                >
                  {board.state.page + 1 >= board.state.pageCount ? t("New page") : "›"}
                </button>
              </span>
            </div>
          ) : null}
          <div className="min-h-0 flex-1">
            <Stage
              media={media}
              allowScreenFullscreen showScreenDimensions
              board={{
                open: boardOpen,
                strokes: board.pageStrokes,
                live: board.liveStrokes,
                liveVersion: board.liveVersion,
                tool,
                onDraw: staff ? (event) => board.draw(event, { color: colour, width }) : undefined,
                onToggleTool: staff ? () => setTool((current) => (current === "pen" ? "eraser" : "pen")) : undefined,
                maximized: boardMax && boardOpen,
              }}
            />
          </div>
          {notice || board.saveError || error ? (
            <p className="mt-2 rounded bg-amber-500/15 px-3 py-2 text-sm text-amber-100">
              {notice || t(board.saveError || error)}
            </p>
          ) : null}
        </main>

        {panel && panel !== "exercises" && !boardMax ? (
          <aside
            id="meeting-panel"
            aria-label={panelTitle}
            className={`flex min-h-0 min-w-0 shrink-0 basis-[42%] select-text flex-col overflow-hidden border-t border-neutral-800
              lg:w-[min(33%,22rem)] lg:basis-auto lg:border-l lg:border-t-0 ${panel === "chat"
                ? "bg-[var(--background)] text-[var(--foreground)]" : "bg-neutral-950"}`}
          >
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-neutral-700 px-3 py-1.5">
              <h2 className="min-w-0 truncate text-sm font-semibold">{panelTitle}</h2>
              <button type="button" className="shrink-0 rounded px-2 py-1 text-xs font-medium hover:bg-neutral-500/20" onClick={() => setPanel(null)}>
                {t("Close panel")}
              </button>
            </div>
            {panel === "chat" ? (
              <div className="min-h-0 flex-1"><CourseChat courseId={info.courseId} variant="panel" /></div>
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto p-3 text-sm">
                {panel === "people" ? (
                  <>
                    <p className="mb-2 font-semibold">{t("In this room ({count})", { count: media.people.length })}</p>
                    <ul className="space-y-1">
                      {media.people.map((person) => (
                        <li key={person.userId} className="flex items-center gap-2">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${person.speaking ? "bg-emerald-400" : person.micOn ? "bg-neutral-300" : "bg-neutral-700"}`}
                          />
                          <span className="min-w-0 flex-1 truncate">
                            {person.name}
                            {person.isLocal ? t(" (you)") : ""}
                          </span>
                          <span className="text-xs text-neutral-400">
                            {person.staff
                              ? person.devices > 1
                                ? t("Tutor · {count} devices", { count: person.devices })
                                : t("Tutor")
                              : person.micOn
                                ? t("Mic on")
                                : ""}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <>
                    {rooms.length === 0 ? (
                      <div className="space-y-2">
                        <label className="flex items-center gap-2">
                          {t("Rooms")}
                          <input
                            type="number"
                            min={1}
                            max={maxBreakoutRooms}
                            value={roomCount}
                            onChange={(event) => setRoomCount(Number(event.target.value))}
                            className="w-16 rounded bg-neutral-800 px-2 py-1"
                          />
                        </label>
                        <button
                          type="button"
                          className={active}
                          disabled={busy}
                          onClick={async () => {
                            await breakout({ action: "open", count: roomCount });
                            await breakout({ action: "split" });
                          }}
                        >
                          {t("Open rooms and split the class")}
                        </button>
                        <p className="text-xs text-neutral-400">
                          {t(
                            "Students who are here are dealt evenly into the rooms. You can move anyone afterwards. Breakout rooms are not recorded."
                          )}
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div className="flex flex-wrap gap-2">
                          {["main", ...rooms.map((number) => `b${number}`)].map((key) => (
                            <button
                              key={key}
                              type="button"
                              disabled={status !== "connected"}
                              className={key === roomKey ? active : idle}
                              onClick={() => visit(key)}
                            >
                              {key === roomKey
                                ? t("In {room}", { room: roomLabel(key, t) })
                                : t("Visit {room}", { room: roomLabel(key, t) })}
                            </button>
                          ))}
                        </div>
                        <ul className="space-y-1">
                          {students.map((student) => (
                            <li key={student.userId} className="flex items-center gap-2">
                              <span
                                className={`h-2 w-2 shrink-0 rounded-full ${student.connectedIn ? "bg-emerald-400" : "bg-neutral-700"}`}
                                title={student.connectedIn ? t("In the class") : t("Not in the class")}
                              />
                              <span className="min-w-0 flex-1 truncate">{student.name}</span>
                              <select
                                aria-label={t("Room for {name}", { name: student.name })}
                                className="rounded bg-neutral-800 px-1 py-1 text-xs"
                                disabled={busy}
                                value={student.assigned ?? "main"}
                                onChange={(event) =>
                                  void breakout({
                                    action: "assign",
                                    userId: student.userId,
                                    room: event.target.value === "main" ? null : Number(event.target.value),
                                  })
                                }
                              >
                                <option value="main">{t("Main")}</option>
                                {rooms.map((number) => (
                                  <option key={number} value={number}>
                                    {t("Room {number}", { number })}
                                  </option>
                                ))}
                              </select>
                            </li>
                          ))}
                        </ul>
                        <div className="flex flex-wrap gap-2">
                          <button type="button" className={idle} disabled={busy} onClick={() => void breakout({ action: "split" })}>
                            {t("Shuffle")}
                          </button>
                          <button type="button" className={danger} disabled={busy} onClick={() => void breakout({ action: "close" })}>
                            {t("Close rooms")}
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </aside>
        ) : null}
        {/* Keep an opened editor alive when switching to chat or people. */}
        {exercisesVisited && (
          <ExercisePanel id="meeting-exercises-panel" visible={panel === "exercises" && !boardMax} expanded={expanded}
            onToggle={() => setExpanded(value => !value)} onClose={() => setPanel(null)}>
            <Suspense fallback={<p className="p-3" role="status">Loading exercises…</p>}>
              <MeetingExercises classId={classId} staff={staff} />
            </Suspense>
          </ExercisePanel>
        )}
      </div>

      <footer className={`${boardMax ? "hidden" : "flex"} shrink-0 flex-wrap items-center justify-center gap-1.5 border-t border-neutral-800 px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]`}>
        {discreet ? (
          <span className="text-xs text-neutral-400">{t("Watching discreetly")}</span>
        ) : companion ? (
          <span className="text-xs text-neutral-400">{t("Second device: no sound")}</span>
        ) : (
          <button
            type="button"
            className={local?.isMicrophoneEnabled ? active : idle}
            disabled={!canSpeak || status !== "connected"}
            title={canSpeak ? undefined : t("Zen mode: microphones are off. Use the chat.")}
            onClick={() => void toggleMic()}
          >
            {!canSpeak ? t("Microphone off (Zen mode)") : local?.isMicrophoneEnabled ? t("Mute") : t("Unmute")}
          </button>
        )}
        {canSpeak && !discreet ? <MicLevel participant={local} /> : null}
        {staff ? (
          <>
            {!companion ? (
              <CameraButton
                on={local?.isCameraEnabled ?? false}
                className={local?.isCameraEnabled ? active : idle}
                disabled={status !== "connected"}
                explanation={t("Everyone in the class will see you, and the recording may show you too.")}
                onToggle={() => void toggleCamera()}
              />
            ) : null}
            <button
              type="button"
              className={local?.isScreenShareEnabled ? active : idle}
              disabled={status !== "connected"}
              onClick={() => void toggleScreen()}
            >
              {local?.isScreenShareEnabled ? t("Stop sharing") : t("Share screen")}
            </button>
            {local?.isScreenShareEnabled ? (
              <button
                type="button"
                className={share.paused ? active : idle}
                disabled={status !== "connected" || share.changing}
                onClick={() => void togglePause()}
              >
                {share.paused ? t("Resume sharing") : t("Pause sharing")}
              </button>
            ) : null}
            <button type="button" className={boardOpen ? active : idle} onClick={() => board.setOpen(!boardOpen)}>
              {boardOpen ? t("Close whiteboard") : t("Whiteboard")}
            </button>
            <button
              type="button"
              className={panel === "rooms" ? active : idle}
              aria-expanded={panel === "rooms"}
              aria-controls={panel === "rooms" ? "meeting-panel" : undefined}
              onClick={() => togglePanel("rooms")}
            >
              {t("Breakout rooms")}
            </button>
            <button type="button" className={info.zen ? active : idle} disabled={busy} onClick={() => void toggleZen()}>
              {info.zen ? t("Zen mode on") : t("Zen mode")}
            </button>
          </>
        ) : null}
        <button
          type="button"
          className={panel === "people" ? active : idle}
          aria-expanded={panel === "people"}
          aria-controls={panel === "people" ? "meeting-panel" : undefined}
          onClick={() => togglePanel("people")}
        >
          {t("People ({count})", { count: media.people.length })}
        </button>
        <button type="button" className={panel === "chat" ? active : idle} aria-label={t("Chat")} aria-expanded={panel === "chat"}
          aria-controls={panel === "chat" ? "meeting-panel" : undefined} onClick={() => togglePanel("chat")}>
          {t("Chat")}
          {chatUnread ? (
            <span aria-hidden="true" className="ml-1.5 inline-block min-w-5 rounded-full bg-red-600 px-1.5 py-0.5 text-center text-xs font-semibold leading-none text-white">
              {unreadLabel(chatUnread)}
            </span>
          ) : null}
        </button>
        <span role="status" className="sr-only">
          {chatUnread ? chatUnread === 1 ? t("1 new message") : t("{count} new messages", { count: unreadLabel(chatUnread) }) : ""}
        </span>
        <button type="button" className={panel === "exercises" ? active : idle} aria-label={t("Class exercises")}
          aria-expanded={panel === "exercises"} aria-controls={exercisesVisited ? "meeting-exercises-panel" : undefined}
          onClick={() => togglePanel("exercises")}>
          {t("Class exercises")}
          {exerciseUnread ? (
            <span aria-hidden="true" className="ml-1.5 rounded bg-emerald-500/30 px-1.5 py-0.5 text-xs text-emerald-100">
              {t("New exercise")}
            </span>
          ) : null}
        </button>
        <span role="status" className="sr-only">{exerciseUnread ? t("New exercise") : ""}</span>
        <button type="button" className={danger} onClick={leave}>
          {t("Leave")}
        </button>
      </footer>
    </div>
  );
}

type FullscreenElement = HTMLElement & { webkitRequestFullscreen?: () => void };
type FullscreenDocument = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void };

function enterFullscreen() {
  const element = document.documentElement as FullscreenElement;
  try {
    if (element.requestFullscreen) void element.requestFullscreen({ navigationUI: "hide" }).catch(() => undefined);
    else element.webkitRequestFullscreen?.();
  } catch {
    // Not allowed here (an iPhone, or an embedded page): the full board still fills the page.
  }
}

function leaveFullscreen() {
  const doc = document as FullscreenDocument;
  try {
    if (doc.fullscreenElement) void doc.exitFullscreen().catch(() => undefined);
    else if (doc.webkitFullscreenElement) doc.webkitExitFullscreen?.();
  } catch {
    // Nothing to leave.
  }
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 flex items-center justify-center bg-neutral-950 p-6">
      <div className="flex w-full max-w-md flex-col gap-4 rounded-2xl bg-neutral-900 p-6">{children}</div>
    </div>
  );
}

function HomeLink() {
  const { t } = useI18n();
  return (
    <Link href="/?menu=my_classes" className="text-sm text-neutral-400 underline">
      {t("Back to YanLearn")}
    </Link>
  );
}
