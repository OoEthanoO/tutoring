"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import PracticeExercises from "@/components/PracticeExercises";
import { useScreenShareInk } from "@/components/meet/useScreenShareInk";
import { Room, RoomEvent, Track } from "livekit-client";
import { screenShareCaptureOptions, screenSharePublishOptions } from "@/components/meet/screenShare";
import { RoomAudio, Stage, useRoomMedia, type StageBoard } from "@/components/meet/roomMedia";
import { useI18n } from "@/lib/i18n/I18nProvider";

/**
 * /meet/test: a practice class room. Anyone signed in can check, before a real class,
 * that this device reaches the media server and that the microphone, speakers, camera
 * and screen sharing work. Each account has its own room (meetRules.ts), so opening this
 * page on a second device shows and plays this one, as a class would. Nothing is recorded.
 */

const newDeviceId = () => Math.random().toString(36).slice(2, 10).padEnd(8, "0");
const isSafari = () => /^((?!chrome|chromium|android|crios|fxios|edg).)*safari/i.test(navigator.userAgent);

const button =
  "rounded-lg px-3 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50";
const idle = `${button} bg-neutral-800 text-neutral-100 hover:bg-neutral-700`;
const active = `${button} bg-emerald-600 text-white hover:bg-emerald-500`;
const danger = `${button} bg-red-600 text-white hover:bg-red-500`;

const recordSeconds = 5;
const noBoard: StageBoard = { open: false, strokes: [], live: new Map(), liveVersion: 0 };

type Status = "idle" | "connecting" | "connected" | "reconnecting";
type Recording = "idle" | "recording";

/** A short two-note chime through the speakers. */
const playChime = async () => {
  const context = new AudioContext();
  await context.resume().catch(() => undefined);
  const notes = [
    { frequency: 660, start: 0 },
    { frequency: 880, start: 0.35 },
  ];
  for (const note of notes) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = note.frequency;
    const at = context.currentTime + note.start;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(0.25, at + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.6);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(at);
    oscillator.stop(at + 0.65);
  }
  window.setTimeout(() => void context.close().catch(() => undefined), 1500);
};

