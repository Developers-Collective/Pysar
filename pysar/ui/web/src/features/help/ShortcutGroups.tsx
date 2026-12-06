import { Fragment, type ReactElement } from "react";
import { currentPlatform, keyLabel, shortcutGroups } from "../../core/commands/commandTable";
import styles from "./KeyboardShortcuts.module.css";

/**
 * List every shortcut of this platform under the command table's group titles.
 * The keys come from the command table, so the list can't drift from the app.
 */
export function ShortcutGroups(): ReactElement {
  const platform = currentPlatform();
  const mac = platform === "mac";

  return (
    <div className={styles.groups}>
      {shortcutGroups(platform).map(group => (
        <section key={group.title} aria-label={group.title}>
          <h3>{group.title}</h3>
          <dl>
            {group.shortcuts.map(shortcut => (
              <Fragment key={shortcut.id}>
                <dt>
                  {shortcut.keys.map((combo, index) => (
                    <span key={index} className={styles.combo}>
                      {index > 0 && <span className={styles.or}>/</span>}
                      {combo.map(key => (
                        <kbd key={key}>{keyLabel(key, mac)}</kbd>
                      ))}
                    </span>
                  ))}
                </dt>
                <dd>{shortcut.does}</dd>
              </Fragment>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
