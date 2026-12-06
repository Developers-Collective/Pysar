// Sound state icons (missing, empty, edited, holds, loops) as the host computes
// them. The icons show after the name in the list, in the identity line of
// Details and in the player bar. Pressing one in the list filters by that
// state, like an is: chip in the search. On hover or focus the state's name
// slides out over its neighbours without moving them.

import { type ComponentType, type CSSProperties, createContext, type SyntheticEvent } from "react";
import type { SoundRow, SoundStateName } from "../../../shared/archives";
import { ALL_KINDS, ALL_STATE_BITS, STATE_BITS, STATE_LABELS, STATE_ORDER } from "../../core/search/soundSearch";
import { HoldsIcon, type IconProps, LoopsIcon, PencilIcon, SlashCircleIcon, WarningIcon } from "../../ui/icons";
import { trackCount, tracksLabel } from "./listViewModel";
import { SHOW_ALL, STATE_MEANINGS, showAlso, showOnly, stopShowing } from "./listWords";
import styles from "./SoundStates.module.css";

type StatesRow = Pick<SoundRow, "states" | "empty"> | null | undefined;

/** Return a sound's states in the order that the icons show them. */
export function statesOf(row: StatesRow): SoundStateName[] {
  const states = row?.states ?? {};
  return STATE_ORDER.filter(state => state in states || (state === "empty" && Boolean(row?.empty)));
}

/**
 * Return the host's explanation of a sound's state, like why the sound is
 * missing, or "" when the host gave none.
 */
export function reasonOf(row: StatesRow, state: SoundStateName): string {
  const reason = row?.states?.[state];
  if (reason) {
    return reason;
  }

  return state === "empty" ? (row?.empty ?? "") : "";
}

/**
 * What pressing a state's icon does to the list's filter. "show" filters to
 * that state. "also" adds the state to the shown states. "clear" shows all
 * sounds again. "drop" removes the state from the shown states.
 */
export type StateFilter = "show" | "also" | "clear" | "drop";

const FILTER_HINTS: Record<StateFilter, (state: SoundStateName) => string> = {
  show: showOnly,
  also: showAlso,
  clear: () => SHOW_ALL,
  drop: stopShowing,
};

/**
 * Write the tooltip of a state icon. Its lines are the state's meaning, the
 * reason and what pressing the icon does. Pass filter only where pressing the
 * icon filters the list.
 */
export function stateHint(state: SoundStateName, reason = "", filter: StateFilter | null = null): string {
  const lines = [STATE_MEANINGS[state]];
  if (reason) {
    lines.push(reason);
  }

  if (filter) {
    lines.push(FILTER_HINTS[filter](state));
  }

  return lines.join("\n");
}

/** Return what pressing a state's icon does to the list's filter types. */
export function stateFilterOf(types: number, state: SoundStateName): StateFilter {
  const others = types & ALL_STATE_BITS & ~STATE_BITS[state];
  if (types & STATE_BITS[state]) {
    return others ? "drop" : "clear";
  }

  return others ? "also" : "show";
}

/**
 * Toggle a state's bit in the list's filter types. The list shows sounds with
 * any of the shown states.
 */
export function toggleState(types: number, state: SoundStateName): number {
  return types ^ STATE_BITS[state];
}

export function statesShown(types: number): SoundStateName[] {
  return STATE_ORDER.filter(state => types & STATE_BITS[state]);
}

/** Combine the state's meaning and reason into an accessible label. */
export function stateLabel(state: SoundStateName, reason = ""): string {
  return reason ? `${STATE_MEANINGS[state]}. ${reason}` : STATE_MEANINGS[state];
}

const ICONS: Record<SoundStateName, ComponentType<IconProps>> = {
  missing: WarningIcon,
  empty: SlashCircleIcon,
  edited: PencilIcon,
  holds: HoldsIcon,
  loops: LoopsIcon,
};

/** A sound state's glyph. The element around it gives the accessible name. */
export function SoundStateIcon({ state, size = 14 }: { state: SoundStateName; size?: number }) {
  const Glyph = ICONS[state];
  return <Glyph className={styles.glyph} data-state={state} width={size} height={size} strokeWidth={1.5} />;
}

/**
 * Set data-side so that the state's name slides out toward prefer. The name
 * slides the other way when the nearest clipping container would cut it off
 * there and the other side has more room. Call this on pointerenter or focus,
 * before the pill's transition starts.
 */
export function placeReveal(icon: HTMLElement, prefer: "end" | "start" = "end"): void {
  const word = icon.querySelector<HTMLElement>("[data-reveal-word]");
  if (!word) {
    return;
  }

  const need = word.offsetWidth;
  const box = icon.getBoundingClientRect();
  let clip = { left: 0, right: document.documentElement.clientWidth };
  for (let parent = icon.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    if (getComputedStyle(parent).overflowX === "visible") {
      continue;
    }

    const rect = parent.getBoundingClientRect();
    clip = { left: Math.max(clip.left, rect.left), right: Math.min(clip.right, rect.right) };
    break;
  }

  const room = { end: clip.right - box.right, start: box.left - clip.left };
  const other = prefer === "end" ? "start" : "end";
  icon.dataset.side = room[prefer] >= need || room[prefer] >= room[other] ? prefer : other;
}

