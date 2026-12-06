import {
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useState,
} from "react";
import buttons from "../Button.module.css";
import { PencilIcon } from "../icons";
import { ENTER_NAME } from "./listWords";
import styles from "./StageTitle.module.css";

/** The title over a view's stage for the picked item, like a group. */
export interface StageTitleProps {
  /** The item's stored name, or null when it has none. */
  name: string | null;

  /** What the title shows: the name, or a stand-in like "Group 3". */
  label: string;
  index: number;
  busy: boolean;
  canRename: boolean;

  /** Whether the rename form shows in the title's place. */
  renaming: boolean;
  onRenaming(renaming: boolean): void;

  /** Rename the item. Resolves with the refusal, or with null once renamed. */
  onRename(name: string): Promise<string | null>;

  /** The ID of the heading, for a region that the title labels. */
  headingId?: string;

  /** Marks after the ID, like a badge of what a player plays. */
  children?: ReactNode;
}

/**
 * Render the picked item's name and ID. A stand-in label shows muted.
 *
 * The pencil swaps the title for a one-line rename form, and so does the
 * view when it sets renaming, like for a new item. Escape and Cancel leave
 * the name as it is.
 */
export function StageTitle(props: StageTitleProps): ReactElement {
  const { name, label, index, busy, canRename, renaming, onRenaming, headingId, children } = props;
  if (renaming && canRename) {
    return <RenameForm name={name} busy={busy} onRename={props.onRename} onClose={() => onRenaming(false)} />;
  }

  return (
    <div className={styles.title}>
      <h2 id={headingId} data-unnamed={name === null || undefined}>
        {label}
      </h2>
      <span className={styles.id}>#{index}</span>
      {children}
      {canRename && (
        <button
          type="button"
          className={styles.pencil}
          disabled={busy}
          aria-label="Rename"
          title="Rename"
          onClick={() => onRenaming(true)}
        >
          <PencilIcon />
        </button>
      )}
    </div>
  );
}

interface RenameFormProps {
  name: string | null;
  busy: boolean;
  onRename(name: string): Promise<string | null>;
  onClose(): void;
}

/**
 * Edit an item's name in one line. The name starts selected, so typing
 * replaces it.
 */
function RenameForm({ name, busy, onRename, onClose }: RenameFormProps): ReactElement {
  const [draft, setDraft] = useState(name ?? "");
  const [error, setError] = useState("");

  async function apply(): Promise<void> {
    const next = draft.trim();
    if (!next) {
      setError(ENTER_NAME);
      return;
    }

    if (next === name) {
      onClose();
      return;
    }

    const refused = await onRename(next);
    if (refused) {
      setError(refused);
    } else {
      onClose();
    }
  }

  const onSubmit = (event: FormEvent): void => {
    event.preventDefault();
    void apply();
  };

  const onChange = (event: ChangeEvent<HTMLInputElement>): void => {
    setDraft(event.target.value);
    setError("");
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
    }
  };

  return (
    <form className={styles.rename} onSubmit={onSubmit}>
      <input
        className={styles.field}
        aria-label="Name"
        value={draft}
        autoFocus
        spellCheck={false}
        aria-invalid={Boolean(error) || undefined}
        disabled={busy}
        onFocus={event => event.target.select()}
        onChange={onChange}
        onKeyDown={onKeyDown}
      />
      <button type="submit" className={`${buttons.primary} ${buttons.sm}`} disabled={busy}>
        Rename
      </button>
      <button type="button" className={`${buttons.button} ${buttons.sm}`} disabled={busy} onClick={onClose}>
        Cancel
      </button>
      {error && (
        <p className={styles.renameError} role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
