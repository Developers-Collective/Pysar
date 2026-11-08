import type { VersionChange } from "../../shared/sidebar";
import { ArrowRightIcon, MinusIcon, PencilIcon, PlusIcon } from "../icons";
import panel from "../sidebar/panel.module.css";
import { settingChangeText, versionChangeText } from "./patchWording";
import styles from "./VersionChangeList.module.css";

// What changed between two versions, item by item, with each setting's value before and after. The History view's
// versions and comparisons and the sound inspector's versions show it.

// Items listed at most. The rest are counted.
const SHOWN = 60;

/** onRevert adds Revert to each change */
export function VersionChangeList({ changes, named = true, onRevert }: {
  changes: readonly VersionChange[]; named?: boolean; onRevert?: (change: VersionChange) => void;
}) {
  const more = changes.length - SHOWN;
  return <>
    <ul className={styles.list}>
      {changes.slice(0, SHOWN).map((change, index) => {
        const Mark = change.change === "added" ? PlusIcon : change.change === "removed" ? MinusIcon : PencilIcon;
        const text = versionChangeText(change);
        return <li key={index} className={styles.change} data-change={change.change}>
          <Mark className={styles.mark} />
          <div className={styles.body}>
            {(named || text) && <div className={styles.line}>
              {named && <span className={styles.name}>{change.name ?? "Player limits"}</span>}
              {text && (!named || change.name !== null) && <span className={styles.text}>{text}</span>}
            </div>}
            {change.values.length > 0 && <dl className={styles.values}>
              {change.values.map(value => {
                const [label, before, after] = settingChangeText(value);
                return <div key={value.setting} className={styles.value}>
                  <dt>{label}</dt>
                  <dd><span className={styles.before}>{before}</span><ArrowRightIcon className={styles.arrow} aria-label="to" />
                    <span className={styles.after}>{after}</span></dd>
                </div>;
              })}
            </dl>}
          </div>
          {onRevert && <button type="button" className={styles.revert} onClick={() => onRevert(change)}>Revert</button>}
        </li>;
      })}
    </ul>
    {more > 0 && <p className={panel.status}>{more.toLocaleString("en-US")} more</p>}
  </>;
}
