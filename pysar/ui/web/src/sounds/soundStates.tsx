import { createContext, type ComponentType, type CSSProperties, type SyntheticEvent } from "react";
import type { SoundRow, SoundStateName } from "../../shared/archives";
import { HoldsIcon, LoopsIcon, PencilIcon, SlashCircleIcon, WarningIcon, type IconProps } from "../icons";
import { ALL_KINDS, ALL_STATE_BITS, STATE_BITS, STATE_LABELS, STATE_ORDER } from "./soundSearch";
import { trackCount, tracksLabel } from "./trackCount";
import styles from "./SoundStates.module.css";

// Sound state icons (missing, empty, edited, holds, loops) as the host computes them
// (pysar/ui/archives/sound_states.py). Shown after the name in the list, in the inspector's
// identity line and in the player bar. Pressing one in the list filters by that state, like the
// search's is: chips (soundSearch.ts). On hover or focus the state's name slides out over its
// neighbours without moving them.

const MEANINGS: Record<SoundStateName, string> = {
  missing: "Missing: what it plays isn't there or can't be read",
  empty: "Empty: it plays nothing at all",
  edited: "Edited since the last save",
  holds: "Holds: its last notes sound until the game stops it",
  loops: "Loops: it repeats forever until the game stops it",
};
const SHOWN: Record<SoundStateName, string> = {
  missing: "missing sounds", empty: "empty sounds", edited: "edited sounds", holds: "sounds that hold", loops: "sounds that loop",
};

export function statesOf(row: Pick<SoundRow, "states" | "empty"> | null | undefined): SoundStateName[] {
  const states = row?.states ?? {};
  return STATE_ORDER.filter(state => state in states || (state === "empty" && Boolean(row?.empty)));
}

/** The reason text for missing and empty */
export function reasonOf(row: Pick<SoundRow, "states" | "empty"> | null | undefined, state: SoundStateName): string {
  return row?.states?.[state] || (state === "empty" ? row?.empty ?? "" : "");
}

/** What pressing a state does (toggleState()). "show" filters to that state. "also" adds it to
    the shown states. "clear" shows all sounds again. "drop" removes it from the shown states. */
export type StateFilter = "show" | "also" | "clear" | "drop";

/** Tooltip: meaning, reason and what pressing does (filter) */
export function stateHint(state: SoundStateName, reason = "", filter: StateFilter | null = null): string {
  const lines = [MEANINGS[state]];
  if (reason) lines.push(reason);
  if (filter === "show") lines.push(`Click to show only the ${SHOWN[state]}`);
  else if (filter === "also") lines.push(`Click to show the ${SHOWN[state]} too`);
  else if (filter === "clear") lines.push("Click to show all sounds again");
  else if (filter === "drop") lines.push(`Click to stop showing the ${SHOWN[state]}`);
  return lines.join("\n");
}

export function stateFilterOf(types: number, state: SoundStateName): StateFilter {
  const others = types & ALL_STATE_BITS & ~STATE_BITS[state];
  return types & STATE_BITS[state] ? others ? "drop" : "clear" : others ? "also" : "show";
}

/** Toggles a state's bit in types. The list shows sounds with any of the shown states. */
export function toggleState(types: number, state: SoundStateName): number {
  return types ^ STATE_BITS[state];
}

export function statesShown(types: number): SoundStateName[] {
  return STATE_ORDER.filter(state => types & STATE_BITS[state]);
}

/** Accessible label: meaning and reason */
export function stateLabel(state: SoundStateName, reason = ""): string {
  return reason ? `${MEANINGS[state]}. ${reason}` : MEANINGS[state];
}

const ICONS: Record<SoundStateName, ComponentType<IconProps>> = {
  missing: WarningIcon, empty: SlashCircleIcon, edited: PencilIcon, holds: HoldsIcon, loops: LoopsIcon,
};

export function SoundStateIcon({ state, size = 14 }: { state: SoundStateName; size?: number }) {
  const Glyph = ICONS[state];
  return <Glyph className={styles.glyph} data-state={state} width={size} height={size} strokeWidth={1.5} />;
}

/** Sets data-side so the state's name slides out toward prefer, or the other way if the
    container would clip it there and the other side has more room. Call on pointerenter or
    focus, before the pill's transition starts. */
