// Export waves, replace their audio, delete them and show the sounds that
// play them. The wave list's menu and the wave's Details share these. The
// result of a replace shows under the actions in Details. A delete answers
// with a toast that offers Undo.

import { useCallback, useState } from "react";
import type { WaveReplaceResult, WaveRow } from "../../../shared/waves";
import { showError } from "../../core/pageErrors";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { useViewActions } from "../../core/workspace/viewActions";
import { inlineError } from "../../ui/notify/ErrorDetails";
import { errorToast, showToast } from "../../ui/notify/Toasts";
import { undoOf } from "../../ui/notify/undo";
import type { WavePlayback } from "./useWavePlayback";
import { deleteWaveFile, exportWaveFile, getWave, replaceWaveFile } from "./wavesHost";
import { soundsQuery, waveKey } from "./wavesModel";
import { CANT_DELETE, CANT_REPLACE, EXPORT_FAILED, REPLACED, SHOW_SOUNDS_FAILED, waveDeleted } from "./wavesWords";

/** The result of the last export or replace, for the wave it was for. */
export interface WaveNote {
  /** The wave's waveKey(). */
  key: string;
  text: string;

  /** The error's technical text for its Details disclosure. */
  details?: string;
  error: boolean;
}

/** What the Waves view does to a wave besides playing it. */
export interface WaveActions {
  /** Whether an export or a replace runs. */
  busy: boolean;
  note: WaveNote | null;

  /** Forget the note. The function stays the same from render to render. */
  clearNote(): void;
  exportWave(row: WaveRow): void;
  replaceWave(row: WaveRow): void;

  /**
   * Delete a wave that nothing plays. A toast names it by archiveLabel, its
   * wave archive's label, and offers Undo.
   *
   * Resolves to the archive's editRevision after the delete, or to null when
   * nothing was deleted. A toast then says why.
   */
  deleteWave(row: WaveRow, archiveLabel: string): Promise<number | null>;

  /** Show the wave sounds that play the wave in the sound list. */
  showSounds(row: WaveRow): void;
}

/** Export, replace and show the sounds of an archive's waves. */
export function useWaveActions(archive: ArchiveTab, playback: WavePlayback): WaveActions {
  const views = useViewActions();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<WaveNote | null>(null);
  const clearNote = useCallback(() => setNote(null), []);

  async function exportWave(row: WaveRow) {
    setBusy(true);
    setNote(null);
    try {
      await exportWaveFile(archive.id, row.archive, row.index);
    } catch (reason) {
      showError(EXPORT_FAILED, reason);
    } finally {
      setBusy(false);
    }
  }

  async function replaceWave(row: WaveRow) {
    const key = waveKey(row);
    if (playback.playing === key) {
      playback.stop();
    }

    setBusy(true);
    setNote(null);
    try {
      const result = await replaceWaveFile(archive.id, row.archive, row.index, archive.editRevision);
      setNote(replaceNote(key, result));
    } catch (reason) {
      const { message, details } = inlineError(reason);
      setNote({ key, text: message, details, error: true });
    } finally {
      setBusy(false);
    }
  }

  async function deleteWave(row: WaveRow, archiveLabel: string): Promise<number | null> {
    if (playback.playing === waveKey(row)) {
      playback.stop();
    }

    setBusy(true);
    setNote(null);
    try {
      const result = await deleteWaveFile(archive.id, row.archive, row.index, archive.editRevision);
      if (!result || "error" in result) {
        showToast(result ? errorToast(result) : { text: CANT_DELETE, error: true });
        return null;
      }

      if (!result.deleted) {
        return null;
      }

      showToast({ text: waveDeleted(row.index, archiveLabel), undo: undoOf(archive.id, result.undo) });
      return result.editRevision;
    } catch (reason) {
      showToast(errorToast(reason));
      return null;
    } finally {
      setBusy(false);
    }
  }

  // The list knows how many wave sounds play a wave but not which. The wave's
  // details name them.
  async function showSounds(row: WaveRow) {
    try {
      const wave = await getWave(archive.id, row.archive, row.index);
      if (wave?.sounds.length) {
        views.showSounds(archive.id, soundsQuery(wave.sounds.map(sound => sound.soundId)));
      }
    } catch (reason) {
      showError(SHOW_SOUNDS_FAILED, reason);
    }
  }

  return {
    busy,
    note,
    clearNote,
    exportWave: row => void exportWave(row),
    replaceWave: row => void replaceWave(row),
    deleteWave,
    showSounds: row => void showSounds(row),
  };
}

// What the host said about a replace, as a note. A cancelled replace has none.
function replaceNote(key: string, result: WaveReplaceResult | null): WaveNote | null {
  if (!result) {
    return { key, text: CANT_REPLACE, error: true };
  }

  if ("error" in result) {
    return { key, text: result.error, details: inlineError(result).details, error: true };
  }

  return result.replaced ? { key, text: REPLACED, error: false } : null;
}
