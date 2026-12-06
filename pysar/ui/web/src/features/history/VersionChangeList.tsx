// What changed between two versions, item by item, with each setting's value
// before and after. The History view shows it for a version and for a
// comparison. Details shows it in a sound's Versions section.

import type { ComponentType, ReactElement } from "react";
import type { SettingChange, VersionChange } from "../../../shared/sidebar";
import { ArrowRightIcon, type IconProps, MinusIcon, PencilIcon, PlusIcon } from "../../ui/icons";
import panel from "../../ui/panel/panel.module.css";
import { settingChangeText, versionChangeText } from "../patches/patchWording";
import { moreCount } from "./historyWords";
import styles from "./VersionChangeList.module.css";

// The most changes the list shows. It counts the rest below.
const SHOWN = 60;

const MARKS: Record<VersionChange["change"], ComponentType<IconProps>> = {
  added: PlusIcon,
  removed: MinusIcon,
  changed: PencilIcon,
  data: PencilIcon,
};

interface VersionChangeListProps {
  changes: readonly VersionChange[];
  named?: boolean;
  onRevert?: (change: VersionChange) => void;
}

/**
 * Show a list of changes between two versions. Each change shows the item's
 * name, what changed and each setting's value before and after.
 *
 * Pass named={false} when the list is about one sound, like in Details. The
 * names are then left out. Pass onRevert to give each change a Revert button.
 */
export function VersionChangeList({ changes, named = true, onRevert }: VersionChangeListProps): ReactElement {
  const more = changes.length - SHOWN;

  return (
    <>
      <ul className={styles.list}>
        {changes.slice(0, SHOWN).map((change, index) => (
          <ChangeRow key={index} change={change} named={named} onRevert={onRevert} />
        ))}
      </ul>
      {more > 0 && <p className={panel.status}>{moreCount(more)}</p>}
    </>
  );
}

interface ChangeRowProps {
  change: VersionChange;
  named: boolean;
  onRevert?: (change: VersionChange) => void;
}

/** Show one changed item with what changed and its settings' values. */
function ChangeRow({ change, named, onRevert }: ChangeRowProps): ReactElement {
  const Mark = MARKS[change.change];
  const text = versionChangeText(change);
  const showLine = named || text !== "";
  const showText = text !== "" && (!named || change.name !== null);

  return (
    <li className={styles.change} data-change={change.change}>
      <Mark className={styles.mark} />
      <div className={styles.body}>
        {showLine && (
          <div className={styles.line}>
            {named && <span className={styles.name}>{change.name ?? "Player limits"}</span>}
            {showText && <span className={styles.text}>{text}</span>}
          </div>
        )}
        {change.values.length > 0 && (
          <dl className={styles.values}>
            {change.values.map(value => (
              <SettingValues key={value.setting} change={value} />
            ))}
          </dl>
        )}
      </div>
      {onRevert && (
        <button type="button" className={styles.revert} onClick={() => onRevert(change)}>
          Revert
        </button>
      )}
    </li>
  );
}

/** Show a setting's label and its value before and after the change. */
function SettingValues({ change }: { change: SettingChange }): ReactElement {
  const [label, before, after] = settingChangeText(change);

  return (
    <div className={styles.value}>
      <dt>{label}</dt>
      <dd>
        <span className={styles.before}>{before}</span>
        <ArrowRightIcon className={styles.arrow} aria-label="to" />
        <span className={styles.after}>{after}</span>
      </dd>
    </div>
  );
}
