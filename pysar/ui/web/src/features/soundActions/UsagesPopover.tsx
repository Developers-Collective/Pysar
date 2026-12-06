import type { ReactElement } from "react";
import { KindIcon } from "../../ui/icons";
import { ActionPopover } from "../../ui/menus/ActionPopover";
import styles from "../../ui/menus/ActionPopover.module.css";
import type { Anchor } from "../../ui/menus/menuModel";
import { fileSoundsLine, labelOf, noUsages, SELECT_IN_LIST, sharingHeading, usagesLabel } from "./actionWords";
import type { SoundUsages } from "./soundActionsHost";

interface UsagesPopoverProps {
  anchor: Anchor;
  usages: SoundUsages;

  /** Select a sound in the list. */
  onShow(soundId: number): void;
  onClose(): void;
}

/**
 * Show Find usages for a sound: the groups and sound sets that it's in, and
 * the other sounds that play what it plays. Picking one of those sounds
 * selects it in the list.
 */
export function UsagesPopover({ anchor, usages, onShow, onClose }: UsagesPopoverProps): ReactElement {
  const label = labelOf(usages);
  const rest = fileSoundsLine(usages);
  const empty = !usages.groups.length && !usages.soundSets.length && !usages.sharing.length;
  const groupsHeading = usages.groups.length === 1 ? "Group" : "Groups";
  const setsHeading = usages.soundSets.length === 1 ? "Sound set" : "Sound sets";
  const sharing = sharingHeading(usages.plays);

  return (
    <ActionPopover anchor={anchor} label={usagesLabel(label)} onClose={onClose}>
      <h2 className={`${styles.title} ${styles.mono}`}>{label}</h2>
      {empty && <p className={styles.fine}>{noUsages(usages)}</p>}
      {usages.groups.length > 0 && <Names heading={groupsHeading} names={usages.groups} />}
      {usages.soundSets.length > 0 && <Names heading={setsHeading} names={usages.soundSets} />}
      {usages.sharing.length > 0 && (
        <section className={styles.section} aria-label={sharing}>
          <h3 className={styles.heading}>
            {sharing}
            {usages.file && <span className={styles.mono}>{usages.file}</span>}
          </h3>
          <ul className={styles.list}>
            {usages.sharing.map(sound => (
              <li key={sound.soundId}>
                <button
                  type="button"
                  className={`${styles.soundLink} ${styles.mono}`}
                  data-kind={sound.type}
                  title={SELECT_IN_LIST}
                  onClick={() => {
                    onClose();
                    onShow(sound.soundId);
                  }}
                >
                  <KindIcon kind={sound.type} />
                  <span>{labelOf(sound)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {rest && <p className={styles.fine}>{rest}</p>}
      <div className={styles.actions}>
        <button type="button" className={styles.primary} data-primary="" onClick={onClose}>
          Close
        </button>
      </div>
    </ActionPopover>
  );
}

/** List the names of a sound's groups or sound sets under a heading. */
function Names({ heading, names }: { heading: string; names: string[] }): ReactElement {
  return (
    <section className={styles.section} aria-label={heading}>
      <h3 className={styles.heading}>{heading}</h3>
      <ul className={`${styles.list} ${styles.mono}`}>
        {names.map(name => (
          <li key={name}>{name}</li>
        ))}
      </ul>
    </section>
  );
}
