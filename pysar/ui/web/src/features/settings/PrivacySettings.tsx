import { type ReactElement, useId } from "react";
import { changeSetting, useSettings } from "../../core/settings/settings";
import form from "./SettingsForm.module.css";
import { DISCORD_SHARES, UPDATES_CHECK } from "./settingsWords";

/**
 * Show the Updates & privacy settings: whether Pysar checks for updates and
 * whether it shares its activity with Discord.
 */
export function PrivacySettings(): ReactElement {
  const settings = useSettings();
  const id = useId();

  return (
    <>
      <section className={form.group} aria-labelledby={`${id}-updates`}>
        <h2 id={`${id}-updates`} className={form.heading}>
          Updates
        </h2>
        <label className={form.row}>
          <span className={form.label}>Check for updates</span>
          <input
            type="checkbox"
            role="switch"
            className={form.switch}
            checked={settings.checkForUpdates}
            aria-describedby={`${id}-updates-note`}
            onChange={event => changeSetting("checkForUpdates", event.target.checked)}
          />
        </label>
        <small id={`${id}-updates-note`} className={form.footnote}>
          {UPDATES_CHECK}
        </small>
      </section>
      <section className={form.group} aria-labelledby={`${id}-discord`}>
        <h2 id={`${id}-discord`} className={form.heading}>
          Discord
        </h2>
        <label className={form.row}>
          <span className={form.label}>Share activity</span>
          <input
            type="checkbox"
            role="switch"
            className={form.switch}
            checked={settings.discordPresence}
            aria-describedby={`${id}-discord-note`}
            onChange={event => changeSetting("discordPresence", event.target.checked)}
          />
        </label>
        <small id={`${id}-discord-note`} className={form.footnote}>
          {DISCORD_SHARES}
        </small>
      </section>
    </>
  );
}
