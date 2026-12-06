import { type ReactElement, type ReactNode, useId, useLayoutEffect, useRef } from "react";
import { closePageMenus } from "../../core/menuState";
import buttons from "../../ui/Button.module.css";
import kit from "../../ui/sheet/Sheet.module.css";

interface GroupContentSheetProps {
  title: string;
  action: string;
  busy: boolean;
  disabled: boolean;
  problem: string | null;
  children: ReactNode;
  onSubmit(): void;
  onClose(): void;
}

/** A group content form with shared sheet sizing and keyboard focus. */
export function GroupContentSheet(props: GroupContentSheetProps): ReactElement {
  const { title, action, busy, disabled, problem, children, onSubmit, onClose } = props;
  const layer = useRef<HTMLDialogElement>(null);
  const heading = useId();

  // The modal traps focus and returns it to the invoking control on close.
  useLayoutEffect(() => {
    closePageMenus();
    const dialog = layer.current;
    const previous = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (previous instanceof HTMLElement && previous.isConnected) {
        previous.focus();
      }
    };
  }, []);

  return (
    <dialog
      ref={layer}
      className={kit.layer}
      aria-labelledby={heading}
      onCancel={event => {
        event.preventDefault();
        if (!busy) {
          onClose();
        }
      }}
    >
      <div className={kit.scrim} aria-hidden="true" />
      <form
        className={kit.sheet}
        data-scroll=""
        aria-busy={busy || undefined}
        onSubmit={event => {
          event.preventDefault();
          if (!busy && !disabled) {
            onSubmit();
          }
        }}
      >
        <header className={kit.header}>
          <h2 id={heading} className={kit.title}>
            {title}
          </h2>
        </header>
        <div className={kit.body}>
          {children}
          {problem && <p role="alert">{problem}</p>}
        </div>
        <footer className={kit.footer}>
          <div className={kit.actions}>
            <button type="button" className={buttons.button} disabled={busy} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className={`${buttons.button} ${buttons.primary}`} disabled={busy || disabled}>
              {action}
            </button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}
