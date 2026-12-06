import type { FocusEvent, ReactElement, RefObject } from "react";
import { count } from "../../core/wording/words";
import type { NavItem } from "../../core/workspace/sidebarState";
import { ViewIcon } from "../../ui/icons";
import { VERSION_CONTROL_UNAVAILABLE } from "../shellWords";
import type { NavMark } from "./navModel";
import styles from "./SidebarNav.module.css";
import type { NavTooltip } from "./useTooltip";

interface NavButtonProps {
  each: NavItem;
  mark: NavMark | undefined;
  active: boolean;
  name: string;
  stop: NavItem;
  controls?: string;
  buttons: RefObject<Map<NavItem, HTMLButtonElement>>;
  tooltip: NavTooltip;
  setFocused(item: NavItem): void;
  onSelect(item: NavItem): void;
}

/** Show a view's navigation button with its count, unsaved mark and tooltip. */
export function NavButton({
  each,
  mark: availableMark,
  active,
  name,
  stop,
  controls,
  buttons,
  tooltip,
  setFocused,
  onSelect,
}: NavButtonProps): ReactElement {
  const unavailable = each === "history";
  const mark = unavailable ? undefined : availableMark;
  const detail = unavailable ? VERSION_CONTROL_UNAVAILABLE : mark?.detail;
  const current = active && !unavailable;

  const setButton = (element: HTMLButtonElement | null): void => {
    if (element) {
      buttons.current.set(each, element);
    } else {
      buttons.current.delete(each);
    }
  };

  const onClick = (): void => {
    if (unavailable) {
      return;
    }

    tooltip.hide();
    onSelect(each);
  };

  const onFocus = (event: FocusEvent<HTMLButtonElement>): void => {
    setFocused(each);
    tooltip.focus(event.currentTarget, name, detail);
  };

  // Keep the disabled view in keyboard navigation so its reason is available
  // on focus as well as hover.
  return (
    <button
      ref={setButton}
      type="button"
      className={styles.item}
      data-active={current}
      aria-label={name}
      aria-description={detail}
      aria-disabled={unavailable || undefined}
      aria-current={current ? "page" : undefined}
      aria-controls={controls}
      title={unavailable ? VERSION_CONTROL_UNAVAILABLE : undefined}
      tabIndex={each === stop ? 0 : -1}
      onClick={onClick}
      onFocus={onFocus}
      onBlur={tooltip.hide}
      onPointerEnter={event => tooltip.hover(event.currentTarget, name, detail)}
      onPointerLeave={tooltip.hide}
    >
      <span className={styles.icon}>
        <ViewIcon view={each} />
        {mark?.count !== undefined && mark.tone && (
          <span className={styles.badge} data-tone={mark.tone} aria-hidden="true">
            {badgeText(mark.count)}
          </span>
        )}
        {mark?.dot && <span className={styles.dot} aria-hidden="true" />}
      </span>
      <span className={styles.name} aria-hidden="true">
        {name}
      </span>
      {mark?.count !== undefined && (
        <span className={styles.count} data-tone={mark.tone} aria-hidden="true">
          {count(mark.count)}
        </span>
      )}
      {mark?.dot && <span className={styles.nameDot} aria-hidden="true" />}
    </button>
  );
}

function badgeText(count: number): string {
  return count > 99 ? "99+" : String(count);
}