function StateFace({ state, size }: { state: SoundStateName; size: number }) {
  return (
    <span className={styles.face}>
      <SoundStateIcon state={state} size={size} />
      <span className={styles.word} aria-hidden="true">
        <span data-reveal-word="">{STATE_LABELS[state]}</span>
      </span>
    </span>
  );
}

/**
 * The "+2" count that stands in for states without a slot. Its tooltip names
 * those states. mark is the data attribute that CSS uses to pick the counts
 * that show.
 */
function StateCount({ row, states, mark }: { row: StatesRow; states: SoundStateName[]; mark: string }) {
  const marks = { [mark]: "" };
  const hints = states.map(state => stateHint(state, reasonOf(row, state)));
  const labels = states.map(state => stateLabel(state, reasonOf(row, state)));

  return (
    <span className={styles.more} role="img" {...marks} title={hints.join("\n")} aria-label={labels.join(". ")}>
      +{states.length}
    </span>
  );
}

interface SoundStateIconsProps {
  row: StatesRow;
  max?: number;
  onPick?(state: SoundStateName): void;

  /**
   * The list's filter as type and state bits. It decides each icon's
   * tooltip and whether the icon shows as pressed.
   */
  types?: number;
  focusable?: boolean;
  className?: string;

  /** Glyph size in px. Each box is 4px larger. */
  size?: number;

  /**
   * Preferred side for the names to slide out. Use "start" where the free
   * room is before the icons.
   */
  reveal?: "end" | "start";
}

/**
 * A sound's state icons, most important first. Pressing one calls onPick (see
 * toggleState()).
 *
 * When a sound has more than max states, the last slot shows a count like
 * "+2". The count's tooltip names the states it stands for.
 *
 * A tight layout can show the first icon alone with a count of the rest. For
 * that, each icon carries data-rank and the overflow count carries data-more.
 * A hidden count of all states but the first carries data-rest. The CSS passed
 * in className picks what shows.
 */
export function SoundStateIcons({
  row,
  max = 3,
  onPick,
  types = ALL_KINDS,
  focusable = true,
  className,
  size = 14,
  reveal = "end",
}: SoundStateIconsProps) {
  const states = statesOf(row);
  if (!states.length) {
    return null;
  }

  const shown = states.length > max ? states.slice(0, Math.max(1, max - 1)) : states;
  const classes = className ? `${styles.icons} ${className}` : styles.icons;
  const boxStyle = size === 14 ? undefined : ({ "--state-box": `${size + 4}px` } as CSSProperties);
  const place = (event: SyntheticEvent<HTMLElement>) => placeReveal(event.currentTarget, reveal);

  return (
    <span className={classes} data-count={states.length} style={boxStyle}>
      {shown.map((state, index) => {
        const reason = reasonOf(row, state);
        if (!onPick) {
          return (
            <span
              key={state}
              className={styles.icon}
              data-state={state}
              data-rank={index}
              data-side={reveal}
              role="img"
              title={stateHint(state, reason)}
              aria-label={stateLabel(state, reason)}
              onPointerEnter={place}
            >
              <StateFace state={state} size={size} />
            </span>
          );
        }

        return (
          <button
            key={state}
            type="button"
            className={styles.icon}
            data-state={state}
            data-rank={index}
            data-side={reveal}
            title={stateHint(state, reason, stateFilterOf(types, state))}
            aria-label={stateLabel(state, reason)}
            aria-pressed={Boolean(types & STATE_BITS[state])}
            tabIndex={focusable ? 0 : -1}
            onPointerEnter={place}
            onFocus={place}
            onDoubleClick={event => event.stopPropagation()}
            onClick={event => {
              event.stopPropagation();
              onPick(state);
            }}
          >
            <StateFace state={state} size={size} />
          </button>
        );
      })}
      {shown.length < states.length && <StateCount row={row} states={states.slice(shown.length)} mark="data-more" />}
      {states.length > 1 && <StateCount row={row} states={states.slice(1)} mark="data-rest" />}
    </span>
  );
}

/**
 * A pill saying how many tracks a sound plays, like "8 tracks". It shows right
 * after the sound's name. A sound with fewer than 2 tracks gets no pill.
 */
export function TrackCount({
  row,
  className,
}: {
  row: Pick<SoundRow, "tracks"> | null | undefined;
  className?: string;
}) {
  const count = trackCount(row);
  if (count === null) {
    return null;
  }

  const label = tracksLabel(count);
  const classes = className ? `${styles.tracks} ${className}` : styles.tracks;

  return (
    <span className={classes} role="img" aria-label={label}>
      {label}
    </span>
  );
}

/**
 * The current list row of the sound that Details shows. AppInspector provides
 * it, and SoundIdentity reads the sound's states from it.
 */
export const InspectedSoundContext = createContext<SoundRow | null>(null);
