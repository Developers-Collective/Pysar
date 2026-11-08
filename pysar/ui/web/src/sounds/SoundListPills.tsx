import { HiddenIcon, SmallArrowDownIcon, SmallArrowUpIcon } from "../icons";
import styles from "./SoundList.module.css";
import { hasStateOf } from "./soundSearch";
import type { Hidden } from "./useReveal";

const kindNames: Record<string, string> = { SEQ: "sequences", WAVE: "waves", STRM: "streams" };

/** Button at the list's edge that scrolls back to the selected sound. */
export function AwayPill({ away, name, hint, onClick }: { away: "above" | "below"; name: string; hint: string; onClick(): void }) {
  return (
    <button type="button" className={styles.away} data-edge={away === "above" ? "top" : "bottom"}
      title={`Scroll to the selected sound (${hint})`} aria-label={`Scroll to the selected sound, ${name}`}
      onClick={onClick}>
      {away === "above" ? <SmallArrowUpIcon /> : <SmallArrowDownIcon />}
      <span className={styles.awayName}>{name}</span>
    </button>
  );
}

/** Says why the selected sound isn't in the list. Show undoes what hides it. */
export function HiddenPill({ hidden, types, shownState, canClearSearch, onShow }: {
  hidden: Hidden;
  types: number;
  /** The state filter in words ("edited or missing"), or null without one */
  shownState: string | null;
  /** Whether Show may clear the search */
  canClearSearch: boolean;
  onShow(): void;
}) {
  return (
    <div className={styles.away} data-edge="bottom" data-hidden="true" role="status">
      <HiddenIcon />
      <span className={styles.awayName} title={hidden.sound.name}>{hidden.sound.name}</span>
      <span className={styles.awayReason}>
        <span>{!hidden.by ? "isn't in this list" : `is hidden by the ${hidden.by.search && hidden.by.types ? "search and the filter" : hidden.by.search ? "search" : "filter"}`}</span>
        <span aria-hidden="true">{hidden.by ? "hidden" : "not here"}</span>
      </span>
      {hidden.by && (!hidden.by.search || canClearSearch) && <button type="button" className={styles.awayShow}
        title={[hidden.by.search && "Clear the search", hidden.by.types && (shownState && !hasStateOf(hidden.sound, types) ? `stop showing only ${shownState} sounds`
          : `show ${kindNames[hidden.sound.sound_type] ?? "its kind"} too`)].filter(Boolean).join(" and ").replace(/^./, letter => letter.toUpperCase())}
        onClick={onShow}>Show</button>}
    </div>
  );
}
