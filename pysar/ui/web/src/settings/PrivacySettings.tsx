import { useId } from "react";
import { changeSetting, useSettings } from "./settings";
import groups from "./AppearanceSettings.module.css";
import styles from "./PrivacySettings.module.css";

export function PrivacySettings() {
  const settings = useSettings();
  const id = useId();
  return <>
    <section className={groups.group} aria-labelledby={`${id}-title`}>
      <h4 id={`${id}-title`}>Discord</h4>
      <p>
        Shares app activity and the open resource type. File names and game titles stay private.
      </p>
      <label className={styles.toggle}>
        <span>Share activity</span>
        <input
          type="checkbox"
          role="switch"
          checked={settings.discordPresence}
          onChange={(event) => changeSetting("discordPresence", event.target.checked)}
        />
      </label>
      <small className={styles.note}>Requires the desktop app to be running.</small>
    </section>
    <section className={groups.group} aria-labelledby={`${id}-updates`}>
      <h4 id={`${id}-updates`}>Updates</h4>
      <p>
        Checks GitHub for updates several times a day. No archive data is sent.
      </p>
      <label className={styles.toggle}>
        <span>Check for updates</span>
        <input
          type="checkbox"
          role="switch"
          checked={settings.checkForUpdates}
          onChange={(event) => changeSetting("checkForUpdates", event.target.checked)}
        />
      </label>
    </section>
  </>;
}
