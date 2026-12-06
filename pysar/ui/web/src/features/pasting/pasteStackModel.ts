import type { TransferSound } from "../../../shared/pasting";
import { cantGoIn, going, includedChoices } from "./pasteChoices";
import { type SheetState } from "./pasteSheetModel";
import { type StackSound } from "./SoundStack";

/**
 * The cards of the sheet's stack.
 *
 * Before the plan arrives, the cards are the transfer's sounds. After that
 * they are the included sounds, each with the type it becomes. When nothing
 * can go in, they are the sounds that aren't blocked. If every sound is
 * blocked, they are all sounds.
 *
 * quiet is true when no sound is included. The stack then shows the sounds
 * that could go, faded.
 */
export function stackOf(
  state: SheetState,
  transfer: readonly TransferSound[],
): { sounds: StackSound[]; quiet: boolean } {
  if (!state.plan || !state.choices) {
    return { sounds: [...transfer], quiet: false };
  }

  const { plan, choices } = state;
  if (cantGoIn(plan)) {
    const could = going(plan);
    return { sounds: could.length ? could : plan.sounds, quiet: false };
  }
  const chosen = includedChoices(plan, choices);
  if (!chosen.length) {
    return { sounds: going(plan), quiet: true };
  }

  return {
    sounds: chosen.map(({ sound, choice }) => ({
      name: sound.name,
      soundType: sound.soundType,
      becomes: choice.kind,
    })),
    quiet: false,
  };
}
