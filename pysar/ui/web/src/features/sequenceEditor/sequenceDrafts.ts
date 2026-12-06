// Open sequence drafts of a window, keyed by "<archive id>/<sound id>".

import type { EditorState } from "@codemirror/state";
import type { SequenceSource } from "../../../shared/sequences";
import { OPEN_DRAFT_CONFLICT } from "./editorWords";
import type { ScorePrefs } from "./score/scoreViewTypes";
import type { KeyboardPreferences } from "./sequenceKeyboardModel";

/** Unsaved sequence text and view state retained across tab switches. */
export interface SequenceDraft {
  document: SequenceSource;
  text: string;
  baseline: string;
  entryLabel: string;
  baselineEntry: string;
  state?: EditorState;
  scroll?: number;
  entireFile?: boolean;
  focusSymbol?: string;
  keyboardOpen?: boolean;
  keyboardPreferences?: KeyboardPreferences;

  /**
   * The cursor for an editor that rebuilds its state from the text. Another
   * window does that after a tab moves there (TabHandoff).
   */
  selection?: { anchor: number; head: number };

  /**
   * scorePrefs holds the score's zoom, its open lanes and its toggles.
   * scoreShare is the score's share of the editor's height.
   */
  scorePrefs?: ScorePrefs;
  scoreShare?: number;

  /**
   * Which panes show. With the code alone, the score shrinks to its bar.
   * scoreOpen: false is the older form of 'code'.
   */
  layout?: EditorLayout;
  scoreOpen?: boolean;

  /** Whether the score and the code follow playback. */
  followCode?: boolean;
}
export type EditorLayout = "both" | "score" | "code";
export const draftChanged = (draft: SequenceDraft) =>
  draft.text !== draft.baseline || draft.entryLabel !== draft.baselineEntry;
export type SequenceDrafts = Map<string, SequenceDraft>;

/**
 * Make room for one more draft when 12 are open. The oldest draft without
 * unapplied changes is dropped. When every draft has unapplied changes, this
 * throws an Error with OPEN_DRAFT_CONFLICT as its message.
 */
export function makeRoom(drafts: SequenceDrafts) {
  if (drafts.size >= 12) {
    const disposable = [...drafts].find(([, item]) => !draftChanged(item));
    if (disposable) {
      drafts.delete(disposable[0]);
    } else {
      throw new Error(OPEN_DRAFT_CONFLICT);
    }
  }
}

/** The view settings a replaced draft hands to its successor. */
export const shownAs = (was: SequenceDraft): Partial<SequenceDraft> => ({
  entireFile: was.entireFile,
  focusSymbol: was.focusSymbol,
  keyboardOpen: was.keyboardOpen,
  keyboardPreferences: was.keyboardPreferences,
  scorePrefs: was.scorePrefs,
  scoreShare: was.scoreShare,
  layout: was.layout,
  scoreOpen: was.scoreOpen,
  followCode: was.followCode,
  scroll: was.scroll,
});

/** The archive's drafts with unapplied changes. */
export const openDraftsOf = (drafts: SequenceDrafts, archiveId: string) =>
  [...drafts].filter(([id, d]) => id.startsWith(`${archiveId}/`) && draftChanged(d));
