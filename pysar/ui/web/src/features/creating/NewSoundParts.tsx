import type { ReactNode } from "react";
import { WarningIcon } from "../../ui/icons";
import exporting from "../../ui/sheet/ExportOptions.module.css";
import kit from "../../ui/sheet/Sheet.module.css";
import styles from "./NewSoundSheet.module.css";

/** Keep a related set of controls under one accessible heading. */
export function Group({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className={exporting.group} aria-labelledby={id}>
      <h3 id={id} className={exporting.heading}>
        {title}
      </h3>
      {children}
    </section>
  );
}

/**
 * A one-line field with its label.
 *
 * title is the label's tooltip. problem is a live warning about the field's
 * value, shown under the field while there is one.
 */
export function Row({
  id,
  label,
  title,
  problem,
  children,
}: {
  id: string;
  label: string;
  title?: string;
  problem?: string | null;
  children: ReactNode;
}) {
  return (
    <div className={`${exporting.row} ${styles.row}`}>
      <label id={`${id}-label`} className={exporting.label} htmlFor={id} title={title}>
        {label}
      </label>
      {children}
      {problem && (
        <span className={styles.fieldProblem} role="alert">
          <WarningIcon />
          {problem}
        </span>
      )}
    </div>
  );
}

/** A player or a bank that a new sound can be given. */
export interface SetupChoice {
  id: number;
  name: string;
}

/**
 * The fields of a sound that's set up like no other: its player, and for a
 * sequence the bank it plays. A list that is empty shows no field. The sound
 * then gets none of that kind, or the archive's first one.
 */
export function OwnSetup({
  id,
  players,
  banks,
  player,
  bank,
  disabled,
  onPlayer,
  onBank,
}: {
  id: string;
  players: readonly SetupChoice[];
  banks: readonly SetupChoice[];
  player: number | null;
  bank: number | null;
  disabled: boolean;
  onPlayer(player: number): void;
  onBank(bank: number): void;
}) {
  const choice = (
    key: string,
    label: string,
    choices: readonly SetupChoice[],
    value: number | null,
    onChange: (value: number) => void,
  ) =>
    choices.length > 0 && (
      <Row id={`${id}-${key}`} label={label}>
        <select
          id={`${id}-${key}`}
          className={`${kit.select} ${styles.control} ${styles.data}`}
          disabled={disabled}
          value={value ?? choices[0]!.id}
          onChange={event => onChange(Number(event.target.value))}
        >
          {choices.map(each => (
            <option key={each.id} value={each.id}>
              {each.name}
            </option>
          ))}
        </select>
      </Row>
    );

  return (
    <>
      {choice("player", "Player", players, player, onPlayer)}
      {choice("bank", "Bank", banks, bank, onBank)}
    </>
  );
}
