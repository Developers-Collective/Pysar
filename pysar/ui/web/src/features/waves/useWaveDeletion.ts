// Delete a wave from the wave list, its menu or its Details, and select the
// wave that takes its place in the list.

import { useEffect, useState } from "react";
import type { WaveList, WaveRow } from "../../../shared/waves";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import type { WaveActions } from "./useWaveActions";
import { archiveShortLabel, deleteProblem, waveKey } from "./wavesModel";
import { WAVE_GONE } from "./wavesWords";

/** Deleting a wave, for the wave list, a wave's menu and its Details. */
export interface WaveDeletion {
  /** Why the wave can't be deleted, or null if it can. */
  problem(row: WaveRow): string | null;

  /** Delete the wave if it can be deleted. A toast then offers Undo. */
  run(row: WaveRow): void;
}

/** What the deletion acts on: the archive's waves as the list shows them. */
export interface WaveDeletionTarget {
  archive: ArchiveTab;

  /** The archive's wave list. null or undefined while there is none. */
  list: WaveList | null | undefined;
  rows: readonly WaveRow[];
  actions: WaveActions;
  select(key: string | null): void;
}

/**
 * Delete waves that nothing plays.
 *
 * After a delete, the wave that moves to the deleted wave's place in the list
 * is selected, without playing it. That is the last wave when the deleted
 * one was last.
 */
export function useWaveDeletion({ archive, list, rows, actions, select }: WaveDeletionTarget): WaveDeletion {
  // The deleted wave's place in the list and the edit that removed it. The
  // host's list of that edit can arrive before or after the delete's answer.
  const [deleted, setDeleted] = useState<{ at: number; revision: number } | null>(null);

  useEffect(() => {
    if (!deleted || !list || list.editRevision < deleted.revision) {
      return;
    }

    const next = rows[Math.min(deleted.at, rows.length - 1)];
    select(next ? waveKey(next) : null);
    setDeleted(null);
  }, [deleted, list, rows, select]);

  const problem = (row: WaveRow): string | null => {
    return list ? deleteProblem(row, list, Boolean(archive.readOnly)) : WAVE_GONE;
  };

  async function run(row: WaveRow) {
    // A second Delete before the first one's answer would name a wave that
    // is gone by then.
    const owner = list?.archives[row.archive];
    if (!owner || actions.busy || problem(row) !== null) {
      return;
    }

    const at = rows.findIndex(each => waveKey(each) === waveKey(row));
    const revision = await actions.deleteWave(row, archiveShortLabel(owner));
    if (revision !== null) {
      setDeleted({ at: Math.max(at, 0), revision });
    }
  }

  return { problem, run: row => void run(row) };
}
