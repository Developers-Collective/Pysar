// Bank workspace mutations: program/region edits, WAV and SoundFont imports,
// preset picking, program clipboard actions and bank file exports.

import { useEffect, useRef, useState } from "react";
import type {
  BankClipboard,
  BankDetails,
  BankProgram,
  BankProgramsAdded,
  BankRegion,
  BankRegionsEdited,
  BankRow,
  InstrumentFile,
} from "../../../shared/banks";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { errorToast, showToast, type Toast } from "../../ui/notify/Toasts";
import { claimClipboard } from "../pasting/viewClipboard";
import { exportBankFile, exportProgramFiles, importInstrumentsFile } from "./bankFiles";
import {
  addBankProgram,
  copyBankPrograms,
  editBankRegions,
  importBankKit,
  importBankPrograms,
  importBankWave,
  importInstrumentPreset,
  moveBankProgram,
  pasteBankPrograms,
  readInstrumentFile,
  replaceBankWave,
  setBankProgram,
  setBankRegionsWave,
} from "./bankHost";
import type { BankCommands, Structured } from "./bankInspectorModel";
import type { WaveDrop } from "./banksModel";
import {
  KEYS_ADDED,
  NO_WAVES,
  PRESET_IMPORTED,
  PROGRAMS_ADDED,
  pastedFrom,
  playsDifferently,
  programCopied,
} from "./banksWords";
import { fittedToast, notedToast } from "./bankToasts";
import { useBankClipboard } from "./useBankData";

export type PresetFile = Extract<InstrumentFile, { token: string }>;

/**
 * The Banks view's actions on the picked bank. An action answers with a
 * toast: what failed, the files it saved or what the host changed to fit.
 */
export interface BankActions {
  /** Whether an export or an import of the bank's file runs. */
  busy: boolean;
  presets: PresetFile | null;
  closePresets(): void;
  importPreset(preset: number): void;
  clipboard: BankClipboard | null;
  commands: BankCommands | null;
  setRegions(regions: BankRegion[] | null, action: string, next?: number[]): Promise<boolean>;
  editRootKey(programNumber: number, region: number, rootKey: number): void;
  addProgram(): Promise<void>;
  addWavePrograms(paths?: string[], at?: number): void;
  readPresets(paths?: string[]): void;
  pastePrograms(at: number | null): Promise<void>;
  dropWaves(paths: string[], drop: WaveDrop): void;
  exportBank(): Promise<void>;

  /** Save the given programs of the bank as files. */
  exportPrograms(programs: number[]): Promise<void>;
  importSoundFont(): Promise<void>;
}

/**
 * Own transient action state (busy flag, preset picker and clipboard) and
 * expose edit/import/export handlers for the active bank.
 */
