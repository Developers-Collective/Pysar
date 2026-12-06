// Counts lead the bar, so the left edge stays put as the selection changes.
// The selection follows. Archive state and view readouts sit on the right.
// The view's keyboard hints live in the tooltip of one shortcuts button. A
// status bar says what is, and the hints as text crowded that out.
//
// useStatusLayout measures the available space and moves items into overflow.
// Only counts use a live region so arrow-key selection does not cause repeated
// screen reader announcements.

import type { ReactElement } from "react";
import type { ArchiveTab, TabView } from "../../core/workspace/tabState";
import { JobsIndicator } from "../../features/jobs/JobsIndicator";
import type { SoundPlayer } from "../../features/player/SoundPlayer";
import { MoreIcon } from "../../ui/icons";
import { TabMenu } from "../../ui/menus/TabMenu";
import { runCommand } from "../commands/commands";
import { OpeningActivity, useOpeningShown } from "./OpeningActivity";
import styles from "./StatusBar.module.css";
import { SelectionText, selectionText } from "./StatusItems";
import { BAR_LABEL, MORE_LABEL, SHORTCUTS_LABEL, shortcutsHint } from "./statusWords";
import { useStatusLayout } from "./useStatusLayout";
import { type Slot, useStatusSlots } from "./useStatusSlots";

interface StatusBarProps {
  archive: ArchiveTab;
  player: SoundPlayer;

  /** Names of the files that open now. The bar names them while they do. */
  opening: readonly string[];

  /**
   * Set when the workspace sits on the chrome as a card with room around it.
   * The bar then needs no line above.
   */
  framed: boolean;
  onOpenView(view: TabView): void;
}

/** Show the active archive's status and actions below the workspace. */
export function StatusBar({ archive, player, opening, framed, onOpenView }: StatusBarProps): ReactElement {
  const { slots, view, jobsShown } = useStatusSlots(archive, player, onOpenView);
  const openingShown = useOpeningShown(opening);
  const viewHints = view?.hints ?? [];
  const { bar, more, counts, selection, note, hints, fit, menu, setMenu, openMenu, slotRef } = useStatusLayout(
    slots,
    viewHints,
  );
  const jobsParked = !jobsShown || fit.overflow.includes("jobs");
  const overflow = slots.filter(slot => fit.overflow.includes(slot.id));
  const shown = (slot: Slot): boolean => !fit.overflow.includes(slot.id) && slot.id !== "jobs";

  // Keep the jobs indicator mounted before MIDI and readouts so its tray stays
  // available even when the indicator is hidden or moved into overflow.
  const jobsAt = slots.findIndex(slot => slot.id === "midi" || slot.id.startsWith("readout:"));
  const split = jobsAt < 0 ? slots.length : jobsAt;
  const early = slots.slice(0, split);
  const late = slots.slice(split);

  // The menu closes once nothing is in it.
  const menuShown = menu !== null && overflow.length > 0;

  const closeMenu = (): void => {
    setMenu(null);
    more.current?.focus();
  };

  const slotItem = (slot: Slot): ReactElement => (
    <span key={slot.id} ref={slotRef(slot.id)} className={styles.slot}>
      {slot.node}
    </span>
  );

  return (
    <footer
      ref={bar}
      className={styles.bar}
      aria-label={BAR_LABEL}
      data-framed={framed || undefined}
      data-busy={openingShown.length ? "" : undefined}
    >
      <div className={styles.left}>
        <OpeningActivity names={openingShown} />
        <span ref={counts} className={styles.counts} role="status" title={view?.countsTitle}>
          {view?.counts.map(each => (
            <span key={each}>{each}</span>
          ))}
        </span>
        {view?.selection && (
          <span ref={selection} className={styles.selection} title={selectionText(view.selection)}>
            <SelectionText selection={view.selection} />
          </span>
        )}
        {view?.note && (
          <span ref={note} className={styles.note} data-dirty={view.note.dirty || undefined}>
            {view.note.text}
          </span>
        )}
      </div>
      <div className={styles.right}>
        {early.filter(shown).map(slotItem)}
        <span ref={slotRef("jobs")} className={styles.slot} data-parked={jobsParked || undefined}>
          <JobsIndicator compact parked={jobsParked} trayAnchor={overflow.length ? more : bar} />
        </span>
        {late.filter(shown).map(slotItem)}
        {overflow.length > 0 && (
          <button
            ref={more}
            type="button"
            className={styles.more}
            aria-label={MORE_LABEL}
            title={MORE_LABEL}
            aria-haspopup="menu"
            aria-expanded={menuShown}
            onClick={openMenu}
          >
            <MoreIcon />
          </button>
        )}
        {fit.hints && viewHints.length > 0 && (
          <button
            ref={hints}
            type="button"
            className={styles.help}
            aria-label={SHORTCUTS_LABEL}
            title={shortcutsHint(viewHints)}
            onClick={() => runCommand("help.shortcuts")}
          >
            ?
          </button>
        )}
      </div>
      {menu && menuShown && (
        <TabMenu
          x={menu.x}
          y={menu.y}
          above
          label={MORE_LABEL}
          items={overflow.map(slot => slot.menu)}
          onClose={closeMenu}
        />
      )}
    </footer>
  );
}
