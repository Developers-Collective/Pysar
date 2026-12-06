import type { ReactElement } from "react";
import type { WaveRow } from "../../../shared/waves";
import { keysOf } from "../../core/commands/commandTable";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { ContextMenu, type ContextMenuItem } from "../../ui/menus/ContextMenu";
import type { WaveActions } from "./useWaveActions";
import type { WaveDeletion } from "./useWaveDeletion";
import type { WavePlayback } from "./useWavePlayback";
import { waveKey } from "./wavesModel";
import { DELETE_WAVE, EXPORT_WAV, READ_ONLY_TITLE, REPLACE_AUDIO, SHOW_SOUNDS } from "./wavesWords";

interface WaveRowMenuProps {
  row: WaveRow;

  /** Where the menu opens, in window CSS px. */
  at: { x: number; y: number };
  archive: ArchiveTab;
  playback: WavePlayback;
  actions: WaveActions;
  deletion: WaveDeletion;
  onClose(): void;
}

/**
 * A wave's menu in the wave list: play or stop it, export it as WAV, replace
 * its audio, show the wave sounds that play it and delete it. Delete comes
 * last. A wave that something plays says what in the item's tooltip.
 */
export function WaveRowMenu(props: WaveRowMenuProps): ReactElement {
  const { row, at, archive, playback, actions, deletion, onClose } = props;
  const playing = playback.playing === waveKey(row);
  const cantDelete = deletion.problem(row);
  const items: ContextMenuItem[] = [
    {
      title: playing ? "Stop" : "Play",
      shortcut: keysOf("playback.toggle"),
      enabled: playing || !row.error,
      hint: row.error,
      run: () => playback.toggle(row),
    },
    { separator: true },
    { title: EXPORT_WAV, run: () => actions.exportWave(row) },
    {
      title: REPLACE_AUDIO,
      enabled: !archive.readOnly,
      hint: archive.readOnly ? READ_ONLY_TITLE : undefined,
      run: () => actions.replaceWave(row),
    },
  ];
  if (row.sounds > 0) {
    items.push({ separator: true }, { title: SHOW_SOUNDS, run: () => actions.showSounds(row) });
  }

  items.push(
    { separator: true },
    {
      title: DELETE_WAVE,
      enabled: cantDelete === null,
      hint: cantDelete ?? undefined,
      run: () => deletion.run(row),
    },
  );

  return <ContextMenu x={at.x} y={at.y} label="Wave actions" items={items} onClose={onClose} />;
}
