import { type ReactElement, useEffect, useId, useState } from "react";
import type { MidiInputChoice, MidiInputs } from "../../../shared/playing";
import { detectPlatform } from "../../core/common";
import { changeSetting, useSettings } from "../../core/settings/settings";
import { getMidiInputs, onMidiInputsChange } from "../keyboard/keyboardHost";
import styles from "./MidiSettings.module.css";
import form from "./SettingsForm.module.css";
import { MIDI_NEEDS_ALSA, MIDI_UNAVAILABLE, NO_MIDI_DEVICES, notConnected } from "./settingsWords";

const ALL = "all";
const OFF = "off";
const DEVICE = "device:";

/**
 * Show the MIDI settings: the input that plays Pysar's keyboards and the
 * devices connected right now. The input is every device, one device or none.
 */
export function MidiSettings(): ReactElement {
  const settings = useSettings();
  const id = useId();
  const inputs = useMidiInputs();

  const choice = settings.midiInput;
  const picked = typeof choice === "object" ? choice.device : null;
  const devices = inputs?.devices ?? [];
  const unavailable = inputs !== null && !inputs.available;
  const missing = picked !== null && !devices.includes(picked);

  return (
    <>
      <section className={form.group} aria-labelledby={`${id}-title`}>
        <h2 id={`${id}-title`} className={form.heading}>
          Input
        </h2>
        <label className={form.row}>
          <span className={form.label}>Devices</span>
          <select
            className={form.select}
            value={choiceValue(choice)}
            disabled={unavailable}
            onChange={event => changeSetting("midiInput", parseChoice(event.target.value))}
          >
            <option value={ALL}>All devices</option>
            {devices.map(name => (
              <option key={name} value={`${DEVICE}${name}`}>
                {name}
              </option>
            ))}
            {missing && <option value={`${DEVICE}${picked}`}>{notConnected(picked)}</option>}
            <option value={OFF}>Off</option>
          </select>
        </label>
      </section>
      {inputs && <ConnectedDevices inputs={inputs} />}
    </>
  );
}

/** List the connected devices, each after a dot, or say why there are none. */
function ConnectedDevices({ inputs }: { inputs: MidiInputs }): ReactElement {
  const id = useId();
  const empty = emptyReason(inputs);

  return (
    <section className={form.group} aria-labelledby={id}>
      <h2 id={id} className={form.heading}>
        Connected devices
      </h2>
      {empty === null ? (
        <ul className={styles.devices}>
          {inputs.devices.map(name => (
            <li key={name}>
              <span className={styles.dot} aria-hidden="true" />
              {name}
            </li>
          ))}
        </ul>
      ) : (
        <p className={form.footnote}>{empty}</p>
      )}
    </section>
  );
}

/** Return the select's value for a setting: "all", "off" or "device:NAME". */
function choiceValue(choice: MidiInputChoice): string {
  return typeof choice === "object" ? `${DEVICE}${choice.device}` : choice;
}

/** Turn a value of the select back into the setting. */
function parseChoice(value: string): MidiInputChoice {
  if (value.startsWith(DEVICE)) {
    return { device: value.slice(DEVICE.length) };
  }

  return value === OFF ? OFF : ALL;
}

/** Return why no device is listed, or null while devices are connected. */
function emptyReason(inputs: MidiInputs): string | null {
  if (!inputs.available) {
    return detectPlatform() === "linux" ? MIDI_NEEDS_ALSA : MIDI_UNAVAILABLE;
  }

  return inputs.devices.length ? null : NO_MIDI_DEVICES;
}

/**
 * Return the host's MIDI inputs and keep them current as devices connect
 * and disconnect. Return null until the host answers.
 */
function useMidiInputs(): MidiInputs | null {
  const [inputs, setInputs] = useState<MidiInputs | null>(null);

  useEffect(() => {
    let active = true;
    const off = onMidiInputsChange(setInputs);
    void getMidiInputs()
      .then(found => {
        if (active) {
          setInputs(found);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
      off();
    };
  }, []);

  return inputs;
}
