import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BankDetails, BankProgram, BankRegion } from "../../../shared/banks";
import type { Picking } from "./bankMapModel";
import { pickRegions } from "./banksModel";

/** The program that the bank editor shows and the regions picked in it. */
export interface ProgramSelection {
  programs: readonly BankProgram[];

  /** The selected program, or the bank's first. Null for a bank without one. */
  playing: BankProgram | null;

  /**
   * The program as the editor draws it: playing, with the previewed regions
   * while a resize drags.
   */
  shown: BankProgram | null;

  /** Indexes into shown.regions. */
  picked: number[];

  /** Show a program by its number. Null shows the bank's first program. */
  selectProgram(number: number | null): void;
  pickRegion(index: number, how: Picking): void;
  selectRegions(indexes: number[]): void;
  pickAll(): void;

  /** Draw regions in place of the program's own while a resize drags. */
  previewRegions(regions: BankRegion[]): void;

  /**
   * Hand over the previewed regions to store them. They stay drawn until the
   * bank's details change or resetPreview() runs. Null when a resize previewed
   * nothing.
   */
  takePreview(): BankRegion[] | null;
  resetPreview(): void;
}

/**
 * Keep the shown program and its picked regions for the bank at bankIndex.
 *
 * Another bank starts with its first program and nothing picked. A program
 * with regions always has one picked, the first by default.
 */
export function useProgramSelection(bankIndex: number, details: BankDetails | null): ProgramSelection {
  const [program, setProgram] = useState<number | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [draft, setDraft] = useState<BankRegion[] | null>(null);
  const dragged = useRef<BankRegion[] | null>(null);

  const [shownBank, setShownBank] = useState(bankIndex);
  if (shownBank !== bankIndex) {
    setShownBank(bankIndex);
    setProgram(null);
    setPicked([]);
  }

  const resetPreview = useCallback((): void => {
    setDraft(null);
    dragged.current = null;
  }, []);

  // The preview was of the regions before the edit, the other program or the
  // other bank.
  const shownRevision = details?.editRevision;
  useEffect(() => {
    resetPreview();
  }, [shownRevision, program, bankIndex, resetPreview]);

  const programs = details?.programs ?? [];
  const playing = programs.find(each => each.number === program) ?? programs[0] ?? null;
  const shown = useMemo(() => (playing && draft ? { ...playing, regions: draft } : playing), [playing, draft]);

  useEffect(() => {
    if (!picked.length && shown?.regions.length) {
      setPicked([0]);
    }
  }, [picked.length, shown]);

  const selectProgram = useCallback(
    (number: number | null): void => {
      if (number !== null && number === playing?.number) {
        return;
      }

      setProgram(number);
      setPicked([]);
    },
    [playing?.number],
  );

  const pickRegion = useCallback((index: number, how: Picking): void => {
    setPicked(old => pickRegions(old, index, how));
  }, []);

  function pickAll(): void {
    if (shown?.regions.length) {
      setPicked(shown.regions.map((_, index) => index));
    }
  }

  function previewRegions(regions: BankRegion[]): void {
    dragged.current = regions;
    setDraft(regions);
  }

  function takePreview(): BankRegion[] | null {
    const regions = dragged.current;
    dragged.current = null;

    return regions;
  }

  return {
    programs,
    playing,
    shown,
    picked,
    selectProgram,
    pickRegion,
    selectRegions: setPicked,
    pickAll,
    previewRegions,
    takePreview,
    resetPreview,
  };
}
