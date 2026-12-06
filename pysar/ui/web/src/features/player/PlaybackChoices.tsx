import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import type { PreviewNoteTrack, PreviewOptions, PreviewSelection } from "../../../shared/playback";
import { clamp } from "../../core/common";
import { DiceIcon, MixerIcon } from "../../ui/icons";
import { channelsTitle } from "../details/fieldWords";
import { ChoicePopover } from "./ChoicePopover";
import styles from "./PlayerBar.module.css";
import type { PlayerState } from "./playerTypes";
import {
  FIRST_VARIATION,
  MUTE_OR_SOLO,
  muteLabel,
  muteTitle,
  NO_VARIATION,
  soloLabel,
  soloTitle,
  tracksHeard,
  tracksHeardTitle,
  variationCount,
  variationTitle,
} from "./playerWords";
import type { SoundPlayer } from "./SoundPlayer";

// How long in ms a waiting sound stays in the player before its choices load.
const SETTLE_MS = 250;

type Choice = "tracks" | "variations";

interface ChoiceProps {
  player: SoundPlayer;
  state: PlayerState;
  options: PreviewOptions;
  open: boolean;
  onToggle(): void;
}

/**
 * A variation in the picker. The first one has no ID. It plays the sound as
 * the game starts it.
 */
interface VariationItem {
  id?: string;
  label: string;
  description: string;
}

/**
 * Track and variation choices for the player's sound. Each is a small button
 * beside Loop that opens a popover, so the position slider keeps its room.
 * The buttons appear once the host reports options for the sound.
 */
export function PlaybackChoices({ player, state }: { player: SoundPlayer; state: PlayerState }) {
  // A popover stays open until its button or Escape closes it. It stays open
  // across sounds and shows the next sound's choices once it has them.
  const [open, setOpen] = useState<Choice | null>(null);

  // Ask the player for the sound's choices. The effect also reruns when the
  // options are cleared. An edit clears them without changing the status.
  //
  // A sound that only waits in the player asks once the selection settles.
  // Arrowing through the list then asks for one sound, not for every row. The
  // player reads the sound's length first, since the host's search for
  // variations would slow that reading down.
  const waiting = state.status === "idle";
  const timed = !state.timing;
  useEffect(() => {
    if (!waiting) {
      player.prepareOptions();
      return;
    }

    if (!timed) {
      return;
    }

    const timer = window.setTimeout(() => player.prepareOptions(), SETTLE_MS);

    return () => window.clearTimeout(timer);
  }, [player, state.documentId, state.sound?.sound_id, state.status, state.options, waiting, timed]);

  const options = state.options;
  if (!options) {
    return null;
  }

  const toggle = (choice: Choice) => setOpen(current => (current === choice ? null : choice));

  return (
    <>
      {options.tracks.length > 1 && (
        <TrackMixer
          player={player}
          state={state}
          options={options}
          open={open === "tracks"}
          onToggle={() => toggle("tracks")}
        />
      )}
      {options.variations.length > 0 && (
        <VariationPicker
          player={player}
          state={state}
          options={options}
          open={open === "variations"}
          onToggle={() => toggle("variations")}
        />
      )}
    </>
  );
}

