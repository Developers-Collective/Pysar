import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef } from "react";
import styles from "./PlayerBar.module.css";

interface ChoicePopoverProps {
  /** The name of the button and of its popover. */
  label: string;
  title: string;

  /** Whether the sound plays a choice other than its default. */
  active: boolean;

  /** A count on the button, or null for none. */
  badge: string | null;
  icon: ReactNode;

  /** Whether the popover is wider, for long variation names. */
  wide?: boolean;
  open: boolean;
  onToggle(): void;

  /** Handle a key pressed while the popover is open. */
  onKeyDown?(event: KeyboardEvent): void;
  children: ReactNode;
}

/**
 * A playback choice's button in the player bar, with a popover below it.
 * Escape closes the popover and focuses the button again.
 */
export function ChoicePopover({
  label,
  title,
  active,
  badge,
  icon,
  wide = false,
  open,
  onToggle,
  onKeyDown,
  children,
}: ChoicePopoverProps) {
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const id = useId();

  // Focus the popover only when its button opens it. Reappearing for the next
  // sound must not steal focus from the sound list.
  const focusOnOpen = useRef(false);
  useEffect(() => {
    if (open && focusOnOpen.current) {
      popup.current?.focus();
    }

    focusOnOpen.current = false;
  }, [open]);

  function toggleFromButton() {
    focusOnOpen.current = !open;
    onToggle();
  }

  function onKeyDownInside(event: KeyboardEvent) {
    if (!open) {
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onToggle();
      trigger.current?.focus();
      return;
    }

    onKeyDown?.(event);
  }

  return (
    <div className={styles.choices} onKeyDown={onKeyDownInside}>
      <button
        ref={trigger}
        type="button"
        className={styles.choiceButton}
        aria-label={label}
        title={title}
        data-active={active}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={id}
        onClick={toggleFromButton}
      >
        {icon}
        {badge && (
          <span className={styles.badge} aria-hidden="true">
            {badge}
          </span>
        )}
      </button>
      {/* One no-drag area protects every choice from window dragging. */}
      {open && (
        <div
          ref={popup}
          id={id}
          className={styles.choicePopup}
          data-wide={wide}
          data-no-drag
          role="dialog"
          aria-label={label}
          tabIndex={-1}
        >
          {children}
        </div>
      )}
    </div>
  );
}
