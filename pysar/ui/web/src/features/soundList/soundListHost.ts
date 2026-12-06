import { host } from "../../core/hostBridge";

/** Tell the host that a sequence no longer has unsaved edits in a draft. */
export const clearSequenceDraft = (id: string, soundId: number): Promise<void> =>
  host("setSequenceDraft", id, soundId, false);
