import {
  type FormEvent,
  type ReactElement,
  type SyntheticEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { closePageMenus } from "../../core/menuState";
import buttons from "../Button.module.css";
import kit from "../sheet/Sheet.module.css";
import styles from "./ReplacementSheet.module.css";

/** An item that can take over what a deleted item leaves behind. */
export interface Replacement {
  index: number;
  label: string;
}

/** What the sheet asks and what it runs. */
export interface ReplacementSheetProps {
  /** The sheet's question, like "Delete PL_BGM?". */
  title: string;

  /** Why it asks, like "128 sounds play on it.". */
  message: string;

  /** The label of the choice, like "Move them to". */
  choiceLabel: string;
  choices: readonly Replacement[];

  /** Delete the item and hand what uses it to the chosen item's ID. */
  onDelete(replacement: number): void;
  onClose(): void;
}

/**
 * Ask which item takes over what still uses the one to delete, like the
 * player that gets a deleted player's sounds. A delete of an item that
 * nothing uses doesn't ask. Undo takes that back.
 */
export function ReplacementSheet({
  title,
  message,
  choiceLabel,
  choices,
  onDelete,
  onClose,
}: ReplacementSheetProps): ReactElement {
  const layer = useRef<HTMLDialogElement>(null);
  const select = useRef<HTMLSelectElement>(null);
  const id = useId();
  const [chosen, setChosen] = useState(choices[0]?.index ?? null);

  // Close any open page menu, then show the sheet as a modal.
  useLayoutEffect(() => {
    closePageMenus();
    const element = layer.current;
    if (element && !element.open) {
      element.showModal();
    }

    select.current?.focus();
  }, []);

  const onCancel = (event: SyntheticEvent): void => {
    event.preventDefault();
    onClose();
  };

  const onSubmit = (event: FormEvent): void => {
    event.preventDefault();
    if (chosen !== null) {
      onDelete(chosen);
    }
  };

  return (
    <dialog ref={layer} className={kit.layer} aria-labelledby={`${id}-title`} onCancel={onCancel} onClose={onClose}>
      <div className={kit.scrim} onClick={onClose} />
      <section className={kit.sheet} data-size="sm" tabIndex={-1}>
        <header className={kit.header}>
          <h2 id={`${id}-title`} className={kit.title}>
            {title}
          </h2>
        </header>
        <form className={kit.body} id={`${id}-form`} onSubmit={onSubmit}>
          <p className={styles.message}>{message}</p>
          <label className={styles.choice}>
            <span>{choiceLabel}</span>
            <select
              ref={select}
              className={kit.select}
              value={chosen ?? ""}
              onChange={event => setChosen(Number(event.target.value))}
            >
              {choices.map(each => (
                <option key={each.index} value={each.index}>
                  {each.label}
                </option>
              ))}
            </select>
          </label>
        </form>
        <footer className={kit.footer}>
          <div className={kit.actions}>
            <button type="button" className={kit.button} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" form={`${id}-form`} className={buttons.danger} disabled={chosen === null}>
              Delete
            </button>
          </div>
        </footer>
      </section>
    </dialog>
  );
}