export function placeReveal(icon: HTMLElement, prefer: "end" | "start" = "end") {
  const word = icon.querySelector<HTMLElement>("[data-reveal-word]");
  if (!word) return;
  const need = word.offsetWidth;
  const box = icon.getBoundingClientRect();
  let clip = { left: 0, right: document.documentElement.clientWidth };
  for (let parent = icon.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    if (getComputedStyle(parent).overflowX === "visible") continue;
    const rect = parent.getBoundingClientRect();
    clip = { left: Math.max(clip.left, rect.left), right: Math.min(clip.right, rect.right) };
    break;
  }
  const room = { end: clip.right - box.right, start: box.left - clip.left };
  const other = prefer === "end" ? "start" : "end";
  icon.dataset.side = room[prefer] >= need || room[prefer] >= room[other] ? prefer : other;
}

function StateFace({ state, size }: { state: SoundStateName; size: number }) {
  return <span className={styles.face}>
    <SoundStateIcon state={state} size={size} />
    <span className={styles.word} aria-hidden="true"><span data-reveal-word="">{STATE_LABELS[state]}</span></span>
  </span>;
}

/** A sound's state icons, most important first. Pressing one calls onPick (see toggleState()).

    Past max icons, the last slot shows a count whose hint names the rest. For tight layouts the
    icons carry data-rank, the overflow count data-more and a hidden count of all but the first
    data-rest. CSS via className can then show the first icon alone with its count. */
export function SoundStateIcons({ row, max = 3, onPick, types = ALL_KINDS, focusable = true, className, size = 14, reveal = "end" }: {
  row: Pick<SoundRow, "states" | "empty"> | null | undefined; max?: number; onPick?(state: SoundStateName): void;
  /** The list's types, for the hints and the pressed state */
  types?: number; focusable?: boolean; className?: string;
  /** Glyph size in px. Each box is 4px larger. */
  size?: number;
  /** Preferred side for the names to slide out. Use "start" where the free room is before the
      icons. */
  reveal?: "end" | "start";
}) {
  const states = statesOf(row);
  if (!states.length) return null;
  const shown = states.length > max ? states.slice(0, Math.max(1, max - 1)) : states;
  const counter = (others: SoundStateName[], data: Record<string, string>) => <span className={styles.more} role="img" {...data}
    title={others.map(state => stateHint(state, reasonOf(row, state))).join("\n")}
    aria-label={others.map(state => stateLabel(state, reasonOf(row, state))).join(". ")}>+{others.length}</span>;
  const place = (event: SyntheticEvent<HTMLElement>) => placeReveal(event.currentTarget, reveal);
  return <span className={`${styles.icons}${className ? ` ${className}` : ""}`} data-count={states.length}
    style={size !== 14 ? { "--state-box": `${size + 4}px` } as CSSProperties : undefined}>
    {shown.map((state, index) => {
      const reason = reasonOf(row, state);
      const content = <StateFace state={state} size={size} />;
      return onPick
        ? <button key={state} type="button" className={styles.icon} data-state={state} data-rank={index} data-side={reveal}
          title={stateHint(state, reason, stateFilterOf(types, state))} aria-label={stateLabel(state, reason)}
          aria-pressed={Boolean(types & STATE_BITS[state])} tabIndex={focusable ? 0 : -1}
          onPointerEnter={place} onFocus={place}
          onDoubleClick={event => event.stopPropagation()}
          onClick={event => { event.stopPropagation(); onPick(state); }}>{content}</button>
        : <span key={state} className={styles.icon} data-state={state} data-rank={index} data-side={reveal} role="img"
          title={stateHint(state, reason)} aria-label={stateLabel(state, reason)} onPointerEnter={place}>{content}</span>;
    })}
    {shown.length < states.length && counter(states.slice(shown.length), { "data-more": "" })}
    {states.length > 1 && counter(states.slice(1), { "data-rest": "" })}
  </span>;
}

/** A pill saying how many tracks a sound plays (trackCount()), shown right after its name.
    Nothing below 2. */
export function TrackCount({ row, className }: { row: Pick<SoundRow, "tracks"> | null | undefined; className?: string }) {
  const count = trackCount(row);
  if (count === null) return null;
  const label = tracksLabel(count);
  return <span className={`${styles.tracks}${className ? ` ${className}` : ""}`} role="img" aria-label={label}>{label}</span>;
}

/** The inspected sound's current list row (from App). SoundIdentity reads its states. */
export const InspectedSoundContext = createContext<SoundRow | null>(null);
