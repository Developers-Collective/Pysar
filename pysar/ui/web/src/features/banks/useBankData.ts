// Host data hooks for the Banks view: bank list, bank details, sequence usage,
// wave-picker choices and the cross-window program clipboard.

import { type Dispatch, type SetStateAction, useEffect, useState } from "react";
import type {
  BankClipboard,
  BankDetails,
  BankList,
  BankRow,
  BankUsage,
  BankWaveChoice,
  BankWaveChoices,
} from "../../../shared/banks";
import { keptAnswers, useHostFetch } from "../../core/useHostFetch";
import { archiveCache } from "../../core/workspace/archiveCaches";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { type InlineError, inlineError } from "../../ui/notify/ErrorDetails";
import { getBank, getBankClipboard, getBanks, getBankUsage, getBankWaveChoices, onArchiveChange } from "./bankHost";

export const LISTS_KEPT = 8;

export const lists = keptAnswers<BankList | null>(LISTS_KEPT);

/** Fetch the archive's banks, returning null when unsupported by the host. */
export function useBankList(archive: ArchiveTab): { list: BankList | null | undefined; error: string | null } {
  const { id, editRevision } = archive;
  const answer = useHostFetch<BankList | null>(id, String(editRevision), () => getBanks(id), {
    cache: lists,
  });

  return { list: answer.value, error: answer.error };
}

interface BankDataState {
  key: string;
  details: BankDetails | null;
  error: InlineError | null;
}

/**
 * Fetch one bank's details (programs, regions, waves and sound references).
 *
 * Returns the previous bank's details with current=false until the new bank
 * arrives so arrowing down the list does not flash an empty workspace.
 */
export function useBankDetails(
  archive: ArchiveTab,
  index: number,
): {
  details: BankDetails | null;
  current: boolean;
  error: InlineError | null;
} {
  const { id, editRevision } = archive;
  const [state, setState] = useState<BankDataState | null>(null);
  const key = `${id}/${index}`;

  // Asks again after an edit.
  useEffect(() => {
    let live = true;

    void getBank(id, index).then(
      details => {
        if (live) {
          setState({ key, details, error: null });
        }
      },
      (reason: unknown) => {
        if (live) {
          setState({ key, details: null, error: inlineError(reason) });
        }
      },
    );

    return () => {
      live = false;
    };
  }, [id, index, editRevision, key]);

  const current = state?.key === key;

  return {
    details: state?.details ?? null,
    current,
    error: current ? state.error : null,
  };
}

export const usages = archiveCache<Map<number, BankUsage | null>>();

// Debounce sequence-usage scans so arrowing past banks does not scan each one.
export const USAGE_SETTLE_MS = 400;

/**
 * Fetch which keys and programs of a bank are played by sequences.
 *
 * Waits until shown is true and refreshes whenever the archive changes.
 */
export function useBankUsage(archiveId: string, bankIndex: number, shown: boolean): BankUsage | null {
  const [state, setState] = useState<{ bank: number; usage: BankUsage | null } | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    return onArchiveChange(change => {
      if (change.id === archiveId) {
        setVersion(value => value + 1);
      }
    });
  }, [archiveId]);

  useEffect(() => {
    if (!shown) {
      return;
    }

    let live = true;
    const timer = window.setTimeout(() => {
      void getBankUsage(archiveId, bankIndex).then(
        usage => {
          if (!live) {
            return;
          }

          const kept = usages.get(archiveId) ?? new Map<number, BankUsage | null>();
          usages.set(archiveId, kept.set(bankIndex, usage));
          setState({ bank: bankIndex, usage });
        },
        () => {},
      );
    }, USAGE_SETTLE_MS);

    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [archiveId, bankIndex, shown, version]);

  return state?.bank === bankIndex ? state.usage : (usages.get(archiveId)?.get(bankIndex) ?? null);
}

/**
 * Track the shared bank-program clipboard across windows.
 *
 * Refetches on window focus so programs copied in another Pysar window show up.
 */
export function useBankClipboard(): {
  clipboard: BankClipboard | null;
  setClipboard: Dispatch<SetStateAction<BankClipboard | null>>;
} {
  const [clipboard, setClipboard] = useState<BankClipboard | null>(null);

  useEffect(() => {
    const refresh = (): void => {
      void getBankClipboard().then(setClipboard, () => {});
    };

    refresh();
    window.addEventListener("focus", refresh);

    return () => {
      window.removeEventListener("focus", refresh);
    };
  }, []);

  return { clipboard, setClipboard };
}

/** Fetch all waves available from the selected bank's wave archives. */
export function useBankWaveChoices(
  row: BankRow,
  details: BankDetails | null,
  archive: ArchiveTab,
): BankWaveChoice[] | null {
  const [choices, setChoices] = useState<{ key: string; answer: BankWaveChoices } | null>(null);
  const choicesKey = `${row.index}/${details?.editRevision ?? ""}`;

  useEffect(() => {
    let live = true;

    void getBankWaveChoices(archive.id, row.index).then(
      answer => {
        if (live) {
          setChoices({ key: choicesKey, answer });
        }
      },
      () => {},
    );

    return () => {
      live = false;
    };
  }, [archive.id, row.index, choicesKey]);

  return choices?.key === choicesKey ? choices.answer.waves : null;
}