export default function PracticeRoom() {
  const { t } = useI18n();
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState("");
  const [signedOut, setSignedOut] = useState(false);
  const [companion, setCompanion] = useState(false);
  const [panel, setPanel] = useState<"checklist" | "exercises" | null>(null);
  const [exercisesVisited, setExercisesVisited] = useState(false);
  const [notice, setNotice] = useState("");
  const [room, setRoom] = useState<Room | null>(null);
  const [level, setLevel] = useState(0);
  const [recording, setRecording] = useState<Recording>("idle");
  const [recordingUrl, setRecordingUrl] = useState<string | null>(null);
  const [recordingNotice, setRecordingNotice] = useState("");
  const player = useRef<HTMLAudioElement>(null);
  const capture = useRef<{ cancel: () => void } | null>(null);
  const [deviceId] = useState(newDeviceId);
  const roomRef = useRef<Room | null>(null);
  const leaving = useRef(false);
  const connectRef = useRef<() => Promise<void>>(async () => {});
  const media = useRoomMedia(room);
  const ink = useScreenShareInk(room, true);
  const local = room?.localParticipant ?? null;
  const micOn = local?.isMicrophoneEnabled ?? false;
  const otherDevices = room ? room.remoteParticipants.size : 0;
  // The last reading stays in `level` after the microphone is turned off; show nothing then.
  const shownLevel = micOn ? level : 0;

  const connect = useCallback(async () => {
    setStatus((current) => (current === "connected" ? "reconnecting" : "connecting"));
    try {
      const response = await fetch("/api/meet/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ device: deviceId, companion }),
      });
      const data = (await response.json().catch(() => null)) as { url?: string; token?: string; error?: string } | null;
      if (response.status === 401) {
        setSignedOut(true);
        setStatus("idle");
        return;
      }
      if (!response.ok || !data?.url || !data.token) {
        setError(data?.error ?? "Could not reach the class room. Trying again…");
        setStatus("idle");
        return;
      }
      const next = new Room({ adaptiveStream: { pixelDensity: "screen" }, dynacast: true });
      next.on(RoomEvent.Disconnected, () => {
        if (roomRef.current !== next || leaving.current) return;
        setStatus("reconnecting");
        window.setTimeout(() => void connectRef.current(), 1500);
      });
      await next.connect(data.url, data.token);
      const isFirstJoin = !roomRef.current;
      roomRef.current?.removeAllListeners();
      await roomRef.current?.disconnect();
      roomRef.current = next;
      setRoom(next);
      setStatus("connected");
      setError("");
      if (!companion) await next.startAudio().catch(() => undefined);
      if (isFirstJoin && window.matchMedia("(min-width: 64rem)").matches) setPanel((current) => current ?? "checklist");
    } catch {
      setError("Could not reach the class room. Trying again…");
      if (roomRef.current && !leaving.current) {
        // Already in the room and the connection dropped: keep trying.
        window.setTimeout(() => void connectRef.current(), 3000);
      } else {
        setStatus("idle");
      }
    }
  }, [deviceId, companion]);

  useEffect(() => {
    connectRef.current = connect;
  }, [connect]);

  useEffect(
    () => () => {
      leaving.current = true;
      capture.current?.cancel();
      void roomRef.current?.disconnect();
    },
    []
  );

  // The microphone's loudness, for the bar under the controls.
  const micTrack = local?.getTrackPublication(Track.Source.Microphone)?.track?.mediaStreamTrack ?? null;
  useEffect(() => {
    if (!micOn || !micTrack) return;
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    context.createMediaStreamSource(new MediaStream([micTrack])).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    let frame = 0;
    const tick = () => {
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) sum += sample * sample;
      // Root mean square, scaled so ordinary speech fills most of the bar.
      setLevel(Math.min(1, Math.sqrt(sum / samples.length) * 6));
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      cancelAnimationFrame(frame);
      void context.close().catch(() => undefined);
    };
  }, [micOn, micTrack]);

  const attempt = async (action: () => Promise<unknown>, failure: string) => {
    setNotice("");
    try {
      await action();
    } catch (problem) {
      const name = problem instanceof Error ? problem.name : "";
      if (name === "NotAllowedError") {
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
      } else if (name !== "AbortError") {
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
        screenSharePublishOptions,
      ),
      t("Screen sharing did not start.")
    );

  useEffect(() => {
    if (!recordingUrl) return;
    return () => URL.revokeObjectURL(recordingUrl);
  }, [recordingUrl]);

  /** Keep this microphone sample on-device. Playback requires a separate click. */
  const recordSample = async () => {
    if (!local || capture.current) return;
    let cancelled = false;
    let stopCapture = () => {};
    const current = { cancel: () => { cancelled = true; stopCapture(); } };
    capture.current = current;
    player.current?.pause();
    setRecordingUrl(null);
    setRecordingNotice("");
    setRecording("recording");
    try {
      if (!local.isMicrophoneEnabled) await local.setMicrophoneEnabled(true);
      if (cancelled) return;
      const track = local.getTrackPublication(Track.Source.Microphone)?.track?.mediaStreamTrack;
      if (!track) throw new Error("NoMicrophone");
      const recorder = new MediaRecorder(new MediaStream([track]));
      const chunks: Blob[] = [];
      const completed = await new Promise<Blob | null>((resolve, reject) => {
        let timer: number | undefined;
        function detach() {
          window.clearTimeout(timer);
          recorder.ondataavailable = null;
          recorder.onstop = null;
          recorder.onerror = null;
        }
        stopCapture = () => {
          detach();
          if (recorder.state !== "inactive") recorder.stop();
          resolve(null);
        };
        recorder.ondataavailable = ({ data }) => {
          if (data.size > 0) chunks.push(data);
        };
        recorder.onstop = () => {
          detach();
          resolve(new Blob(chunks, { type: recorder.mimeType || chunks[0]?.type }));
        };
        recorder.onerror = () => {
          detach();
          reject(new Error("RecordingFailed"));
        };
        try {
          recorder.start();
          timer = window.setTimeout(() => {
            if (recorder.state !== "inactive") recorder.stop();
          }, recordSeconds * 1000);
        } catch (error) {
          detach();
          reject(error);
        }
      });
      if (cancelled) return;
      if (!completed?.size) throw new Error("EmptyRecording");
      setRecordingUrl(URL.createObjectURL(completed));
    } catch {
      if (!cancelled) setRecordingNotice(t("Could not record your microphone. Check that the mic level moves and try again."));
    } finally {
      if (capture.current === current) capture.current = null;
      if (!cancelled) setRecording("idle");
    }
  };

  const playRecording = () => {
    const audio = player.current;
    if (!audio) return;
    setRecordingNotice("");
    audio.currentTime = 0;
    // Do not await anything before play(): Safari needs this exact button gesture.
    void audio.play().catch(() => {
      if (player.current === audio) setRecordingNotice(t("Could not play the recording. Try recording again."));
    });
  };

  const leave = async () => {
    leaving.current = true;
    capture.current?.cancel();
    capture.current = null;
    player.current?.pause();
    setRecording("idle");
    setRecordingNotice("");
    setRecordingUrl(null);
    await roomRef.current?.disconnect();
    roomRef.current = null;
    setRoom(null);
    setStatus("idle");
    leaving.current = false;
  };

  const toggleExercises = () => {
    setExercisesVisited(true);
    setPanel((current) => current === "exercises" ? null : "exercises");
  };

  const lobby = (
      <div className="m-auto flex h-full min-h-0 items-start justify-center overflow-auto bg-neutral-950 p-4 sm:items-center">
        <div className="flex w-full max-w-md flex-col gap-4 rounded-2xl bg-neutral-900 p-6 text-neutral-100">
          <p className="text-sm text-neutral-400">{t("Practice class room")}</p>
          <h1 className="text-2xl font-semibold text-white">{t("Test your class room")}</h1>
          <p className="text-sm text-neutral-300">
            {t(
              "Check before your class that this device can join, and that your microphone, speakers, camera and screen sharing work. This room is only yours: nobody else can join it, and nothing is recorded."
            )}
          </p>
          {signedOut ? (
            <p className="text-sm text-neutral-300">
              {t("Sign in to try the class room.")}{" "}
              <Link href="/login" className="font-semibold text-white underline">
                {t("Sign in")}
              </Link>
            </p>
          ) : (
            <button type="button" className={active} onClick={() => void connect()} disabled={status !== "idle"}>
              {status === "idle" ? t("Start the test") : t("Connecting…")}
            </button>
          )}
          {!signedOut ? (
            <label className="flex items-start gap-2 text-sm text-neutral-300">
              <input type="checkbox" className="mt-1" checked={companion} disabled={status !== "idle"}
                onChange={(event) => { setCompanion(event.target.checked); }} />
              {t("Use this as a silent annotation device.")}
            </label>
          ) : null}
          <button type="button" className={panel === "exercises" ? active : idle} onClick={toggleExercises}
            aria-expanded={panel === "exercises"} aria-controls={exercisesVisited ? "practice-exercises" : undefined}>
            {t("Class exercises")}
          </button>
          {error ? <p className="text-sm text-red-300">{t(error)}</p> : null}
          <Link href="/?menu=my_classes" className="text-sm text-neutral-400 underline">
            {t("Back to YanLearn")}
          </Link>
        </div>
      </div>
  );

  // --- In the practice room -------------------------------------------------------

  const checks: { done: boolean; text: string }[] = [
    { done: status === "connected", text: t("This device reached the class server.") },
    { done: false, text: t("Press Play test sound. If you hear two notes, your speakers or headphones work.") },
    {
      done: false,
      text: t(
        "Turn on your microphone and speak: the bar should move. Press Record 5 seconds, then Play recording to hear how you will sound in class."
      ),
    },
    { done: false, text: t("Try your camera and Share screen if you will use them in class.") },
    {
      done: otherDevices > 0,
      text: t(
        "To see and hear this device as others would, open this page on a second device signed in to the same account."
      ),
    },
  ];

  return (
    <div className="fixed inset-0 flex flex-col bg-neutral-950 text-neutral-100">
      <RoomAudio media={media} silent={companion} />
      {room ? <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-neutral-800 px-4 py-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{t("Test your class room")}</p>
          <p className="truncate text-xs text-neutral-400">{t("Only your own devices can join. Nothing is recorded.")}</p>
        </div>
        <div className="ml-auto flex items-center gap-2 text-xs">
          {status === "connected" ? (
            <span className="rounded bg-emerald-500/20 px-2 py-1 text-emerald-200">{t("Connected")}</span>
          ) : (
            <span className="rounded bg-amber-500/20 px-2 py-1 text-amber-200">
              {status === "reconnecting" ? t("Reconnecting…") : t("Connecting…")}
            </span>
          )}
          {otherDevices > 0 ? (
            <span className="rounded bg-neutral-800 px-2 py-1 text-neutral-300">
              {t("Other devices here: {count}", { count: otherDevices })}
            </span>
          ) : null}
        </div>
      </header> : null}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        <main className={`min-h-0 min-w-0 flex-1 ${room ? "p-3" : ""}`}>
          {room ? <Stage media={media} board={noBoard} ink={ink} allowScreenFullscreen showScreenDimensions /> : lobby}
        </main>
        {room && panel === "checklist" ? (
        <aside id="practice-checklist" aria-label={t("Checklist")}
          className="min-h-0 shrink-0 basis-[36%] overflow-y-auto border-t border-neutral-800 p-3 lg:w-80 lg:basis-auto lg:border-l lg:border-t-0">
          <p className="mb-3 text-sm font-semibold">{t("Checklist")}</p>
          <ol className="space-y-3 text-sm text-neutral-300">
            {checks.map((check, index) => (
              <li key={index} className="flex gap-2">
                <span className={check.done ? "text-emerald-400" : "text-neutral-500"}>{check.done ? "✓" : `${index + 1}.`}</span>
                <span>{check.text}</span>
              </li>
            ))}
          </ol>
          <p className="mt-4 text-xs text-neutral-500">
            {t(
              "Using a laptop's own microphone and speakers? The class room removes echo, but headphones work best."
            )}
          </p>
        </aside>
        ) : null}
        {exercisesVisited ? (
          <aside id="practice-exercises" aria-label={t("Class exercises")}
            className={`${panel === "exercises" ? "flex" : "hidden"} min-h-0 min-w-0 shrink-0 basis-[62%]
              flex-col overflow-hidden border-t border-neutral-800 bg-[var(--background)] text-[var(--foreground)]
              lg:w-[min(48%,42rem)] lg:basis-auto lg:border-l lg:border-t-0`}>
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-neutral-700 px-3 py-1.5">
              <h2 className="text-sm font-semibold">{t("Class exercises")}</h2>
              <button type="button" className="rounded px-2 py-1 text-xs font-medium hover:bg-neutral-500/20"
                onClick={() => setPanel(null)}>{t("Close panel")}</button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto"><PracticeExercises /></div>
          </aside>
        ) : null}
      </div>
      {room && notice ? <p className="border-t border-neutral-800 px-4 py-2 text-sm text-amber-200">{notice}</p> : null}
      {room && recordingNotice ? <p role="status" className="border-t border-neutral-800 px-4 py-2 text-sm text-amber-200">{recordingNotice}</p> : null}
      {room ? <footer className="flex shrink-0 flex-wrap items-center gap-1.5 border-t border-neutral-800 px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        {companion ? <span className="text-xs text-neutral-400">{t("Second device: no sound")}</span> : <>
        <button type="button" className={micOn ? active : idle} onClick={toggleMic}>
          {micOn ? t("Mute") : t("Unmute")}
        </button>
        <div
          className="h-2 w-24 overflow-hidden rounded-full bg-neutral-800"
          role="meter"
          aria-label={t("Microphone level")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(shownLevel * 100)}
        >
          <div className="h-full bg-emerald-400 transition-[width] duration-75" style={{ width: `${Math.round(shownLevel * 100)}%` }} />
        </div>
        <button type="button" className={idle} onClick={() => void recordSample()} disabled={!local || recording !== "idle"}>
          {recording === "recording" ? t("Recording… speak now") : t("Record 5 seconds")}
        </button>
        {recordingUrl ? (
          <>
            <audio ref={player} src={recordingUrl} preload="metadata" />
            <button type="button" className={active} onClick={playRecording}>{t("Play recording")}</button>
          </>
        ) : null}
        <button type="button" className={idle} onClick={() => void playChime()}>
          {t("Play test sound")}
        </button>
        <button type="button" className={local?.isCameraEnabled ? active : idle} onClick={toggleCamera}>
          {local?.isCameraEnabled ? t("Stop camera") : t("Camera")}
        </button>
        <button type="button" className={local?.isScreenShareEnabled ? active : idle} onClick={toggleScreen}>
          {local?.isScreenShareEnabled ? t("Stop sharing") : t("Share screen")}
        </button>
        </>}
        <button type="button" className={panel === "checklist" ? active : idle} aria-expanded={panel === "checklist"}
          aria-controls={panel === "checklist" ? "practice-checklist" : undefined}
          onClick={() => setPanel((current) => current === "checklist" ? null : "checklist")}>
          {t("Checklist")}
        </button>
        <button type="button" className={panel === "exercises" ? active : idle} aria-expanded={panel === "exercises"}
          aria-controls={exercisesVisited ? "practice-exercises" : undefined} onClick={toggleExercises}>
          {t("Class exercises")}
        </button>
        <button type="button" className={`${danger} ml-auto`} onClick={() => void leave()}>
          {t("Leave")}
        </button>
      </footer> : null}
    </div>
  );
}
