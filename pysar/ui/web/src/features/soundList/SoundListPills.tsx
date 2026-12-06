import { hasStateOf } from "../../core/search/soundSearch";
import { HiddenIcon, SmallArrowDownIcon, SmallArrowUpIcon } from "../../ui/icons";
import { hiddenReason, scrollLabel, scrollTitle, showHiddenTitle } from "./listWords";
import styles from "./SoundList.module.css";
import type { Hidden } from "./useReveal";

interface AwayPillProps {
  away: "above" | "below";
  name: string;

  /** The shortcut of the command that scrolls to the selected sound. */
  keys: string;
  onClick(): void;
}

/** Button at the list's edge that scrolls back to the selected sound. */
export function AwayPill({ away, name, keys, onClick }: AwayPillProps) {
  return (
    <button
      type="button"
      className={styles.away}
      data-edge={away === "above" ? "top" : "bottom"}
      title={scrollTitle(keys)}
      aria-label={scrollLabel(name)}
      onClick={onClick}
    >
      {away === "above" ? <SmallArrowUpIcon /> : <SmallArrowDownIcon />}
      <span className={styles.awayName}>{name}</span>
    </button>
  );
}

interface HiddenPillProps {
  hidden: Hidden;
  types: number;

  /** State filter description, like "edited or missing". null means none. */
  shownState: string | null;

  /** Whether Show is allowed to clear the current search. */
  canClearSearch: boolean;
  onShow(): void;
}

/**
 * A pill that says why the selected sound isn't in the list. Its Show button
 * clears the search or the filter that hides the sound.
 */
export function HiddenPill({ hidden, types, shownState, canClearSearch, onShow }: HiddenPillProps) {
  const { sound, by } = hidden;
  const hidingState = shownState && !hasStateOf(sound, types) ? shownState : null;

  return (
    <div className={styles.away} data-edge="bottom" data-hidden="true" role="status">
      <HiddenIcon />
      <span className={styles.awayName} title={sound.name}>
        {sound.name}
      </span>
      <span className={styles.awayReason}>
        <span>{hiddenReason(by)}</span>
        <span aria-hidden="true">{by ? "hidden" : "not here"}</span>
      </span>
      {by && (!by.search || canClearSearch) && (
        <button
          type="button"
          className={styles.awayShow}
          title={showHiddenTitle(by, sound.sound_type, hidingState)}
          onClick={onShow}
        >
          Show
        </button>
      )}
    </div>
  );
}
