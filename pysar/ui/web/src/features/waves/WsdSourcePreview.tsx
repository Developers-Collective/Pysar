import type { ReactElement } from "react";
import type { EntryWave } from "../../../shared/waveSoundData";
import { useHostFetch } from "../../core/useHostFetch";
import view from "../../ui/details/Details.module.css";
import { PauseIcon, PlayIcon } from "../../ui/icons";
import { formatPlaybackTime as time } from "../player/playerTime";
import type { WavePlayback } from "./useWavePlayback";
import { useWavePosition } from "./useWavePosition";
import { Waveform } from "./WaveOverview";
import { getWave } from "./wavesHost";
import { entryWaveKey } from "./wsdModel";
import { wsdWords } from "./wsdWords";

interface WsdSourcePreviewProps {
  archiveId: string;
  revision: number;
  source: EntryWave | null;
  playback: WavePlayback;
}

/** Audition an entry's source sample without applying its playback settings. */
export function WsdSourcePreview({
  archiveId,
  revision,
  source,
  playback,
}: WsdSourcePreviewProps): ReactElement | null {
  const key = entryWaveKey(source);
  const result = useHostFetch(source ? `${archiveId}/${key}` : null, String(revision), () =>
    source ? getWave(archiveId, source.archive, source.index) : Promise.resolve(null),
  );
  const wave = result.value;
  const position = useWavePosition(playback.player, archiveId, wave?.row ?? null, wave?.duration ?? 0);
  const playing = playback.playing === key;
  if (!wave) {
    return null;
  }

  return (
    <div>
      <Waveform archiveId={archiveId} wave={wave} playback={playback} />
      <div className={view.transport}>
        <button
          type="button"
          className={view.play}
          data-playing={playing || undefined}
          aria-label={playing ? "Stop" : "Play"}
          title={playing ? "Stop" : wsdWords.playWave}
          disabled={Boolean(wave.row.error)}
          onClick={() => playback.toggle(wave.row)}
        >
          {playing ? <PauseIcon /> : <PlayIcon />}
        </button>
        <span className={view.clock}>
          <strong>{time(position ?? 0)}</strong>
          <span> / {time(wave.duration)}</span>
        </span>
      </div>
    </div>
  );
}
