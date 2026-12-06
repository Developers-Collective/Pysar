// The Repair sheet's work with the host: checking the archive, choosing its
// original and applying the chosen fixes as one edit.

import { useEffect, useState } from "react";
import type { RepairCheck, RepairFinding, RepairResult } from "../../../shared/repairs";
import { type InlineError, inlineError } from "../../ui/notify/ErrorDetails";
import { showToast } from "../../ui/notify/Toasts";
import { undoOf } from "../../ui/notify/undo";
import { checkArchive, chooseRepairOriginal, repairArchive } from "./repairHost";
import { chosenIds, initialChosen, repairedToast, setChosen } from "./repairModel";

/**
 * Where the Repair sheet stands. A failed sheet couldn't check the archive.
 * A ready sheet shows why choosing the original or repairing failed, if it
 * did. Choosing means the file dialog for the original archive is open.
 */
export type RepairPhase =
  | { name: "checking" }
  | { name: "ready"; problem: InlineError | null }
  | { name: "choosing" }
  | { name: "repairing" }
  | { name: "failed"; problem: InlineError };

/** An archive's check, the fixes chosen from it and the actions on them. */
export interface Repair {
  phase: RepairPhase;

  /** Null until the first check returns. */
  check: RepairCheck | null;
  chosen: ReadonlySet<number>;

  /** IDs of the chosen findings that Repair applies, in the check's order. */
  ids: number[];

  /** Whether a host call is running. The sheet's controls wait for it. */
  busy: boolean;
  choose(findings: readonly RepairFinding[], on: boolean): void;

  /** Ask for the original archive's file, then check the archive again. */
  chooseOriginal(): void;

  /** Apply the chosen fixes as one edit. */
  apply(): Promise<void>;
}

/**
 * Check an archive for the Repair sheet and repair the problems the user
 * chooses.
 *
 * The check runs once when the sheet opens, and certain fixes and fixes from
 * the original start chosen. After a repair, a toast offers Undo and
 * onRepaired runs.
 */
export function useRepair(archiveId: string, onRepaired: () => void): Repair {
  const [check, setCheck] = useState<RepairCheck | null>(null);
  const [chosen, setChosenIds] = useState<ReadonlySet<number>>(new Set());
  const [phase, setPhase] = useState<RepairPhase>({ name: "checking" });

  const busy = phase.name === "checking" || phase.name === "choosing" || phase.name === "repairing";
  const ids = check ? chosenIds(chosen, check) : [];

  function show(found: RepairCheck): void {
    setCheck(found);
    setChosenIds(initialChosen(found.findings));
    setPhase({ name: "ready", problem: null });
  }

  useEffect(() => {
    let live = true;
    checkArchive(archiveId).then(
      found => {
        if (live) {
          show(found);
        }
      },
      (reason: unknown) => {
        if (live) {
          setPhase({ name: "failed", problem: inlineError(reason) });
        }
      },
    );

    return () => {
      live = false;
    };
  }, [archiveId]);

  function choose(findings: readonly RepairFinding[], on: boolean): void {
    if (check) {
      setChosenIds(setChosen(chosen, findings, on, check));
    }
  }

  function chooseOriginal(): void {
    setPhase({ name: "choosing" });
    chooseRepairOriginal(archiveId).then(
      found => {
        // A cancelled file dialog returns null and keeps the earlier check.
        if (found) {
          show(found);
        } else {
          setPhase({ name: "ready", problem: null });
        }
      },
      (reason: unknown) => setPhase({ name: "ready", problem: inlineError(reason) }),
    );
  }

  async function apply(): Promise<void> {
    if (!ids.length || busy) {
      return;
    }

    setPhase({ name: "repairing" });
    let result: RepairResult;
    try {
      result = await repairArchive(archiveId, ids);
    } catch (reason) {
      setPhase({ name: "ready", problem: inlineError(reason) });
      return;
    }

    // A failed repair changes nothing. pysar_core rolls it back.
    if (result.error !== undefined) {
      setPhase({ name: "ready", problem: { message: result.error, details: result.details } });
      return;
    }

    showToast({ text: repairedToast(result.repaired), undo: undoOf(archiveId, result.undo) });
    onRepaired();
  }

  return { phase, check, chosen, ids, busy, choose, chooseOriginal, apply };
}
