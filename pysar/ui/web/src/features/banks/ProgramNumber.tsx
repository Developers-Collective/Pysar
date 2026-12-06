import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { BankDetails, BankProgram } from "../../../shared/banks";
import buttons from "../../ui/Button.module.css";
import { PencilIcon } from "../../ui/icons";
import styles from "./BankInspector.module.css";
import type { BankCommands } from "./bankInspectorModel";
import { firstFreeProgram, programRange } from "./banksModel";
import { MOVE_PROGRAM_TITLE, moveTitle } from "./banksWords";

const SMALL = `${buttons.button} ${buttons.sm}`;
const PRIMARY = `${buttons.primary} ${buttons.sm}`;

/**
 * The Program # row of the program's facts. While editing, a field that
 * starts at the first free number moves the program to the number typed.
 * Escape and Cancel keep the number.
 *
 * commands is null while the bank can't be changed. The row then has no
 * pencil and never edits.
 */
export function ProgramNumber({
  details,
  program,
  commands,
  editing,
  onEditing,
}: {
  details: BankDetails;
  program: BankProgram;
  commands: BankCommands | null;
  editing: boolean;
  onEditing(editing: boolean): void;
}) {
  const pencil = useRef<HTMLButtonElement>(null);

  // The pencil comes back in place of the form that had the focus. Render it
  // at once so the focus can go back to it.
  function stop(): void {
    flushSync(() => onEditing(false));
    pencil.current?.focus();
  }

  return (
    <div>
      <dt>Program #</dt>
      <dd>
        {editing && commands ? (
          <MoveForm details={details} program={program} commands={commands} onCancel={stop} />
        ) : (
          <span className={styles.number}>
            #{program.number}
            {commands && (
              <button
                ref={pencil}
                type="button"
                className={styles.pencil}
                aria-label="Change program number"
                title={MOVE_PROGRAM_TITLE}
                onClick={() => onEditing(true)}
              >
                <PencilIcon />
              </button>
            )}
          </span>
        )}
      </dd>
    </div>
  );
}

// The number field with Save and Cancel. Save stays off while the number is
// taken or outside the program's range, and a short warning says which.
function MoveForm({
  details,
  program,
  commands,
  onCancel,
}: {
  details: BankDetails;
  program: BankProgram;
  commands: BankCommands;
  onCancel(): void;
}) {
  const [low, high] = programRange(details, program);
  const [to, setTo] = useState(String(firstFreeProgram(details, program)));
  const target = Number(to);
  const blank = to.trim() === "";
  const taken = !blank && details.programs.some(each => each.number === target);
  const outside = !blank && (!Number.isInteger(target) || target < low || target > high);
  const allowed = !blank && !taken && !outside;

  return (
    <form
      className={styles.numberForm}
      onSubmit={event => {
        event.preventDefault();
        if (allowed) {
          void commands.moveProgram(target, false);
        }
      }}
    >
      <input
        type="number"
        aria-label="Program number"
        title={moveTitle(low, high)}
        min={low}
        max={high}
        value={to}
        autoFocus
        aria-invalid={taken || outside || undefined}
        onChange={event => setTo(event.target.value)}
        onKeyDown={event => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          }
        }}
      />
      <button type="submit" className={PRIMARY} disabled={!allowed}>
        Save
      </button>
      <button type="button" className={SMALL} onClick={onCancel}>
        Cancel
      </button>
      {taken && <span className={styles.warning}>Taken</span>}
      {outside && !taken && (
        <span className={styles.warning}>
          {low}–{high}
        </span>
      )}
    </form>
  );
}
