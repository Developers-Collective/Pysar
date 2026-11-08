import { useId, useMemo, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { PastePlan } from "../../shared/pasting";
import { ChevronRightIcon, ResetIcon } from "../icons";
import { asksSampleFormat, autoGroups, chosenGroups, sampleFormatHint, type SheetChoices } from "./pasteChoices";
import type { SheetAction } from "./pasteSheetModel";
import { FIDELITIES, optionsSummary } from "./pasteWording";
import styles from "./PasteSheet.module.css";

// localStorage is per origin, so all windows share this.
const OPTIONS_KEY = "pysar.pasteSheet.optionsOpen";

function storedOpen(): boolean {
  try {
    return window.localStorage.getItem(OPTIONS_KEY) === "true";
  } catch {
    return false;
  }
}

function storeOpen(open: boolean) {
  try {
    window.localStorage.setItem(OPTIONS_KEY, String(open));
  } catch {
    // Storage disabled or full. It just opens closed next time.
  }
}

/** The Options disclosure: groups, fidelity for ports, and sample format. Remembers whether
    the user left it open. */
export function Options({ plan, choices, opened = false, dispatch }: {
  plan: PastePlan;
  choices: SheetChoices;
  /** Force it open, as after Change Options…. */
  opened?: boolean;
  dispatch(action: SheetAction): void;
}) {
  const [open, setOpen] = useState(() => opened || storedOpen());
  const id = useId();
  const fidelity = FIDELITIES.find(each => each.value === choices.fidelity) ?? FIDELITIES[0];
  const defaultFormat = plan.sampleFormats[0]?.value ?? "";
  const auto = useMemo(() => new Set(autoGroups(plan, choices)), [plan, choices]);
  const groups = chosenGroups(plan, choices);
  const following = choices.groups === null;
  const formatHint = sampleFormatHint(plan, choices);

  function toggle() {
    const next = !open;
    setOpen(next);
    storeOpen(next);
  }

  // Radio-group arrow keys for the segmented control.
  function onFidelityKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const index = FIDELITIES.findIndex(each => each.value === choices.fidelity);
    const step = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
    const next = FIDELITIES[(index + step + FIDELITIES.length) % FIDELITIES.length];
    if (!next) return;
    dispatch({ type: "options", change: { fidelity: next.value } });
    event.currentTarget.querySelector<HTMLElement>(`[data-value="${next.value}"]`)?.focus();
  }

  return (
    <section className={styles.options} data-open={open}>
      <button type="button" className={styles.disclosure} aria-expanded={open} aria-controls={id} onClick={toggle}>
        <ChevronRightIcon /><span>Options</span>
        {!open && <span className={styles.summary}>{optionsSummary(plan, choices)}</span>}
      </button>
      {open && (
        <div id={id} className={styles.optionsBody}>
          {plan.groups.length > 0 && <>
            <span className={styles.fieldLabel} id={`${id}-groups`}>Groups</span>
            <div>
              <div className={styles.chips} role="group" aria-labelledby={`${id}-groups`}>
                <button type="button" className={styles.chip} aria-pressed={groups.length === 0}
                  onClick={() => dispatch({ type: "groups", groups: [] })}>None</button>
                {plan.groups.map(group => {
                  const suggested = auto.has(group.index);
                  return (
                    <button key={group.index} type="button" className={styles.chip} aria-pressed={groups.includes(group.index)}
                      data-suggested={suggested || undefined} title={suggested ? `${group.name}: where the players chosen put the files` : group.name}
                      onClick={() => dispatch({ type: "toggleGroup", group: group.index })}>{group.name}</button>
                  );
                })}
              </div>
              <p className={styles.optionHint}>
                {following ? <><span className={styles.dot} aria-hidden="true" />Follow the players chosen</> : <>
                  Chosen by hand
                  <button type="button" className={styles.auto} onClick={() => dispatch({ type: "groups", groups: null })}><ResetIcon />Auto</button>
                </>}
              </p>
            </div>
          </>}

          {plan.mode === "port" && <>
            <span className={styles.fieldLabel} id={`${id}-fidelity`}>Fidelity</span>
            <div>
              <div className={styles.segmented} role="radiogroup" aria-labelledby={`${id}-fidelity`} data-value={choices.fidelity} onKeyDown={onFidelityKey}>
                <span className={styles.thumb} aria-hidden="true" />
                {FIDELITIES.map(each => (
                  <button key={each.value} type="button" role="radio" data-value={each.value} aria-checked={choices.fidelity === each.value}
                    tabIndex={choices.fidelity === each.value ? 0 : -1} onClick={() => dispatch({ type: "options", change: { fidelity: each.value } })}>{each.label}</button>
                ))}
              </div>
              <p className={styles.optionHint}>{fidelity?.hint(plan.target.platform)}</p>
            </div>
          </>}

          {asksSampleFormat(plan, choices) && <>
            <label className={styles.fieldLabel} htmlFor={`${id}-format`}>Sample format</label>
            <div>
              <select id={`${id}-format`} className={styles.select} value={choices.sampleFormat ?? defaultFormat}
                onChange={event => dispatch({ type: "options", change: { sampleFormat: event.target.value === defaultFormat ? null : event.target.value } })}>
                {plan.sampleFormats.map((format, index) => (
                  <option key={format.value} value={format.value}>{index === 0 ? `${format.label} (the ${plan.target.platform}'s default)` : format.label}</option>
                ))}
              </select>
              {plan.mode !== "port" && <p className={styles.optionHint}>For the sounds that become another type</p>}
              {formatHint && <p className={styles.optionHint}>{formatHint}</p>}
            </div>
          </>}
        </div>
      )}
    </section>
  );
}
