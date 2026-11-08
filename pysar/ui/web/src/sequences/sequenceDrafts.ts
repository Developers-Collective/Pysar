// Open sequence drafts of a window, keyed by "<archive id>/<sound id>".
import type { EditorState } from '@codemirror/state';
import type { SequenceSource } from '../../shared/sequences';
import type { KeyboardPreferences } from './SequenceKeyboard';
import type { ScorePrefs } from './score/ScoreView';

export interface SequenceDraft {
  document: SequenceSource; text: string; baseline: string; entryLabel: string; baselineEntry: string;
  state?: EditorState; scroll?: number; entireFile?: boolean; focusSymbol?: string; keyboardOpen?: boolean; keyboardPreferences?: KeyboardPreferences;
  /** Cursor for an editor that rebuilds its state from text, like another window's (TabHandoff). */
  selection?: { anchor: number; head: number };
  /** Score zoom, open lanes and toggles, plus its share of the editor's height. */
  scorePrefs?: ScorePrefs; scoreShare?: number;
  /** Which panes show. Score alone shows as its bar. scoreOpen: false is the older form of 'code'. */
  layout?: EditorLayout; scoreOpen?: boolean;
  /** Whether the score and the code follow playback. */
  followCode?: boolean;
}
export type EditorLayout = 'both' | 'score' | 'code';
export const draftChanged = (draft: SequenceDraft) => draft.text !== draft.baseline || draft.entryLabel !== draft.baselineEntry;
export type SequenceDrafts = Map<string, SequenceDraft>;

/** Makes room for one more draft by evicting a clean one. Never evicts unapplied changes. */
export function makeRoom(drafts: SequenceDrafts) {
  if (drafts.size >= 12) {
    const disposable = [...drafts].find(([, item]) => !draftChanged(item));
    if (disposable) drafts.delete(disposable[0]);
    else throw new Error('Apply or revert an open draft before opening another sequence.');
  }
}

/** The view settings a replaced draft hands to its successor. */
export const shownAs = (was: SequenceDraft): Partial<SequenceDraft> => ({ entireFile: was.entireFile, focusSymbol: was.focusSymbol, keyboardOpen: was.keyboardOpen,
  keyboardPreferences: was.keyboardPreferences, scorePrefs: was.scorePrefs, scoreShare: was.scoreShare, layout: was.layout, scoreOpen: was.scoreOpen, followCode: was.followCode, scroll: was.scroll });

/** The archive's drafts with unapplied changes. */
export const openDraftsOf = (drafts: SequenceDrafts, archiveId: string) => [...drafts].filter(([id, d]) => id.startsWith(`${archiveId}/`) && draftChanged(d));