/** The Tracks button and its popover, a mixer that mutes and solos tracks. */
function TrackMixer({ player, state, options, open, onToggle }: ChoiceProps) {
  const tracks = options.tracks;
  const all = tracks.map(track => track.id);
  const heard = state.selection.tracks ?? all;
  const subset = heard.length < all.length;
  const sequence = state.sound?.sound_type === "SEQ";

  // A sequence's track lights up while it has keys down.
  const sounding = useMemo(() => tracksWithKeysDown(state.noteTracks), [state.noteTracks]);

  // The tracks heard before a solo. Ending the solo brings them back, like on
  // a mixer. Soloing another track keeps this memory. Muting a track or Hear
  // all forgets it.
  const soundKey = `${state.documentId}/${state.sound?.sound_id}/${state.selection.sequenceDraft ?? ""}`;
  const beforeSolo = useRef<{ sound: string; tracks: number[] } | null>(null);
  const remembered = () => (beforeSolo.current?.sound === soundKey ? beforeSolo.current.tracks : null);

  function hear(next: number[]) {
    const sorted = all.filter(id => next.includes(id));
    if (!sorted.length) {
      return;
    }

    const picked = sorted.length === all.length ? undefined : sorted;
    player.selectPlayback(withChoices(state.selection, picked, state.selection.variation));
  }

  function mute(id: number) {
    beforeSolo.current = null;
    const next = heard.includes(id) ? heard.filter(other => other !== id) : [...heard, id];
    hear(next);
  }

  function solo(id: number) {
    if (heard.length === 1 && heard[0] === id) {
      const before = remembered() ?? all;
      beforeSolo.current = null;
      hear(before);
      return;
    }

    if (!remembered()) {
      beforeSolo.current = { sound: soundKey, tracks: heard };
    }

    hear([id]);
  }

  function hearAll() {
    beforeSolo.current = null;
    hear(all);
  }

  return (
    <ChoicePopover
      label="Tracks"
      title={subset ? tracksHeardTitle(heard.length, tracks.length) : MUTE_OR_SOLO}
      active={subset}
      badge={subset ? String(heard.length) : null}
      icon={<MixerIcon />}
      open={open}
      onToggle={onToggle}
    >
      <div className={styles.choiceHeader}>
        <div>
          <strong>Tracks</strong>
          <span>{tracksHeard(heard.length, tracks.length)}</span>
        </div>
        <button type="button" className={styles.choiceAction} disabled={!subset} onClick={hearAll}>
          Hear all
        </button>
      </div>
      {/* Many tracks take two columns, so the list doesn't scroll. */}
      <div className={styles.mixer} data-columns={tracks.length > 8 ? 2 : 1} role="group" aria-label="Tracks">
        {tracks.map(track => {
          const muted = !heard.includes(track.id);
          const soloed = heard.length === 1 && heard[0] === track.id && all.length > 1;
          return (
            <div key={track.id} className={styles.strip} data-muted={muted}>
              {sequence ? (
                <span className={styles.led} data-on={!muted && sounding.has(track.id)} aria-hidden="true" />
              ) : (
                <span className={styles.channels} title={channelsTitle(track.channels)}>
                  {channelMark(track.channels.length)}
                </span>
              )}
              <span className={styles.stripName}>{track.label}</span>
              <button
                type="button"
                className={styles.mute}
                aria-pressed={muted}
                aria-label={muteLabel(track.label)}
                title={muteTitle(track.label, muted)}
                disabled={!muted && heard.length === 1}
                onClick={() => mute(track.id)}
              >
                M
              </button>
              <button
                type="button"
                className={styles.solo}
                aria-pressed={soloed}
                aria-label={soloLabel(track.label)}
                title={soloTitle(track.label, soloed)}
                onClick={() => solo(track.id)}
              >
                S
              </button>
            </div>
          );
        })}
      </div>
    </ChoicePopover>
  );
}

