// The branch bar above the version graph, the new branch field and the inline
// name field that versions and branches share. Lane colors live here too.

import {
  type FocusEvent,
  type ReactElement,
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import type { Branch, Branches } from "../../../shared/sidebar";
import { errorMessage } from "../../core/common";
import { showError } from "../../core/pageErrors";
import { BranchIcon, PencilIcon, SmallCheckIcon, SmallChevronDownIcon, SmallCloseIcon } from "../../ui/icons";
import panel from "../../ui/panel/panel.module.css";
import { createBranch, deleteBranch, renameBranch, switchBranch } from "./historyHost";
import {
  currentBranch,
  DELETE_BRANCH_FAILED,
  deleteLabel,
  RENAME_BRANCH_FAILED,
  renameLabel,
  SWITCH_FAILED,
} from "./historyWords";
import styles from "./VersionGraph.module.css";

// The number of lane classes in VersionGraph.module.css, .lane0 to .lane5.
// Lanes past the last class start over at .lane0.
const LANE_COLORS = 6;

/** Return the class that colors an element in its lane's color. */
export const laneColor = (lane: number): string | undefined => styles[`lane${lane % LANE_COLORS}`];

/** Run a host call and show an error titled failed if the call fails. */
export function reportFailure(action: Promise<unknown>, failed: string): void {
  void action.catch(error => showError(failed, error));
}

/**
 * Show a pill in a lane's color that names the lane's branch. The name is
 * there because a color alone never tells branches apart.
 */
export function BranchPill({ name, lane, current }: { name: string; lane: number; current: boolean }): ReactElement {
  return (
    <span
      className={`${styles.pill} ${laneColor(lane)}`}
      data-current={current || undefined}
      title={current ? currentBranch(name) : name}
    >
      {current && <SmallCheckIcon className={styles.pillIcon} />}
      <span className={styles.pillName}>{name}</span>
    </span>
  );
}

interface BranchBarProps {
  archiveId: string;
  branches: Branches;
  laneOf: Map<string, number>;
  onNew(): void;
}

/**
 * Show the current branch's button and the New branch button. The branch
 * button opens a menu of all branches to switch to, rename or delete.
 */
export function BranchBar({ archiveId, branches, laneOf, onNew }: BranchBarProps): ReactElement {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);

  // Close the open menu on a click outside it or on Escape.
  useEffect(() => {
    if (!open) {
      return;
    }

    const close = (event: PointerEvent): void => {
      const inside = event.target instanceof Node && menu.current?.contains(event.target);
      if (!inside) {
        setOpen(false);
      }
    };

    const escape = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);

    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  const lane = (name: string): number => laneOf.get(name) ?? 0;

  return (
    <div className={styles.branchBar}>
      <div ref={menu} className={styles.branchMenuAnchor}>
        <button
          type="button"
          className={styles.branchButton}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <BranchIcon className={`${styles.branchIcon} ${laneColor(lane(branches.current))}`} />
          <span className={styles.branchName}>{branches.current}</span>
          <SmallChevronDownIcon className={styles.branchChevron} />
        </button>
        {open && (
          <div className={styles.branchMenu} role="menu" aria-label="Branches">
            {branches.branches.map(branch => (
              <BranchItem
                key={branch.name}
                archiveId={archiveId}
                branch={branch}
                lane={lane(branch.name)}
                current={branch.name === branches.current}
                onPicked={() => setOpen(false)}
              />
            ))}
          </div>
        )}
      </div>
      <button type="button" className={panel.button} data-small="" onClick={onNew}>
        New branch
      </button>
    </div>
  );
}

interface BranchItemProps {
  archiveId: string;
  branch: Branch;
  lane: number;
  current: boolean;

  /** Close the menu after the user switches to the branch or deletes it. */
  onPicked(): void;
}

/**
 * Show one branch of the branch menu. Clicking another branch switches to it.
 * Every branch can be renamed, and every branch but the current one deleted.
 */
function BranchItem({ archiveId, branch, lane, current, onPicked }: BranchItemProps): ReactElement {
  const [renaming, setRenaming] = useState(false);

  const rename = (name: string | null): void => {
    setRenaming(false);
    if (name && name !== branch.name) {
      reportFailure(renameBranch(archiveId, branch.name, name), RENAME_BRANCH_FAILED);
    }
  };

  const choose = (): void => {
    onPicked();
    if (!current) {
      reportFailure(switchBranch(archiveId, branch.name), SWITCH_FAILED);
    }
  };

  const remove = (): void => {
    onPicked();
    reportFailure(deleteBranch(archiveId, branch.name), DELETE_BRANCH_FAILED);
  };

  if (renaming) {
    return (
      <div className={styles.branchItem}>
        <InlineName initial={branch.name} placeholder={branch.name} label="Branch name" onDone={rename} />
      </div>
    );
  }

  return (
    <div className={styles.branchItem} data-current={current || undefined}>
      <button
        type="button"
        role="menuitemradio"
        aria-checked={current}
        className={styles.branchChoice}
        onClick={choose}
      >
        <span className={`${styles.dot} ${laneColor(lane)}`} />
        <span className={styles.branchName}>{branch.name}</span>
        {current && <SmallCheckIcon className={styles.check} />}
      </button>
      <button
        type="button"
        className={styles.iconAction}
        aria-label={renameLabel(branch.name)}
        title="Rename"
        onClick={() => setRenaming(true)}
      >
        <PencilIcon />
      </button>
      {!current && (
        <button
          type="button"
          className={styles.iconAction}
          aria-label={deleteLabel(branch.name)}
          title="Delete"
          onClick={remove}
        >
          <SmallCloseIcon />
        </button>
      )}
    </div>
  );
}

interface NewBranchProps {
  archiveId: string;
  at: string | null;
  label: string | null;
  onDone(): void;
}

/**
 * Show a name field for a new branch. Enter creates the branch at the version
 * with the ID at, or at the current branch's newest version when at is null.
 *
 * label names that version, like "Original", and shows after the field. Pass
 * null to show no label. An error from the host stays next to the field.
 */
export function NewBranch({ archiveId, at, label, onDone }: NewBranchProps): ReactElement {
  const [error, setError] = useState("");

  const create = async (name: string | null): Promise<void> => {
    if (!name) {
      onDone();
      return;
    }

    try {
      if (await createBranch(archiveId, name, at)) {
        onDone();
      }
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  return (
    <div className={styles.newBranch}>
      <BranchIcon className={styles.newBranchIcon} />
      <InlineName
        initial=""
        placeholder="Branch name"
        label="New branch name"
        onDone={name => void create(name)}
        keepOpen
      />
      {label && <span className={styles.meta}>at {label}</span>}
      {error && (
        <span className={styles.error} role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

interface InlineNameProps {
  initial: string;
  placeholder: string;

  /** The field's accessible name. */
  label: string;
  onDone(name: string | null): void;
  keepOpen?: boolean;
}

/**
 * Show an inline text field for a name. The field calls onDone with the name.
 *
 * Enter and leaving the field keep the typed name. Escape cancels and passes
 * the initial name back. An empty name arrives as null.
 *
 * Pass keepOpen when the caller closes the field itself once it accepts the
 * name. The field then stays after Enter, so a refused name can be fixed.
 * Leaving the field does nothing then, and Escape passes null.
 */
export function InlineName({ initial, placeholder, label, onDone, keepOpen = false }: InlineNameProps): ReactElement {
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  const finish = (name: string | null): void => {
    if (done.current) {
      return;
    }

    done.current = !keepOpen;
    onDone(name);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Enter") {
      event.preventDefault();
      finish(event.currentTarget.value.trim() || null);
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      done.current = false;
      finish(keepOpen ? null : initial || null);
    }
  };

  const onBlur = (event: FocusEvent<HTMLInputElement>): void => {
    if (!keepOpen) {
      finish(event.currentTarget.value.trim() || null);
    }
  };

  return (
    <input
      ref={input}
      className={styles.nameField}
      type="text"
      defaultValue={initial}
      placeholder={placeholder}
      aria-label={label}
      maxLength={80}
      spellCheck={false}
      autoComplete="off"
      onKeyDown={onKeyDown}
      onBlur={onBlur}
    />
  );
}
