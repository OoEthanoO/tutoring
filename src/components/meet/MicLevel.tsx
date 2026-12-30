"use client";

import { useEffect, useState } from "react";
import { Track, TrackEvent, type LocalParticipant } from "livekit-client";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { microphoneName } from "@/components/meet/microphoneName";

/**
 * Which microphone this device is using and how loud it is, so people can see that the
 * right one picks them up. The name stays while muted: that is the one unmuting will use.
 * It keeps its own state: a reading arrives every frame, and only this bar should redraw.
 */
export default function MicLevel({ participant }: { participant: LocalParticipant | null }) {
  const { t } = useI18n();
  const [level, setLevel] = useState(0);
  const [, setRestarts] = useState(0);
  const on = participant?.isMicrophoneEnabled ?? false;
  const microphone = participant?.getTrackPublication?.(Track.Source.Microphone)?.track ?? null;
  const source = microphone?.mediaStreamTrack ?? null;
  const track = on ? source : null;
  const name = source ? microphoneName(source) : null;

  // Unplugging a microphone makes LiveKit open another one in the same track, with no room event.
  useEffect(() => {
    if (!microphone) return;
    const restarted = () => setRestarts((count) => count + 1);
    microphone.on(TrackEvent.Restarted, restarted);
    return () => {
      microphone.off(TrackEvent.Restarted, restarted);
    };
  }, [microphone]);

  useEffect(() => {
    if (!track) return;
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    context.createMediaStreamSource(new MediaStream([track])).connect(analyser);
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
  }, [track]);

  // The last reading stays in `level` after the microphone is turned off; show nothing then.
  const percent = track ? Math.round(level * 100) : 0;
  return (
    <>
      <div
        className="h-2 w-16 shrink-0 overflow-hidden rounded-full bg-neutral-800 sm:w-24"
        role="meter"
        aria-label={t("Microphone level")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <div className="h-full bg-emerald-400 transition-[width] duration-75" style={{ width: `${percent}%` }} />
      </div>
      {name ? (
        <span className="max-w-32 truncate text-xs text-neutral-400 sm:max-w-56" title={t("Microphone: {name}", { name })}>
          <span className="sr-only">{t("Microphone:")} </span>
          {name}
        </span>
      ) : null}
    </>
  );
}
