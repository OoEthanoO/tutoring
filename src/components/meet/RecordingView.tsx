"use client";

import { useEffect, useMemo, useState } from "react";
import { Room, RoomEvent } from "livekit-client";
import { RoomAudio, Stage, useRoomMedia } from "@/components/meet/roomMedia";
import { useScreenShareInk } from "@/components/meet/useScreenShareInk";
import { useBoard } from "@/components/meet/useBoard";

/**
 * What the media server's recorder looks at. It opens this page in its own
 * browser with a room address and token in the query, and records the page:
 * the same stage the class sees, with no controls. The two console lines are
 * the recorder's start and stop signals.
 */
export default function RecordingView() {
  const query = useMemo(
    () => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search)),
    []
  );
  const url = query?.get("url") ?? "";
  const token = query?.get("token") ?? "";
  const classId = query?.get("layout") ?? "";
  const [room, setRoom] = useState<Room | null>(null);

  useEffect(() => {
    if (!url || !token) return;
    const next = new Room({ adaptiveStream: false });
    let ended = false;
    next.on(RoomEvent.Disconnected, () => {
      if (!ended) console.log("END_RECORDING");
    });
    void next
      .connect(url, token)
      .then(() => {
        setRoom(next);
        console.log("START_RECORDING");
      })
      .catch((error) => console.error("Recording view could not connect:", error));
    return () => {
      ended = true;
      void next.disconnect();
    };
  }, [url, token]);

  const media = useRoomMedia(room);
  const ink = useScreenShareInk(room, false);
  const headers = useMemo(() => ({ Authorization: `Bearer ${token}` }), [token]);
  const board = useBoard({
    room,
    loadUrl: room && classId ? `/api/meet/recording-board?classId=${encodeURIComponent(classId)}` : null,
    loadHeaders: headers,
    pollMs: 3000,
  });

  return (
    <div className="fixed inset-0 bg-neutral-950 p-3 text-white">
      <RoomAudio media={media} />
      <Stage
        media={media}
        ink={ink}
        board={{
          open: board.state.isOpen,
          strokes: board.pageStrokes,
          live: board.liveStrokes,
          liveVersion: board.liveVersion,
        }}
      />
    </div>
  );
}
