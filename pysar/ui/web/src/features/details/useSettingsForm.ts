import { useEffect, useId, useRef, useState } from "react";
import type { ArchiveDocument } from "../../../shared/archives";
import type { EditResult } from "../../../shared/details";
import { useMounted } from "../../core/useMounted";
import { useInlineError } from "../../ui/notify/ErrorDetails";
import type { SoundPlayer } from "../player/SoundPlayer";
import { APPLIED, ARCHIVE_CLOSED, NO_CHANGES } from "./fieldWords";
import { buildPatch, type Draft, type FieldSpec, SILENT } from "./soundSettingsModel";

/**
 * The form of a sound's settings in Details. Each field keeps a draft until
 * Apply passes every change to send as one patch. send returns null when the
 * archive is closed.
 *
 * An edit that changes how the sound plays makes player play it again.
 */
export function useSettingsForm<T extends { soundId: number }>({
  archive,
  details,
  specs,
  baseline,
  player,
  send,
  onEdited,
}: {
  archive: ArchiveDocument;
  details: T;
  specs: FieldSpec[];
  baseline: Draft;
  player: SoundPlayer;
  send(patch: Record<string, unknown>): Promise<EditResult<T> | null>;
  onEdited(details: T): void;
}) {
  // The form's id. FormActions' Apply in the sidebar header submits it.
  const id = useId();
  const [draft, setDraft] = useState<Draft>(baseline);
  const [busy, setBusy] = useState(false);

  // The error of the last Apply, with the technical details the host sent.
  const [failure, setError] = useInlineError();
  const error = failure?.message ?? "";
  const [message, setMessage] = useState("");
  const mounted = useMounted();
  const pending = useRef(false);
  useEffect(() => {
    if (!archive.dirty) {
      setMessage("");
    }
  }, [archive.dirty]);
  const changed = specs.some(spec => draft[spec.key] !== baseline[spec.key]);
  function set(key: string, value: string | boolean) {
    setDraft(current => ({ ...current, [key]: value }));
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
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await send(built.patch);
      if (!result || "error" in result) {
        if (mounted.current) {
          setError(result && "error" in result ? result : ARCHIVE_CLOSED);
        }
        return;
      }
      if (result.changed && Object.keys(built.patch).some(key => !SILENT.has(key))) {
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

  // Reset the draft when the baseline changes after an edit or undo.
  const key = JSON.stringify(baseline);
  useEffect(() => {
    setDraft(baseline);
  }, [key]);
  return { id, draft, set, reset, changed, busy, error, errorDetails: failure?.details, message, apply };
}
