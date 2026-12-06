import { useEffect, useState, useSyncExternalStore } from "react";
import type { WaveRow } from "../../../shared/waves";
import { loopSeconds, playheadAt } from "./waveformModel";
import type { WavePlayer } from "./wavePlayer";
import { waveKey } from "./wavesModel";

/**
 * The playhead's position in seconds in a wave of an archive, updated each
 * frame while that wave plays. null while it doesn't play. It then asks for
 * no frames.
 *
 * duration is one pass through the wave. Time played past the loop end wraps
 * back into the loop.
 */
export function useWavePosition(
  player: WavePlayer,
  documentId: string,
  row: WaveRow | null,
  duration: number,
): number | null {
  const elapsed = useWaveElapsed(player, documentId, row ? waveKey(row) : null);
  return elapsed === null || !row ? null : playheadAt(elapsed, duration, loopSeconds(row));
}

/**
 * How many seconds the wave with this key in this archive has played, by
 * the page's clock. The value updates each frame while that wave plays and
 * is null otherwise. It doesn't wrap at the loop end.
 */
function useWaveElapsed(player: WavePlayer, documentId: string, key: string | null): number | null {
  const state = useSyncExternalStore(player.subscribe, player.getSnapshot, player.getSnapshot);
  const playing = key !== null && state.status === "playing" && state.documentId === documentId && state.key === key;
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (!playing) {
      return;
    }

    let frame = 0;
    const tick = () => {
      setElapsed(player.elapsed());
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [playing, player]);

  return playing ? elapsed : null;
}
