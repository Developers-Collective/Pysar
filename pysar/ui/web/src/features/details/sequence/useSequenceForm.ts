// The form of a sequence's settings in Details: its field specs, draft and
// applying changes as one edit.

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ArchiveDocument } from "../../../../shared/archives";
import type { SequenceDetails, SequenceEntryPatch } from "../../../../shared/sequences";
import { useInlineError } from "../../../ui/notify/ErrorDetails";
import type { SoundPlayer } from "../../player/SoundPlayer";
import { APPLIED, ARCHIVE_CLOSED, NO_CHANGES } from "../../sequenceEditor/editorWords";
import { hex, hexOf } from "../../sequenceEditor/sequenceFacts";
import { editSequenceEntry } from "../detailsHost";
import { GAME_SWITCHES } from "../fieldWords";
import { buildPatch, type Draft, type FieldSpec } from "../soundSettingsModel";
import { HINTS, KEEP_PRIORITY } from "./inspectorWords";

export { hex, hexOf };

export const FULL = 127;

// The sound library's default priority.
export const DEFAULT_PRIORITY = 64;

export const SPECS: FieldSpec[] = [
  { key: "volume", label: "Volume", kind: "int", max: 255, hint: HINTS.volume },
  { key: "priority", label: "Priority", kind: "int", hint: HINTS.priority },
  { key: "playerId", label: "Player", kind: "int", min: -1, max: 0xffffffff },
  {
    key: "channelPriority",
    label: "Channel priority",
    kind: "int",
    hint: HINTS.channelPriority,
  },
  { key: "releasePriorityFix", label: KEEP_PRIORITY, kind: "bool", hint: HINTS.releasePriorityFix },
  { key: "gameSwitches", label: "Game switches", kind: "int", max: 0xffffffff, hex: true, hint: GAME_SWITCHES },
];

// Settings that don't change how a preview sounds. Changing them doesn't
// restart the player.
export const SILENT = new Set(["playerId", "priority", "channelPriority", "releasePriorityFix", "gameSwitches"]);

/**
 * The form's initial values. Banks are keyed by slot ("bank.0"), with "" for
 * none.
 */
export function baselineOf(details: SequenceDetails): Draft {
  const draft: Draft = {
    volume: String(details.volume),
    priority: String(details.priority),
    playerId: String(details.playerId),
    channelPriority: String(details.channelPriority),
    entryLabel: details.entryLabel ?? "",
  };
  if (details.releasePriorityFix !== null) {
    draft.releasePriorityFix = details.releasePriorityFix;
  }
  if (details.gameSwitches !== null && details.gameSwitches !== undefined) {
    draft.gameSwitches = String(details.gameSwitches);
  }
  for (let slot = 0; slot < details.bankSlots; slot++) {
    draft[`bank.${slot}`] = String(details.bankIds[slot] ?? "");
  }

  return draft;
}

/**
 * The form of a sequence's settings in Details. Each field keeps a draft until
 * Apply sends every change as one edit.
 */
export function useSequenceForm({
  archive,
  details,
  player,
  onEdited,
}: {
  archive: ArchiveDocument;
  details: SequenceDetails;
  player: SoundPlayer;
  onEdited(details: SequenceDetails): void;
}) {
  // FormActions' Apply button in the header submits the form by this id.
  const id = useId();
  const specs = useMemo(
    () =>
      SPECS.filter(spec => spec.key !== "releasePriorityFix" || details.releasePriorityFix !== null)

        // Only JAudio sound tables have game switches.
        .filter(
          spec => spec.key !== "gameSwitches" || (details.gameSwitches !== null && details.gameSwitches !== undefined),
        )
        .map(spec => (spec.key === "gameSwitches" ? { ...spec, max: details.maxGameSwitches ?? 0xffffffff } : spec))

        // JAudio sound tables store priority in a byte.
        .map(spec => (spec.key === "priority" ? { ...spec, max: details.maxPriority ?? 127 } : spec)),
    [details],
  );
  const baseline = useMemo(() => baselineOf(details), [details]);
  const [draft, setDraft] = useState<Draft>(baseline);
  const [busy, setBusy] = useState(false);

  // The error of the last Apply, with the technical details the host sent.
  const [failure, setError] = useInlineError();
  const error = failure?.message ?? "";
  const [message, setMessage] = useState("");
  const mounted = useRef(false);
  const pending = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!archive.dirty) {
      setMessage("");
    }
  }, [archive.dirty]);

  // Reset the fields whenever the baseline changes after an edit or undo.
  const key = JSON.stringify(baseline);
  useEffect(() => {
    setDraft(baseline);
  }, [key]);

  const changed = Object.keys(baseline).some(name => draft[name] !== baseline[name]);
  const banks = (from: Draft) =>
    Array.from({ length: details.bankSlots }, (_, slot) => String(from[`bank.${slot}`] ?? ""));

  function set(name: string, value: string | boolean) {
    setDraft(current => ({ ...current, [name]: value }));
    setError("");
    setMessage("");
  }

  function reset() {
    setDraft(baseline);
    setError("");
    setMessage("");
  }

  async function apply() {
    if (pending.current || !changed) {
      return;
    }

    const built = buildPatch(specs, draft, baseline);
    if ("error" in built) {
      setError(built.error);
      return;
    }

    const patch = built.patch as SequenceEntryPatch;
    const chosen = banks(draft);
    if (chosen.some((bank, slot) => bank !== baseline[`bank.${slot}`])) {
      patch.bankIds = chosen.map(bank => (bank === "" ? null : Number(bank)));
    }
    if (draft.entryLabel !== baseline.entryLabel && draft.entryLabel) {
      patch.entryLabel = String(draft.entryLabel);
    }

    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await editSequenceEntry(archive.id, details.soundId, patch);
      if (!result || "error" in result) {
        if (mounted.current) {
          setError(result && "error" in result ? result : ARCHIVE_CLOSED);
        }
        return;
      }

      if (result.changed && Object.keys(patch).some(name => !SILENT.has(name))) {
        player.replay(archive.id, details.soundId);
      }
      if (mounted.current) {
        onEdited(result.details);
        setMessage(result.changed ? APPLIED : NO_CHANGES);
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

  return {
    id,
    specs,
    draft,
    baseline,
    set,
    reset,
    changed,
    busy,
    error,
    errorDetails: failure?.details,
    message,
    apply,
  };
}
