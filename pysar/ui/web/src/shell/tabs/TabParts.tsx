import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactElement,
  type SyntheticEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { labelPart } from "../../core/workspace/archiveLabel";
import type { StripTab } from "../../core/workspace/tabStrip";
import { GameIcon } from "../../ui/GameIcon";
import { PopOutIcon } from "../../ui/icons";
import { FileBadge } from "../../ui/PlatformBadge";
import { DROP_ON_TABS, OPENS_NEW_WINDOW } from "../../ui/shellWords";
import styles from "./ArchiveTabs.module.css";
import type { TabGhostPosition } from "./tabDragTypes";

/**
 * Show a tab's name. The qualifier stays visible when the rest gets truncated.
 */
export function TabLabel({ tab }: { tab: StripTab }): ReactElement {
  const part = labelPart(tab);
  const name = useRef<HTMLSpanElement>(null);

  // How far the name overflows. A hovered or focused tab slides it to its end
  // and back, like the player's title.
  const [distance, setDistance] = useState(0);

  useLayoutEffect(() => {
    const element = name.current!;
    const measure = (): void => setDistance(Math.max(0, element.scrollWidth - element.clientWidth));
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();

    return () => observer.disconnect();
  }, [tab.title, part]);

  const slide = {
    "--slide-distance": `${-distance}px`,
    "--slide-duration": `${Math.max(4, distance / 26 + 2)}s`,
  } as CSSProperties;

  return (
    <span className={styles.label}>
      <span ref={name} className={styles.name} data-overflow={distance > 1 || undefined} style={slide}>
        <span>
          {tab.title}
          {part && <span className={styles.inner}> / {part}</span>}
        </span>
      </span>
      {tab.qualifier && <span className={styles.qualifier}> ({tab.qualifier})</span>}
    </span>
  );
}

interface RenameFieldProps {
  initial: string;
  label: string;
  onDone(typed: string | null, refocus: boolean): void;
}

/**
 * Edit a tab name inline. Enter or blur commits and Escape cancels.
 *
 * onDone receives null on cancellation. Its refocus flag is true after a key
 * ends editing so the caller can focus the tab again. Pointer events do not
 * reach the tab.
 */
export function RenameField({ initial, label, onDone }: RenameFieldProps): ReactElement {
  const input = useRef<HTMLInputElement>(null);

  // A blur can follow the key that ended editing. Report the end only once.
  const done = useRef(false);

  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, []);

  const finish = (typed: string | null, refocus: boolean): void => {
    if (done.current) {
      return;
    }

    done.current = true;
    onDone(typed, refocus);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      finish(event.currentTarget.value, true);
    } else if (event.key === "Escape") {
      event.preventDefault();
      finish(null, true);
    }
  };

  const stopPropagation = (event: SyntheticEvent): void => event.stopPropagation();

  return (
    <input
      ref={input}
      className={styles.rename}
      type="text"
      defaultValue={initial}
      aria-label={label}
      maxLength={120}
      spellCheck={false}
      autoComplete="off"
      onKeyDown={onKeyDown}
      onBlur={event => finish(event.currentTarget.value, false)}
      onPointerDown={stopPropagation}
      onClick={stopPropagation}
      onAuxClick={stopPropagation}
      onContextMenu={stopPropagation}
    />
  );
}

interface TabGhostProps {
  tab: StripTab;
  ghost: TabGhostPosition;
  several: boolean;
}

/**
 * Show the detached tab under the pointer with a hint about where it can go.
 * Pass true for several when the strip has other tabs. A lone tab cannot open
 * a new window and has to be dropped on another window's tabs.
 */
export function TabGhost({ tab, ghost, several }: TabGhostProps): ReactElement {
  return (
    <div className={styles.ghost} style={{ left: ghost.x, top: ghost.y, width: ghost.width }} aria-hidden="true">
      <span className={styles.ghostTab}>
        {tab.file && <FileBadge file={tab.file} />}
        <GameIcon game={tab.game} />
        <TabLabel tab={tab} />
      </span>
      <span className={styles.ghostHint}>
        <PopOutIcon width="12" height="12" />
        {several ? OPENS_NEW_WINDOW : DROP_ON_TABS}
      </span>
    </div>
  );
}
