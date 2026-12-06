import { useEffect, useRef, useState } from "react";
import type { SequenceWave } from "../../../shared/sequenceWaves";
import { useMounted } from "../../core/useMounted";
import { inlineError } from "../../ui/notify/ErrorDetails";
import { waveLabel } from "../banks/bankRegionWords";
import { getSequenceWaves, playWave, replaceWave, stopWave } from "./sequenceWavesHost";
import { storedWave, waveKey } from "./sequenceWavesModel";
import { replaceFailed } from "./sequenceWavesWords";

/** A sequence sound's waves as the host listed them last. */
export interface ListedWaves {
  editRevision: number;
  complete: boolean;
  waves: SequenceWave[];
}

/** A sequence sound's waves and the replaces made while the sheet is open. */
export interface SequenceWavesState {
  /** null until the host has listed the waves. */
  listed: ListedWaves | null;

  /** Why the list or the last replace failed. */
  problem: string | null;

  /** The waveKey() of the wave whose file is picked or encoded right now. */
  busy: string | null;

  /** The waveKey() of every wave replaced so far. */
  replaced: ReadonlySet<string>;

  /** The archive's edit revision after each replace, oldest first. */
  edits: readonly number[];

  /** Ask for a file and replace wave with it. The list is read again after. */
  replace(wave: SequenceWave): Promise<void>;
}

/** List the waves that a sequence sound plays and replace them one by one. */
export function useSequenceWaves(sessionId: string, soundId: number): SequenceWavesState {
  const [listed, setListed] = useState<ListedWaves | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [replaced, setReplaced] = useState<ReadonlySet<string>>(new Set());
  const [edits, setEdits] = useState<readonly number[]>([]);
  const mounted = useMounted();

  async function load(): Promise<void> {
    const found = await getSequenceWaves(sessionId, soundId).catch((reason: unknown) => ({
      error: inlineError(reason).message,
    }));
    if (!mounted.current) {
      return;
    }

    if ("error" in found) {
      setProblem(found.error);
    } else {
      setListed(found);
    }
  }

  // Read the list once when the sheet opens. A replace reads it again.
  const loadOnce = useRef(load);
  useEffect(() => {
    void loadOnce.current();
  }, []);

  async function replace(wave: SequenceWave): Promise<void> {
    const stored = storedWave(wave);
    if (!stored || !listed || busy !== null) {
      return;
    }

    const key = waveKey(wave);
    setBusy(key);
    setProblem(null);
    try {
      const result = await replaceWave(sessionId, stored.archive, stored.index, listed.editRevision);
      if (!mounted.current) {
        return;
      }

      if ("error" in result) {
        setProblem(replaceFailed(waveLabel(wave), result.error));
      } else if (result.replaced) {
        setReplaced(before => new Set(before).add(key));
        if (result.editRevision !== undefined) {
          const edit = result.editRevision;
          setEdits(before => [...before, edit]);
        }

        await load();
      }
    } catch (reason) {
      if (mounted.current) {
        setProblem(replaceFailed(waveLabel(wave), inlineError(reason).message));
      }
    } finally {
      if (mounted.current) {
        setBusy(null);
      }
    }
  }

  return { listed, problem, busy, replaced, edits, replace };
}

/** Plays one wave of the list at a time, to tell the waves apart. */
export interface WaveAudition {
  /** The waveKey() of the wave that plays, or null. */
  playing: string | null;

  /** Play wave, or stop it when it is the one that plays. */
  toggle(wave: SequenceWave): void;
  stop(): void;
}

/** Play the waves of an archive one at a time. The wave stops on unmount. */
export function useWaveAudition(sessionId: string): WaveAudition {
  const [playing, setPlaying] = useState<string | null>(null);
  const token = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  function stop(): void {
    window.clearTimeout(timer.current);
    if (token.current !== null) {
      void stopWave(token.current).catch(() => {});
      token.current = null;
    }

    setPlaying(null);
  }

  function toggle(wave: SequenceWave): void {
    const stored = storedWave(wave);
    const key = waveKey(wave);
    const was = playing;
    stop();
    if (!stored || was === key) {
      return;
    }

    setPlaying(key);
    void playWave(sessionId, stored.archive, stored.index).then(
      started => {
        if (!started || "error" in started) {
          setPlaying(current => (current === key ? null : current));
          return;
        }

        token.current = started.token;

        // The host plays the wave once. The row's button turns back after.
        timer.current = window.setTimeout(() => setPlaying(null), started.duration * 1000);
      },
      () => setPlaying(current => (current === key ? null : current)),
    );
  }

  // The cleanup reaches the stop of the latest render through this ref.
  const latestStop = useRef(stop);
  latestStop.current = stop;

  useEffect(() => {
    return () => latestStop.current();
  }, []);

  return { playing, toggle, stop };
}