export function useBankActions({
  archive,
  row,
  ready,
  editable,
  playing,
  picked,
  selectProgram,
  selectRegions,
  resetDraft,
}: {
  archive: ArchiveTab;
  row: BankRow;
  ready: BankDetails | null;
  editable: boolean;
  playing: BankProgram | null;
  picked: number[];
  selectProgram(number: number | null): void;
  selectRegions(indexes: number[]): void;
  resetDraft(): void;
}): BankActions {
  const [busy, setBusy] = useState(false);
  const [presets, setPresets] = useState<PresetFile | null>(null);
  const { clipboard, setClipboard } = useBankClipboard();

  const [shownBank, setShownBank] = useState(row.index);
  if (shownBank !== row.index) {
    setShownBank(row.index);
    setPresets(null);
  }

  const failed = (reason: unknown): void => {
    showToast(errorToast(reason));
    resetDraft();
  };

  // An edit says something only when the host changed values to fit.
  const fitted = (result: { notes?: string[] }): void => {
    const toast = fittedToast(result);
    if (toast) {
      showToast(toast);
    }
  };

  async function run<T>(action: () => Promise<T>, then: (result: T) => void): Promise<void> {
    try {
      then(await action());
    } catch (reason) {
      failed(reason);
    }
  }

  const regionsEdited = (result: BankRegionsEdited | null): void => {
    if (result === null) {
      return;
    }

    if ("error" in result) {
      failed(result);
    } else {
      fitted(result);
    }
  };

  function added(result: BankProgramsAdded | null, what: string): void {
    if (result === null) {
      return;
    }

    if ("error" in result) {
      failed(result);
      return;
    }

    if (result.notes.length) {
      showToast(notedToast(playsDifferently(what), result.notes));
    }

    if (result.numbers.length) {
      selectProgram(result.numbers[0]!);
    }
  }

  async function setRegions(regions: BankRegion[] | null, action: string, next: number[] = []): Promise<boolean> {
    if (!playing || !ready) {
      return false;
    }

    try {
      const result = await setBankProgram(archive.id, row.index, playing.number, ready.editRevision, regions, action);
      if ("error" in result) {
        failed(result);
        return false;
      }

      fitted(result);
      selectRegions(next);

      return true;
    } catch (reason) {
      failed(reason);
      return false;
    }
  }

  async function copyProgram(): Promise<void> {
    if (!playing) {
      return;
    }

    await run(
      () => copyBankPrograms(archive.id, row.index, [playing.number]),
      copied => {
        if ("error" in copied) {
          failed(copied);
          return;
        }

        setClipboard(copied);
        showToast({ text: programCopied(playing.number) });
      },
    );
  }

  async function pastePrograms(at: number | null): Promise<void> {
    if (!ready || !editable) {
      return;
    }

    await run(
      () => pasteBankPrograms(archive.id, row.index, ready.editRevision, at),
      result => added(result, pastedFrom(clipboard?.programs.length ?? 0, clipboard?.source)),
    );
  }

  // Bind Edit > Copy and Edit > Paste to the selected bank program while the
  // Banks view is mounted.
  const clipboardHandlers = useRef({ copy: () => {}, paste: () => {} });
  clipboardHandlers.current = {
    copy: () => void copyProgram(),
    paste: () => void pastePrograms(null),
  };

  useEffect(() => {
    return claimClipboard({
      copy: () => clipboardHandlers.current.copy(),
      paste: () => clipboardHandlers.current.paste(),
    });
  }, []);

  const commands: BankCommands | null =
    editable && playing && ready
      ? {
          setWave(pick) {
            void run(
              () => setBankRegionsWave(archive.id, row.index, playing.number, ready.editRevision, picked, pick),
              regionsEdited,
            );
          },
          importWave() {
            void run(
              () => importBankWave(archive.id, row.index, playing.number, ready.editRevision, picked),
              regionsEdited,
            );
          },
          replaceAudio(wave) {
            const archiveIndex = wave.waveArchive?.index;
            if (archiveIndex === null || archiveIndex === undefined || wave.index === null) {
              return;
            }

            void run(
              () => replaceBankWave(archive.id, archiveIndex, wave.index!),
              result => {
                if (result && "error" in result && result.error) {
                  failed(String(result.error));
                }
              },
            );
          },
          copyProgram() {
            void copyProgram();
          },
          importKit(startKey) {
            void run(
              () => importBankKit(archive.id, row.index, playing.number, ready.editRevision, startKey),
              result => added(result, KEYS_ADDED),
            );
          },
          change(result: Structured, action: string) {
            if ("error" in result) {
              failed(result);
              return;
            }

            void setRegions(result.regions, action, result.picked);
          },
          async removeProgram() {
            if (await setRegions(null, "Delete")) {
              selectProgram(null);
            }
          },
          async moveProgram(to: number, copy: boolean) {
            try {
              const result = await moveBankProgram(archive.id, row.index, playing.number, to, ready.editRevision, copy);
              if ("error" in result) {
                failed(result);
                return;
              }

              fitted(result);
              selectProgram(to);
            } catch (reason) {
              failed(reason);
            }
          },
        }
      : null;

  async function addProgram(): Promise<void> {
    if (!ready || !editable) {
      return;
    }

    const wave = (playing && (playing.regions[picked[0] ?? 0] ?? playing.regions[0])?.wave) ?? ready.waves[0]?.number;
    if (wave === undefined) {
      failed(NO_WAVES);
      return;
    }

    try {
      const result = await addBankProgram(archive.id, row.index, ready.editRevision, wave);
      if ("error" in result) {
        failed(result);
        return;
      }

      selectProgram(result.number);
    } catch (reason) {
      failed(reason);
    }
  }

  function addWavePrograms(paths?: string[], at?: number): void {
    if (!ready || !editable) {
      return;
    }

    void run(
      () => importBankPrograms(archive.id, row.index, ready.editRevision, paths, at),
      result => added(result, PROGRAMS_ADDED),
    );
  }

  function readPresets(paths?: string[]): void {
    void run(
      () => readInstrumentFile(archive.id, paths),
      read => {
        if (read === null) {
          return;
        }

        if ("error" in read) {
          failed(read);
        } else {
          setPresets(read);
        }
      },
    );
  }

  function importPreset(preset: number): void {
    if (!presets || !ready) {
      return;
    }

    void run(
      () => importInstrumentPreset(archive.id, row.index, ready.editRevision, presets.token, preset, null),
      result => {
        added(result, PRESET_IMPORTED);
        if (!("error" in result)) {
          setPresets(null);
        }
      },
    );
  }

  function dropWaves(paths: string[], drop: WaveDrop): void {
    if (!commands || !playing || !ready) {
      return;
    }

    if (drop.kind === "regions") {
      void run(
        () => importBankWave(archive.id, row.index, playing.number, ready.editRevision, drop.regions, paths),
        result => {
          regionsEdited(result);
          if (result && !("error" in result)) {
            selectRegions(drop.regions);
          }
        },
      );
      return;
    }

    void run(
      () => importBankKit(archive.id, row.index, playing.number, ready.editRevision, drop.key, paths),
      result => added(result, KEYS_ADDED),
    );
  }

  function editRootKey(programNumber: number, region: number, rootKey: number): void {
    if (!ready || ready.error) {
      return;
    }

    void editBankRegions(archive.id, ready.index, programNumber, ready.editRevision, [{ region, rootKey }]).then(
      result => ("error" in result ? failed(result) : fitted(result)),
      failed,
    );
  }

  // Export and import ask the user for a file. One runs at a time.
  async function withFile(action: () => Promise<Toast | null>): Promise<void> {
    if (busy) {
      return;
    }

    setBusy(true);
    try {
      const toast = await action();
      if (toast) {
        showToast(toast);
      }
    } finally {
      setBusy(false);
    }
  }

  return {
    busy,
    presets,
    closePresets: () => setPresets(null),
    importPreset,
    clipboard,
    commands,
    setRegions,
    editRootKey,
    addProgram,
    addWavePrograms,
    readPresets,
    pastePrograms,
    dropWaves,
    exportBank: () => withFile(() => exportBankFile(archive.id, row)),
    exportPrograms: programs => withFile(() => exportProgramFiles(archive.id, row.index, programs)),
    importSoundFont: () => withFile(() => importInstrumentsFile(archive.id, row)),
  };
}
