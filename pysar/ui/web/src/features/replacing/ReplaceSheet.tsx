// The replace sheet: the current and the new audio side by side, with a
// switch to play either. The sheet also offers the choice for a shared stream
// file and one line per check of what the game notices. Encoding, loop and
// where the audio is stored sit under Details. Cancel changes nothing. Replace
// makes one edit and the toast offers Undo. The sheet is built from the shared
// sheet kit, like the export sheet.
//
// A dropped file shows the sheet at once. Its facts fill in when the host has
// read the file. Without a dropped file the host's file picker comes first.
// Space plays and pauses, Enter replaces and Esc cancels.

import { useContext, useEffect, useState } from "react";
import { inlineError } from "../../ui/notify/ErrorDetails";
import { errorToast, showToast } from "../../ui/notify/Toasts";
import { SoundPlayerContext } from "../player/playerContext";
import { type LoopDraft, loopChoice, loopDraft, loopFails, withLoop } from "./loopEditModel";
import { Sheet } from "./ReplacementSheet";
import { applyReplace, planReplace, undoReplace } from "./replaceHost";
import { type ReplacePhase, replacedText } from "./replaceModel";
import type { ReplaceChoices, ReplacePlan, ReplaceResult } from "./replaceTypes";
import { useLoopAudition } from "./useLoopAudition";
import { useAudition } from "./useReplacementAudition";

/** The archive and sound to replace, and the file dropped on it if any. */
export interface ReplaceRequest {
  sessionId: string;
  soundId: number;

  /** A dropped file. Without one the host asks for it first. */
  path?: string;
}

/**
 * The Replace sheet for one request. It asks the host for a plan, keeps the
 * user's choices and makes the edit. onClose also runs when the user cancels
 * the file picker.
 */
export function ReplaceSheet({ request, onClose }: { request: ReplaceRequest; onClose(): void }) {
  const player = useContext(SoundPlayerContext);
  const [plan, setPlan] = useState<ReplacePlan | null>(null);
  const [phase, setPhase] = useState<ReplacePhase>({ name: "loading" });
  const [only, setOnly] = useState(true);
  const [encoding, setEncoding] = useState<string | null>(null);
  const [loop, setLoop] = useState<LoopDraft | null>(null);
  const [regions, setRegions] = useState<string | null>(null);
  const { sessionId, soundId, path } = request;

  // The loop set in the sheet. The new audio plays with it, and the facts
  // and the check line show it. Fields that set no loop keep the last one.
  const chosen = plan?.loopEdit && loop ? loopChoice(plan.loopEdit, loop) : undefined;
  const loopError = loopFails(chosen) ? chosen.error : null;
  const loopSet = loopFails(chosen) ? undefined : chosen;
  const token = useLoopAudition(sessionId, plan?.loopEdit && plan.audition ? plan.path : null, loopSet);
  const shown = plan && withLoop(plan, loopSet, token);
  const audition = useAudition(player, sessionId, soundId, shown);

  function adopt(found: ReplacePlan) {
    setPlan(found);
    setEncoding(found.encoding);
    setLoop(found.loopEdit ? loopDraft(found.loopEdit) : null);
    setRegions(found.regions?.default ?? null);
    setPhase({ name: "ready", problem: null });
  }

  useEffect(() => {
    let current = true;
    planReplace(sessionId, soundId, path ?? null).then(
      found => {
        if (!current) {
          return;
        }

        if (found) {
          adopt(found);
        } else {
          onClose();
        }
      },
      (reason: unknown) => {
        if (current) {
          setPhase(failed(reason));
        }
      },
    );
    return () => {
      current = false;
    };
  }, [sessionId, soundId, path, onClose]);

  // Without a dropped file the host's file picker is open until a plan comes.
  // The sheet stays hidden until then. A dropped file shows the sheet while
  // the host reads it.
  if (!plan && phase.name === "loading" && !path) {
    return null;
  }

  return (
    <Sheet
      request={request}
      plan={shown}
      phase={phase}
      only={only}
      encoding={encoding}
      loop={loop}
      loopSet={loopSet}
      loopError={loopError}
      regions={regions}
      audition={audition}
      onOnly={setOnly}
      onEncoding={setEncoding}
      onLoop={setLoop}
      onRegions={setRegions}
      onClose={close}
      onApply={() => {
        if (plan) {
          void apply(plan);
        }
      }}
      onChooseOther={() => {
        void chooseOther();
      }}
    />
  );

  function close() {
    audition.leave();
    onClose();
  }

  async function chooseOther() {
    const before = phase;
    setPhase({ name: "choosing" });
    let found: ReplacePlan | null;
    try {
      found = await planReplace(sessionId, soundId, null);
    } catch (reason) {
      setPhase(failed(reason));
      return;
    }
    if (!found) {
      setPhase(before);
      return;
    }
    audition.leave();
    adopt(found);
  }

  async function apply(shown: ReplacePlan) {
    setPhase({ name: "applying" });
    const split = Boolean(shown.shared?.canSplit) && only;
    const choices: ReplaceChoices = {
      only: split,
      encoding,
      regions,
      ...(loopSet === undefined ? {} : { loop: loopSet }),
    };
    let result: ReplaceResult;
    try {
      result = await applyReplace(sessionId, soundId, shown.path, choices, shown.revision);
    } catch (reason) {
      setPhase(failedAgain(reason));
      return;
    }
    if ("error" in result && result.error !== undefined) {
      // The archive may have changed since the plan was made. Load a fresh
      // plan for the next try.
      const fresh = await planReplace(sessionId, soundId, shown.path).catch(() => null);
      if (fresh) {
        setPlan(fresh);
      }
      setPhase(failedAgain(result));
      return;
    }
    if (!result.replaced) {
      close();
      return;
    }

    // Anything of this sound that still plays is the old audio. Stop it.
    audition.stop();
    onClose();
    player?.invalidateSound(sessionId, soundId);
    const edit = result.editRevision;
    showToast({ text: replacedText(shown, result.ownPath !== null), undo: () => undo(edit) });
  }

  function undo(edit: number) {
    undoReplace(sessionId, edit).then(
      answer => {
        if (answer.error !== undefined) {
          showToast(errorToast(answer));
        } else {
          player?.invalidateSound(sessionId, soundId);
        }
      },
      (reason: unknown) => showToast(errorToast(reason)),
    );
  }
}

/** Build a failed-read phase with technical error details. */
function failed(reason: unknown): ReplacePhase {
  const { message, details } = inlineError(reason);
  return { name: "failed", message, details };
}

/** Restore the ready phase after an edit fails, keeping its error details. */
function failedAgain(reason: unknown): ReplacePhase {
  const { message, details } = inlineError(reason);
  return { name: "ready", problem: message, details };
}
