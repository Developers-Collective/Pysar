import { useEffect, useRef, useState } from 'react';
import type { SequenceApplyRequest } from '../../../shared/sequences';
import { errorMessage } from '../../common';
import { askHost } from '../askHost';
import { buildModel, type ScoreModel } from './scoreModel';
import type { ScoreStatus } from './ScoreView';

// Fetches the score for the draft from the shown label (getSequenceScore), shortly after the code
// last changed and checked out. The previous score stays dimmed until a newer one arrives.
// Superseded answers are dropped. A draft with mistakes keeps the last score, paused.

export type ScoreRequest = Required<SequenceApplyRequest>;
export interface ScoreState {
  status: ScoreStatus; model: ScoreModel | null; message: string;
  /** The text the score's line numbers refer to. */
  source: string | null;
}
export type ScoreResult = ScoreState & { retry(): void };

const SETTLE_MS = 220;
const MISTAKE = /^Line \d+:/;

/** request is null while the MML has mistakes. invalid then holds the message. */
export function useSequenceScore(archiveId: string, soundId: number, request: ScoreRequest | null, editRevision: number,
  publicLabels: () => Set<string>, invalid: string): ScoreResult {
  const [state, setState] = useState<ScoreState>({ status: 'loading', model: null, message: '', source: null });
  const first = useRef(true);
  // Bumped by retry().
  const [attempt, setAttempt] = useState(0);
  const key = request ? `${request.focusLabel}\0${request.entryLabel}\0${request.fingerprint}\0${editRevision}\0${attempt}\0${request.source}` : null;
  useEffect(() => {
    if (!request) {
      setState(old => ({ ...old, status: 'stale', message: invalid || 'MML has errors' }));
      return;
    }
    setState(old => old.model ? { ...old, status: 'updating' } : { ...old, status: 'loading' });
    const delay = first.current ? 0 : SETTLE_MS;
    first.current = false;
    return askHost(() => window.desktop.getSequenceScore(archiveId, soundId, request), delay, result => {
      // Superseded twice, or the host has no scores.
      if (!result) setState(old => old.model ? { ...old, status: 'ready' } : { status: 'missing', model: null, message: '', source: null });
      else if ('error' in result) {
        const mistake = MISTAKE.test(result.error);
        setState(old => ({ ...old, status: mistake ? 'stale' : 'error', message: result.error }));
      } else setState({ status: 'ready', model: buildModel(result, publicLabels()), message: '', source: request.source });
    }, reason => setState(old => ({ ...old, status: old.model ? 'error' : 'missing', message: errorMessage(reason) })));
  }, [archiveId, soundId, key]);
  useEffect(() => {
    if (!request && invalid) setState(old => old.status === 'stale' ? { ...old, message: invalid } : old);
  }, [invalid, request]);
  return { ...state, retry: () => { first.current = true; setAttempt(n => n + 1); } };
}
