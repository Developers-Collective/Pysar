import { useEffect, useState, useSyncExternalStore } from "react";
import type { PreviewNoteTrack } from "../../../shared/playback";
import type { SoundPlayer } from "../player/SoundPlayer";
import { type KeyboardPreferences, noTracks } from "./sequenceKeyboardModel";
import { hasKey } from "./trackColors";

/** The keys that the playing sound sounds right now. The piano lights them. */
export interface LiveKeys {
  /** Whether Live keys is on. While it's off, nothing lights up. */
  on: boolean;

  /** Turn Live keys on or off and keep the choice in the preferences. */
  setOn(on: boolean): void;

  /** The player's hex bitmask of the 128 keys that sound now, or "". */
  mask: string;

  /** The tracks that sound now, each with the keys it plays. */
  tracks: readonly PreviewNoteTrack[];

  /** The tracks that have sounded since the sound or its label changed. */
  seenTracks: readonly number[];

  /** Whether the playing sound sounds the MIDI note right now. */
  sounds(note: number): boolean;
}

/**
 * Follow the notes that the player sounds for one sound of an archive.
 *
 * Only that sound's notes count. While another sound plays or Live keys is
 * off, no key sounds.
 */
export function useLiveKeys({
  transport,
  documentId,
  soundId,
  focusLabel,
  preferences,
}: {
  transport: SoundPlayer;
  documentId: string;
  soundId: number;
  focusLabel: string;
  preferences: KeyboardPreferences;
}): LiveKeys {
  const [on, setOnState] = useState(preferences.live);

  const mask = useSyncExternalStore(transport.subscribe, () => {
    const state = transport.getSnapshot();
    return on && state.documentId === documentId && state.sound?.sound_id === soundId ? state.notes : "";
  });
  const tracks = useSyncExternalStore(transport.subscribe, () => {
    const state = transport.getSnapshot();
    return on && state.documentId === documentId && state.sound?.sound_id === soundId ? state.noteTracks : noTracks;
  });
  const [seenTracks, setSeenTracks] = useState<number[]>([]);

  useEffect(() => {
    setSeenTracks([]);
  }, [documentId, soundId, focusLabel]);

  useEffect(() => {
    setSeenTracks(seen =>
      tracks.some(({ track }) => !seen.includes(track))
        ? [...new Set([...seen, ...tracks.map(({ track }) => track)])].sort((a, b) => a - b)
        : seen,
    );
  }, [tracks]);

  function setOn(next: boolean) {
    preferences.live = next;
    setOnState(next);
  }

  return { on, setOn, mask, tracks, seenTracks, sounds: note => hasKey(mask, note) };
}
