import { type ReactElement, useId, useState } from "react";
import type { RepairCheck, RepairFinding } from "../../../shared/repairs";
import { count } from "../../core/wording/words";
import { breakable } from "../../ui/details/InspectorParts";
import { SlashCircleIcon, SmallChevronDownIcon } from "../../ui/icons";
import kit from "../../ui/sheet/Sheet.module.css";
import styles from "./RepairSheet.module.css";
import { type Cluster, choosable, clusterState, moreLikeIt, type RepairGroup, subRows } from "./repairModel";
import { showAll, showCount } from "./repairWords";

/** The check and the chosen fixes that every row of the Repair sheet shows. */
interface ChoiceProps {
  check: RepairCheck;
  chosen: ReadonlySet<number>;
  disabled: boolean;
  onChoose(findings: readonly RepairFinding[], on: boolean): void;
}

interface GroupProps extends ChoiceProps {
  group: RepairGroup;
}

/**
 * Show one group of the Repair sheet, like Guesses: a heading with the
 * group's count, then a row for each cluster.
 */
export function Group({ group, ...choices }: GroupProps): ReactElement {
  const id = useId();

  return (
    <section className={styles.group} aria-labelledby={id}>
      <h3 id={id} className={styles.heading}>
        {group.title}
        <span className={styles.count}>{count(group.count)}</span>
      </h3>
      <ul className={`${kit.list} ${styles.list}`}>
        {group.clusters.map(cluster => (
          <ClusterRow key={cluster.key} cluster={cluster} {...choices} />
        ))}
      </ul>
    </section>
  );
}

interface ClusterRowProps extends ChoiceProps {
  cluster: Cluster;
}

/**
 * Show a cluster's first finding and its fix, with one checkbox for the whole
 * cluster. A cluster of several findings opens to list each one.
 */
function ClusterRow({ cluster, check, chosen, disabled, onChoose }: ClusterRowProps): ReactElement {
  const [expanded, setExpanded] = useState(false);

  // A cluster can hold thousands of findings. The opened list shows the first
  // SUB_ROWS findings until the user picks Show all.
  const [all, setAll] = useState(false);
  const boxId = useId();
  const subId = useId();

  const [first] = cluster.findings;
  const several = cluster.findings.length > 1;
  const open = several && expanded;
  const { shown, more } = subRows(cluster, all);
  const state = clusterState(cluster, chosen, check);
  const disclosure = open ? "Hide" : showCount(cluster.findings.length);

  return (
    <li className={styles.row} data-lost={first.fix === null || undefined}>
      <div className={styles.main}>
        <Control
          id={boxId}
          finding={first}
          check={check}
          disabled={disabled}
          checked={state === "all"}
          mixed={state === "some"}
          onChange={on => onChoose(cluster.findings, on)}
        />
        <label className={styles.text} htmlFor={choosable(first, check) ? boxId : undefined}>
          <span className={styles.message}>
            {several ? breakable(first.message) : <Message finding={first} />}
            {several && <span className={styles.more}> {moreLikeIt(cluster)}</span>}
          </span>
          {first.fix && <span className={styles.fix}>{first.fix.description}</span>}
        </label>
        <span className={styles.end}>
          {first.fix?.certainty === "guess" && <span className={styles.tag}>Guess</span>}
          {several && (
            <button
              type="button"
              className={styles.disclosure}
              aria-expanded={open}
              aria-controls={subId}
              onClick={() => setExpanded(!expanded)}
            >
              {disclosure}
              <SmallChevronDownIcon />
            </button>
          )}
        </span>
      </div>
      {open && (
        <ul id={subId} className={styles.sub}>
          {shown.map(finding => (
            <SubRow
              key={finding.id}
              finding={finding}
              check={check}
              chosen={chosen}
              disabled={disabled}
              onChoose={onChoose}
            />
          ))}
          {more > 0 && (
            <li className={styles.subMore}>
              <button type="button" className={styles.disclosure} onClick={() => setAll(true)}>
                {showAll(cluster.findings.length)}
              </button>
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

interface SubRowProps extends ChoiceProps {
  finding: RepairFinding;
}

/** Show one finding of an opened cluster with its own checkbox. */
function SubRow({ finding, check, chosen, disabled, onChoose }: SubRowProps): ReactElement {
  const boxId = useId();

  return (
    <li className={styles.subRow}>
      <Control
        id={boxId}
        finding={finding}
        check={check}
        disabled={disabled}
        checked={chosen.has(finding.id)}
        onChange={on => onChoose([finding], on)}
      />
      <label className={styles.message} htmlFor={choosable(finding, check) ? boxId : undefined}>
        <Message finding={finding} />
      </label>
    </li>
  );
}

/**
 * Show a finding's message followed by each sound that the finding is about,
 * like "#117 STRM_N_CIRCUIT1_N". A sound that the message already names by
 * its ID is left out.
 */
function Message({ finding }: { finding: RepairFinding }): ReactElement {
  const sounds = finding.items.filter(
    item => item.soundId !== undefined && !finding.message.includes(`#${item.soundId} `),
  );

  return (
    <>
      {breakable(finding.message)}
      {sounds.map(item => (
        <span key={item.soundId} className={styles.sound}>
          #{item.soundId} {item.name}
        </span>
      ))}
    </>
  );
}

interface ControlProps {
  /** The checkbox's id, for the label beside it. */
  id: string;
  finding: RepairFinding;
  check: RepairCheck;
  checked: boolean;

  /** Show the checkbox as partly checked, for a partly chosen cluster. */
  mixed?: boolean;
  disabled: boolean;
  onChange(on: boolean): void;
}

/**
 * Show the checkbox in front of a finding. A finding without a fix gets a
 * mark instead, and a read-only archive leaves the place empty.
 */
function Control({ id, finding, check, checked, mixed = false, disabled, onChange }: ControlProps): ReactElement {
  if (finding.fix === null) {
    return <SlashCircleIcon className={styles.mark} aria-hidden="true" />;
  }

  if (check.readOnly) {
    return <span className={styles.mark} />;
  }

  return (
    <input
      id={id}
      type="checkbox"
      className={`${kit.box} ${styles.box}`}
      checked={checked}
      disabled={disabled}
      ref={box => {
        if (box) {
          box.indeterminate = mixed;
        }
      }}
      onChange={event => onChange(event.target.checked)}
    />
  );
}
