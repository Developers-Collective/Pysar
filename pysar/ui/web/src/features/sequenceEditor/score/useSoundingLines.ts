// Report which score lines sound and on which tracks while this sound plays.
// The code's highlights and Follow use the report, even while the score is
// hidden. Reports come at most every EVERY_MS. A last call after the wait
// keeps the final change from getting lost. When playback stops, the report
// is an empty map.

import { useEffect, useRef } from "react";
import type { SoundPlayer } from "../../player/SoundPlayer";
import { type ScoreModel, visibleNotes } from "./scoreModel";

const EVERY_MS = 70;

/**
 * Call report with the score lines that sound right now, each with the tracks
 * that play the line. The map is empty while this sound doesn't play.
 */
export function useSoundingLines(
  player: SoundPlayer,
  documentId: string,
  soundId: number,
  model: ScoreModel | null,
  report: (lines: Map<number, number[]>) => void,
) {
  const reportRef = useRef(report);
  reportRef.current = report;
  useEffect(() => {
    let last = "";
    let at = 0;
    let timer = 0;
    const update = () => {
      const snapshot = player.getSnapshot();
      const playing =
        snapshot.documentId === documentId && snapshot.sound?.sound_id === soundId && snapshot.status === "playing";
      const lines = new Map<number, number[]>();
      if (model && playing) {
        const position = snapshot.position;
        for (const track of model.tracks) {
          for (const index of visibleNotes(model, track, position, position)) {
            const note = model.score.notes[index]!;
            if (note.at > position || note.end <= position) {
              continue;
            }

            const tracks = lines.get(note.line);
            if (!tracks) {
              lines.set(note.line, [note.track]);
            } else if (!tracks.includes(note.track)) {
              tracks.push(note.track);
            }
          }
        }
      }
      const key = [...lines].map(([line, tracks]) => `${line}:${tracks.join(".")}`).join();
      if (key === last) {
        return;
      }

      const now = performance.now();
      if (key && now - at < EVERY_MS) {
        if (!timer) {
          timer = window.setTimeout(
            () => {
              timer = 0;
              update();
            },
            EVERY_MS - (now - at),
          );
        }
        return;
      }
      last = key;
      at = now;
      reportRef.current(lines);
    };
    update();
    const off = player.subscribe(update);
    return () => {
      off();
      window.clearTimeout(timer);
      if (last) {
        reportRef.current(new Map());
      }
    };
  }, [player, documentId, soundId, model]);
}
