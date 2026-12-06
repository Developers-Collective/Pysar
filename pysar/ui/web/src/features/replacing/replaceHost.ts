// Host RPC calls for replacing a sound's audio or sequence notes.

import { host } from "../../core/hostBridge";
import type { LoopChoice, ReplaceChoices, ReplacePlan, ReplaceResult, ReplaceUndo } from "./replaceTypes";

export const planReplace = (sessionId: string, soundId: number, path: string | null): Promise<ReplacePlan | null> =>
  host("planReplace", sessionId, soundId, path);

export const applyReplace = (
  sessionId: string,
  soundId: number,
  path: string,
  choices: ReplaceChoices,
  revision: number,
): Promise<ReplaceResult> => host("applyReplace", sessionId, soundId, path, choices, revision);

/**
 * Prepare a decoded audio file to play with a loop. The token plays it like
 * a plan's audition token does.
 */
export const auditionReplace = (
  sessionId: string,
  path: string,
  loop: LoopChoice,
): Promise<{ token: string } | { error: string }> => host("auditionReplace", sessionId, path, loop);

export const undoReplace = (sessionId: string, revision: number): Promise<ReplaceUndo> =>
  host("undoReplace", sessionId, revision);
