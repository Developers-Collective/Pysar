import type { ReactElement, ReactNode } from "react";
import { soundLabel } from "../../core/wording/words";
import type { StatusReadout, StatusSelection } from "../../core/workspace/viewStatus";
import styles from "./StatusBar.module.css";
import type { ItemWords } from "./statusWords";

/** Return plain selection text such as "#117 NAME" for a status tooltip. */
export function selectionText(selection: StatusSelection): string {
  if ("text" in selection) {
    return selection.text;
  }

  if (selection.id === null) {
    return selection.name;
  }

  return soundLabel(selection.id, selection.name);
}

/** Show selection text with named sounds and items in monospace. */
export function SelectionText({ selection }: { selection: StatusSelection }): ReactNode {
  if ("text" in selection) {
    return selection.text;
  }

  return (
    <span className={styles.mono}>
      {selection.id !== null && <span className={styles.id}>#{selection.id} </span>}
      {selection.name}
    </span>
  );
}

interface StateItemProps {
  words: ItemWords;
  icon: ReactNode;
  run?: () => void;
  busy: boolean;
}

/** Show archive status as a button when an action is available. */
export function StateItem({ words, icon, run, busy }: StateItemProps): ReactElement {
  const content = (
    <>
      <span className={styles.icon} aria-hidden="true">
        {icon}
      </span>
      <span>{words.text}</span>
    </>
  );

  if (!run) {
    return (
      <span className={styles.item} title={words.title}>
        {content}
      </span>
    );
  }

  return (
    <button
      type="button"
      className={styles.item}
      aria-label={words.label}
      title={words.title}
      disabled={busy}
      aria-busy={busy || undefined}
      onClick={run}
    >
      {content}
    </button>
  );
}

/** Show a view's status readout as text or a button when run is provided. */
export function Readout({ readout, run }: { readout: StatusReadout; run?: () => void }): ReactElement {
  const className = `${styles.item} ${styles.readout} ${readout.mono ? styles.mono : ""}`;
  if (!run) {
    return (
      <span className={className} title={readout.title}>
        {readout.text}
      </span>
    );
  }

  return (
    <button type="button" className={className} title={readout.title} onClick={run}>
      {readout.text}
    </button>
  );
}