/** The Variations button and its popover, a list that plays the picked one. */
function VariationPicker({ player, state, options, open, onToggle }: ChoiceProps) {
  // Variation 1 is the sound as the game starts it, without any of the game's
  // choices.
  const items = useMemo<VariationItem[]>(
    () => [{ label: "Variation 1", description: FIRST_VARIATION }, ...options.variations],
    [options.variations],
  );
  const current = Math.max(
    0,
    items.findIndex(item => item.id === state.selection.variation),
  );
  const [filter, setFilter] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => matching(items, filter), [items, filter]);

  function choose(index: number) {
    const item = items[(index + items.length) % items.length];
    if (item) {
      player.selectPlayback(withChoices(state.selection, state.selection.tracks, item.id));
    }
  }

  // Pick any variation but the current one.
  function chooseRandom() {
    const others = items.length > 1 ? items.length - 1 : 1;
    choose((current + 1 + Math.floor(Math.random() * others)) % items.length);
  }

  // While the popover is open, Up and Down play the previous or next variation
  // in the list.
  function onKeyDown(event: ReactKeyboardEvent) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
      return;
    }

    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    const held = items[current];
    const index = held ? shown.indexOf(held) : -1;
    const next = shown[clamp(index + step, 0, shown.length - 1)];
    if (next) {
      choose(items.indexOf(next));
    }
  }

  // Keep the chosen variation in view as the choice or the filter changes.
  useEffect(() => {
    list.current?.querySelector<HTMLElement>("[aria-selected='true']")?.scrollIntoView({ block: "nearest" });
  }, [current, shown]);

  const picked = items[current];
  const title = current > 0 && picked ? variationTitle(picked.label, picked.description) : "Choose a variation";

  return (
    <ChoicePopover
      label="Variations"
      title={title}
      active={current > 0}
      badge={current > 0 ? String(current + 1) : null}
      icon={<DiceIcon />}
      wide
      onKeyDown={onKeyDown}
      open={open}
      onToggle={onToggle}
    >
      <div className={styles.choiceHeader}>
        <div>
          <strong>Variations</strong>
          <span>{variationCount(current + 1, items.length)}</span>
        </div>
        <div className={styles.stepper}>
          <button
            type="button"
            aria-label="Previous variation"
            title="Previous variation (↑)"
            onClick={() => choose(current - 1)}
          >
            ‹
          </button>
          <button type="button" aria-label="Random variation" title="Play random variation" onClick={chooseRandom}>
            <DiceIcon />
          </button>
          <button
            type="button"
            aria-label="Next variation"
            title="Next variation (↓)"
            onClick={() => choose(current + 1)}
          >
            ›
          </button>
        </div>
      </div>
      {items.length > 12 && (
        <input
          className={styles.choiceFilter}
          type="search"
          placeholder="Filter variations"
          aria-label="Filter variations"
          value={filter}
          onChange={event => setFilter(event.target.value)}
        />
      )}
      <div ref={list} className={styles.choiceList} role="listbox" aria-label="Variations">
        {shown.map(item => {
          const index = items.indexOf(item);
          return (
            <button
              key={item.id ?? ""}
              type="button"
              role="option"
              aria-selected={index === current}
              className={styles.variation}
              title={item.description}
              onClick={() => choose(index)}
            >
              {item.label}
            </button>
          );
        })}
        {!shown.length && <p>{NO_VARIATION}</p>}
      </div>
      {!options.complete && <p>Loading…</p>}
    </ChoicePopover>
  );
}

/**
 * Return a selection that plays tracks and variation and keeps the sequence
 * draft of selection. Undefined tracks mean all tracks. An undefined
 * variation means the sound as the game starts it.
 */
function withChoices(
  selection: PreviewSelection,
  tracks: number[] | undefined,
  variation: string | undefined,
): PreviewSelection {
  const next: PreviewSelection = {};
  if (selection.sequenceDraft) {
    next.sequenceDraft = selection.sequenceDraft;
  }

  if (variation) {
    next.variation = variation;
  }

  if (tracks) {
    next.tracks = tracks;
  }

  return next;
}

/** Return the tracks that have keys down at the playback position. */
function tracksWithKeysDown(noteTracks: readonly PreviewNoteTrack[]): Set<number> {
  const down = new Set<number>();
  for (const track of noteTracks) {
    // keys is a hex mask of held keys. Any digit but 0 means a key is down.
    if (/[^0]/.test(track.keys)) {
      down.add(track.track);
    }
  }

  return down;
}

/** Return the variations whose label or description contains filter. */
function matching(items: VariationItem[], filter: string): VariationItem[] {
  const words = filter.trim().toLowerCase();
  if (!words) {
    return items;
  }

  return items.filter(item => `${item.label} ${item.description}`.toLowerCase().includes(words));
}

/** Return the mark of a track's channel count, like "St" for stereo. */
function channelMark(count: number): string {
  if (count === 1) {
    return "M";
  }

  if (count === 2) {
    return "St";
  }

  return String(count);
}
