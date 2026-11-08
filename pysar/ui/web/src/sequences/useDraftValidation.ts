import { useEffect, useRef, useState } from 'react';
import type { EditorView } from '@codemirror/view';
import type { SequenceValidation } from '../../shared/sequences';
import { errorMessage } from '../common';
import type { SequenceDraft } from './sequenceDrafts';

/** Has the host check the draft's text shortly after it stops changing.

    onChecked gets each result with the text it checked. The effect uses the onChecked of the
    render it ran in. */
export function useDraftValidation(archiveId: string, soundId: number, draft: SequenceDraft, revision: number, focusSymbol: string,
  view: React.RefObject<EditorView | null>, onChecked: (editor: EditorView, result: SequenceValidation, text: string) => void, setError: (message: string) => void) {
  const [validation, setValidation] = useState<SequenceValidation | null>(null);
  const validatedText = useRef<string | null>(null);
  const [checking, setChecking] = useState(true);
  // The host compiles in a process separate from audio. A newer revision always wins over an older response.
  useEffect(() => {
    let active = true, again = 0;
    const text = draft.text;
    const check = (attempt: number) => {
      void window.desktop.validateSequence(archiveId, soundId, text, focusSymbol).then(result => {
        if (!active || !view.current) return;
        if (!result) throw new Error('The sequence compiler is unavailable.');
        // superseded means a newer check overtook this one. If it was ours this effect is inactive.
        // If it came from elsewhere (another window's editor of the sound) check this text again.
        if (result.superseded) {
          if (attempt < 8) again = window.setTimeout(() => check(attempt + 1), 150 * (attempt + 1));
          else { setChecking(false); setValidation(null); }
          return;
        }
        validatedText.current = text;
        setValidation(result); setChecking(false);
        onChecked(view.current, result, text);
      }).catch(reason => { if (active) { setChecking(false); setValidation(null); setError(errorMessage(reason)); } });
    };
    const timer = setTimeout(() => check(0), validatedText.current === text ? 50 : 350);
    return () => { active = false; clearTimeout(timer); clearTimeout(again); };
  }, [archiveId, soundId, draft, revision, focusSymbol]);
  return { validation, checking, setChecking };
}
