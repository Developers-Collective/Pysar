// Track layout UI for a sequence that becomes a stream.
//
// TracksLine sits in the sound's row and summarizes the layout and loop.
// StreamTracksPanel opens under it with one line per sequence track. Each line
// has a solo button and radios for the stream tracks and Leave out. A faint
// "next" column adds a stream track. Wii streams have up to eight stereo tracks
// that the game can fade one by one. Presets like Drums apart are for that.
// DS streams have one track, so the panel is just an include list.
//
// Layout logic is in streamLayout.ts. sequenceTracks.ts fetches tracks and
// trackAudition.ts plays them.

import { createContext, useContext, useEffect, useSyncExternalStore } from "react";
import type { PastePlan, PasteSoundPlan } from "../../../shared/pasting";
import type { SoundChoice } from "./pasteChoices";
import type { LayoutAction } from "./pasteSheetModel";
import type { SequenceTracksStore, TracksEntry } from "./sequenceTracks";
import { heardIn, type TrackAudition } from "./trackAudition";

/** Shared by the sheet's rows: the track store and solo playback. */
export interface SheetTracks {
  store: SequenceTracksStore;

  /** Null without a sound player. */
  audition: TrackAudition | null;
}

export const SheetTracksContext = createContext<SheetTracks | null>(null);

export const noSubscribe = () => () => {};

/**
 * The sound's entry in the track store, or undefined while nobody has asked
 * for its tracks.
 *
 * Set want to fetch the tracks. Set soon as well to fetch them ahead of the
 * other sounds in the queue.
 */
export function useTracksEntry(sound: PasteSoundPlan, want: boolean, soon = false): TracksEntry | undefined {
  const store = useContext(SheetTracksContext)?.store ?? null;
  const entry = useSyncExternalStore(store?.subscribe ?? noSubscribe, () => store?.get(sound.soundId, sound.name));
  useEffect(() => {
    if (want && store) {
      store.request(sound.soundId, sound.name, soon);
    }
  }, [want, soon, store, sound.soundId, sound.name]);
  return entry;
}

/** The sound's track that plays solo right now, or null. */
export function useHeard(soundId: number): { track: number; loading: boolean } | null {
  const audition = useContext(SheetTracksContext)?.audition ?? null;
  const snapshot = useSyncExternalStore(audition?.subscribe ?? noSubscribe, audition?.snapshot ?? (() => ""));
  return heardIn(snapshot, soundId);
}

/** The props that the track layout panel and its grid share. */
export interface PanelProps {
  id: string;
  plan: PastePlan;
  sound: PasteSoundPlan;
  choice: SoundChoice;

  /** False while pasting. */
  editable: boolean;
  dispatch(action: LayoutAction): void;
}
