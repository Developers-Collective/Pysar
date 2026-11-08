import { useEffect, useId, useState } from "react";
import type { MidiInputChoice, MidiInputs } from "../../shared/playing";
import { changeSetting, useSettings } from "./settings";
import groups from "./AppearanceSettings.module.css";
import styles from "./MidiSettings.module.css";

const ALL = "all", OFF = "off";

export function MidiSettings() {
  const settings = useSettings();
  const id = useId();
  const inputs = useMidiInputs();
  const choice = settings.midiInput;
  const picked = typeof choice === "object" ? choice.device : null;
  const devices = inputs?.devices ?? [];
  return <section className={groups.group} aria-labelledby={`${id}-title`}>
    <h4 id={`${id}-title`}>Input</h4>
    <label className={styles.row}>
      <span>Devices</span>
      <select value={picked === null ? choice as string : `device:${picked}`} disabled={inputs !== null && !inputs.available}
        onChange={event => changeSetting("midiInput", parseChoice(event.target.value))}>
        <option value={ALL}>All devices</option>
        {devices.map(name => <option key={name} value={`device:${name}`}>{name}</option>)}
        {picked !== null && !devices.includes(picked) && <option value={`device:${picked}`}>{picked} (not connected)</option>}
        <option value={OFF}>Off</option>
      </select>
    </label>
    {inputs && !inputs.available ? <small className={styles.note}>{unavailable()}</small>
      : inputs && !devices.length && <small className={styles.note}>No devices connected. Connect a MIDI device.</small>}
  </section>;
}

function parseChoice(value: string): MidiInputChoice {
  return value.startsWith("device:") ? { device: value.slice("device:".length) } : value === OFF ? OFF : ALL;
}

function unavailable(): string {
  return window.desktop.platform === "linux" ? "MIDI isn't available. Install ALSA (libasound2) and restart the app."
    : "MIDI isn't available on this system.";
}

/** The host's MIDI devices, following hot-plug. null until it answers. */
function useMidiInputs(): MidiInputs | null {
  const [inputs, setInputs] = useState<MidiInputs | null>(null);
  useEffect(() => {
    let active = true;
    const off = window.desktop.onMidiInputsChange(setInputs);
    void window.desktop.getMidiInputs().then(found => { if (active) setInputs(found); }).catch(() => {});
    return () => { active = false; off(); };
  }, []);
  return inputs;
}
