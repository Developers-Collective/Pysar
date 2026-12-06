import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ArchiveDocument } from "../../../shared/archives";
import type { BankDetails, BankProgram, BankRegion, BankRegionEdit } from "../../../shared/banks";
import { useMounted } from "../../core/useMounted";
import { useInlineError } from "../../ui/notify/ErrorDetails";
import { parseKey, splitTune } from "../details/numberEntry";
import type { Draft } from "../details/soundSettingsModel";
import { editBankRegions } from "./bankHost";
import { baselineOf, sharedEffects, storesOf, valueOf } from "./bankInspectorModel";
import { tuneParts } from "./banksModel";
import { APPLIED, NO_CHANGES, RELEASE_UNREAD } from "./banksWords";
import { useEnvelopeSnap } from "./JAudioInstrument";
import { regionEdits } from "./regionFormModel";

/**
 * Manage draft state, validation and submission for editing selected bank
 * regions in Details.
 */
export function useRegionForm({
  archive,
  details,
  program,
  picked,
  regions,
}: {
  archive: ArchiveDocument;
  details: BankDetails;
  program: BankProgram;
  picked: number[];
  regions: BankRegion[];
}) {
  const id = useId();
  const stores = storesOf(details, program);
  const locked = details.editProblem !== null;
  const baseline = useMemo(() => baselineOf(regions), [regions]);
  const [draft, setDraft] = useState<Draft>(baseline);

  const effectsBaseline = useMemo(() => sharedEffects(regions), [regions]);
  const [effects, setEffects] = useState(effectsBaseline);
  const [busy, setBusy] = useState(false);

  const [failure, setError] = useInlineError();
  const [message, setMessage] = useState("");
  const [notes, setNotes] = useState<string[]>([]);
  const mounted = useMounted();
  const pending = useRef(false);
  const snap = useEnvelopeSnap(archive, details, program, picked, setDraft);

  const baselineKey = JSON.stringify([baseline, effectsBaseline]);
  useEffect(() => {
    setDraft(baseline);
    setEffects(effectsBaseline);
  }, [baselineKey]);

  const effectsChanged = JSON.stringify(effects) !== JSON.stringify(effectsBaseline);
  const changed = Object.keys(baseline).some(key => draft[key] !== baseline[key]) || effectsChanged;

  const clear = (): void => {
    setError("");
    setMessage("");
    setNotes([]);
  };

  const set = (key: string, value: string | boolean): void => {
    setDraft(current => ({ ...current, [key]: value }));
    clear();
  };

  const reset = (): void => {
    setDraft(baseline);
    setEffects(effectsBaseline);
    clear();
  };

  const releaseChanged = (): boolean => draft["entry.release"] !== baseline["entry.release"];

  // JAudio drum keys store discrete release levels. Snap to the nearest
  // storable value when focus leaves the release field.
  const snapRelease = (): void => {
    if (stores.envelope === "release" && releaseChanged()) {
      void snap(draft, regions[0]!.envelope);
    }
  };

  function edits(nextDraft: Draft): BankRegionEdit[] | string {
    return regionEdits({ baseline, regions, picked, stores, effectsChanged, effects }, nextDraft);
  }

  async function apply(): Promise<void> {
    if (pending.current || !changed || locked) {
      return;
    }

    const problem = edits(draft);
    if (typeof problem === "string") {
      setError(problem);
      return;
    }

    pending.current = true;
    setBusy(true);
    clear();

    try {
      const snapped =
        stores.envelope === "release" && releaseChanged() ? await snap(draft, regions[0]!.envelope) : draft;
      if (!snapped) {
        throw new Error(RELEASE_UNREAD);
      }

      const built = edits(snapped);
      if (typeof built === "string") {
        setError(built);
        return;
      }

      const result = await editBankRegions(archive.id, details.index, program.number, details.editRevision, built);
      if (!mounted.current) {
        return;
      }

      if ("error" in result) {
        setError(result.error);
      } else {
        setMessage(result.changed ? APPLIED : NO_CHANGES);
        setNotes(result.notes ?? []);
      }
    } catch (reason) {
      if (mounted.current) {
        setError(reason);
      }
    } finally {
      pending.current = false;
      if (mounted.current) {
        setBusy(false);
      }
    }
  }

  const tidyKey = (text: string): void => {
    const key = parseKey(text);
    if (key !== null && String(key) !== text.trim()) {
      set("rootKey", String(key));
    }
  };

  const tidyTune = (text: string): void => {
    const typed = Number(text);
    if (!text.trim() || !Number.isFinite(typed) || Number.isInteger(typed)) {
      return;
    }

    const currentCents = valueOf(draft, "cents") ?? tuneParts(regions[0]!.tune).cents;
    const split = splitTune(typed, currentCents);
    if (split) {
      setDraft(current => ({ ...current, semitones: String(split.semitones), cents: String(split.cents) }));
    }
  };

  return {
    id,
    locked,
    baseline,
    draft,
    effects,
    setEffects,
    busy,
    failure,
    message,
    notes,
    changed,
    clear,
    set,
    reset,
    snapRelease,
    apply,
    tidyKey,
    tidyTune,
  };
}
