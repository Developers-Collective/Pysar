// The sheet that asks before the game's sounds are deleted, or before a delete
// gives the game's sounds new IDs. Every sound after the deleted ones gets a
// new ID, so the sheet says how many and shows the first few. Silencing is the
// default: the sound plays nothing and every ID stays.

import { type ReactElement, useId, useLayoutEffect, useRef, useState } from "react";
import { closePageMenus } from "../../core/menuState";
import kit from "../../ui/sheet/Sheet.module.css";
import { Problem } from "../../ui/sheet/SheetProblem";
import {
  deleteSheetTitle,
  RENUMBER_SUB,
  renumberButton,
  renumberLines,
  silenceSub,
  silenceTitle,
  UNUSED_LEAD,
} from "./actionWords";
import styles from "./DeleteSheet.module.css";
import type { DeletePlan } from "./soundActionsHost";

type Way = "silence" | "delete";

interface DeleteSheetProps {
  plan: DeletePlan;
  onSilence(): void;
  onDelete(): void;
  onClose(): void;
}

/** Ask whether to silence the game's sounds or delete them and renumber. */
export function DeleteSheet({ plan, onSilence, onDelete, onClose }: DeleteSheetProps): ReactElement {
  const layer = useRef<HTMLDialogElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const id = useId();

  const canSilence = plan.silence === null;
  const canDelete = plan.inUse === null;
  const [way, setWay] = useState<Way>(canSilence || !canDelete ? "silence" : "delete");
  const lines = renumberLines(plan);

  useLayoutEffect(() => {
    closePageMenus();

    const element = layer.current;
    if (element && !element.open) {
      element.showModal();
    }

    sheet.current?.querySelector<HTMLElement>('input[type="radio"]:checked')?.focus();
  }, []);

  function confirm(): void {
    onClose();

    if (way === "silence") {
      onSilence();
    } else {
      onDelete();
    }
  }

  return (
    <dialog
      ref={layer}
      className={kit.layer}
      aria-labelledby={`${id}-title`}
      onCancel={event => {
        event.preventDefault();
        onClose();
      }}
      onClose={onClose}
    >
      <div className={kit.scrim} onClick={onClose} />
      <section ref={sheet} className={kit.sheet} tabIndex={-1}>
        <header className={kit.header}>
          <h2 id={`${id}-title`} className={`${kit.title} ${styles.title}`}>
            {deleteSheetTitle(plan)}
          </h2>
        </header>
        <form
          className={`${kit.body} ${styles.body}`}
          id={`${id}-form`}
          onSubmit={event => {
            event.preventDefault();
            confirm();
          }}
        >
          {plan.inUse && <Problem title={null} message={plan.inUse} tone="blocked" />}
          {lines.length > 0 && (
            <ul className={styles.preview} aria-label="New IDs">
              {lines.map(line => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
          <fieldset className={styles.ways} aria-label="What to do">
            <Choice
              id={`${id}-silence`}
              group={`${id}-way`}
              value="silence"
              way={way}
              onChange={setWay}
              disabled={!canSilence}
              title={silenceTitle(plan.count)}
              sub={plan.silence ?? silenceSub(plan)}
            />
            <Choice
              id={`${id}-delete`}
              group={`${id}-way`}
              value="delete"
              way={way}
              onChange={setWay}
              disabled={!canDelete}
              title="Delete and renumber"
              sub={RENUMBER_SUB}
            />
          </fieldset>
          {plan.unused.length > 0 && (
            <details className={styles.changes}>
              <summary>What else changes</summary>
              <p className={styles.unusedLead}>{UNUSED_LEAD}</p>
              <ul className={styles.unused}>
                {plan.unused.map(each => (
                  <li key={each}>{each}</li>
                ))}
              </ul>
            </details>
          )}
        </form>
        <footer className={kit.footer}>
          <div className={kit.actions}>
            <button type="button" className={kit.button} onClick={onClose}>
              Cancel
            </button>
            {way === "silence" ? (
              <button type="submit" form={`${id}-form`} className={kit.primary} disabled={!canSilence}>
                {silenceTitle(plan.count)}
              </button>
            ) : (
              <button type="submit" form={`${id}-form`} className={styles.danger} disabled={!canDelete}>
                {renumberButton(plan.renumbered)}
              </button>
            )}
          </div>
        </footer>
      </section>
    </dialog>
  );
}

interface ChoiceProps {
  id: string;
  group: string;
  value: Way;
  way: Way;
  title: string;

  /** The consequence, shown under the title. */
  sub: string;
  disabled: boolean;
  onChange(way: Way): void;
}

/** Show one way to delete as a radio button with its consequence. */
function Choice({ id, group, value, way, title, sub, disabled, onChange }: ChoiceProps): ReactElement {
  return (
    <label className={styles.way} htmlFor={id} data-disabled={disabled || undefined}>
      <input
        id={id}
        type="radio"
        name={group}
        value={value}
        checked={way === value}
        disabled={disabled}
        onChange={() => onChange(value)}
      />
      <span className={styles.wayText}>
        <span className={styles.wayTitle}>{title}</span>
        <span className={styles.waySub}>{sub}</span>
      </span>
    </label>
  );
}
