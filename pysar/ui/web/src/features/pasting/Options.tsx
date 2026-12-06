// The paste sheet's Options section. Whether the user left it open lives in
// localStorage. localStorage is per origin, so all windows share that choice.
import { type KeyboardEvent as ReactKeyboardEvent, useId, useState } from "react";
import type { PastePlan } from "../../../shared/pasting";
import { ChevronDownIcon, ChevronRightIcon } from "../../ui/icons";
import { ContextMenu, type ContextMenuItem } from "../../ui/menus/ContextMenu";
import type { Anchor } from "../../ui/menus/menuModel";
import styles from "../../ui/sheet/Sheet.module.css";
import paste from "./PasteSheet.module.css";
import { asksFidelity, asksSampleFormat, chosenGroups, type SheetChoices, sampleFormatHint } from "./pasteChoices";
import type { SheetAction } from "./pasteSheetModel";
import {
  AUTOMATIC_GROUPS,
  FIDELITIES,
  groupsLabel,
  NO_GROUPS,
  optionsSummary,
  platformDefault,
  sampleFormatTitle,
} from "./pasteWords";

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
    // Storage disabled or full. Options just opens closed next time.
  }
}

/**
 * The Groups menu, like a macOS pop-up button's. Automatic follows the
 * players chosen. The groups it picks show checked too. Picking a group
 * adds it to the checked groups or takes it out.
 */
function groupItems(
  plan: PastePlan,
  choices: SheetChoices,
  dispatch: (action: SheetAction) => void,
): ContextMenuItem[] {
  const following = choices.groups === null;
  const groups = chosenGroups(plan, choices);

  return [
    {
      title: AUTOMATIC_GROUPS,
      checked: following,
      run: () => dispatch({ type: "groups", groups: null }),
    },
    {
      title: NO_GROUPS,
      checked: !following && groups.length === 0,
      run: () => dispatch({ type: "groups", groups: [] }),
    },
    { separator: true },
    ...plan.groups.map(group => ({
      title: group.name,
      checked: groups.includes(group.index),
      run: () => dispatch({ type: "toggleGroup", group: group.index }),
    })),
  ];
}

/**
 * The Options disclosure: groups, fidelity for ported sequences, and sample
 * format. Remembers whether the user left it open.
 */
export function Options({
  plan,
  choices,
  opened = false,
  dispatch,
}: {
  plan: PastePlan;
  choices: SheetChoices;

  /** Force it open, as after Change options. */
  opened?: boolean;
  dispatch(action: SheetAction): void;
}) {
  const [open, setOpen] = useState(() => opened || storedOpen());
  const [groupsMenu, setGroupsMenu] = useState<Anchor | null>(null);
  const id = useId();
  const defaultFormat = plan.sampleFormats[0]?.value ?? "";
  const formatHint = sampleFormatHint(plan, choices);

  function toggle() {
    const next = !open;
    setOpen(next);
    storeOpen(next);
  }

  // Radio-group arrow keys for the segmented control.
  function onFidelityKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
      return;
    }

    event.preventDefault();
    const index = FIDELITIES.findIndex(each => each.value === choices.fidelity);
    const step = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
    const next = FIDELITIES[(index + step + FIDELITIES.length) % FIDELITIES.length];
    if (!next) {
      return;
    }

    dispatch({ type: "options", change: { fidelity: next.value } });
    event.currentTarget.querySelector<HTMLElement>(`[data-value="${next.value}"]`)?.focus();
  }

  return (
    <section className={paste.options} data-open={open}>
      <button type="button" className={paste.disclosure} aria-expanded={open} aria-controls={id} onClick={toggle}>
        <ChevronRightIcon />
        <span>Options</span>
        {!open && <span className={paste.summary}>{optionsSummary(plan, choices)}</span>}
      </button>
      {open && (
        <div id={id} className={paste.optionsBody}>
          {plan.groups.length > 0 && (
            <>
              <span className={paste.fieldLabel} id={`${id}-groups`}>
                Groups
              </span>
              <div>
                <button
                  type="button"
                  className={`${styles.select} ${paste.popup}`}
                  aria-labelledby={`${id}-groups ${id}-groups-value`}
                  aria-haspopup="menu"
                  aria-expanded={groupsMenu !== null}
                  onClick={event => {
                    const box = event.currentTarget.getBoundingClientRect();
                    setGroupsMenu({ x: box.left, y: box.bottom + 4, above: box.top - 4 });
                  }}
                >
                  <span id={`${id}-groups-value`}>{groupsLabel(plan, choices)}</span>
                  <ChevronDownIcon aria-hidden="true" />
                </button>
                {groupsMenu && (
                  <ContextMenu
                    x={groupsMenu.x}
                    y={groupsMenu.y}
                    above={groupsMenu.above}
                    label="Groups"
                    items={groupItems(plan, choices, dispatch)}
                    onClose={() => setGroupsMenu(null)}
                  />
                )}
              </div>
            </>
          )}

          {asksFidelity(plan, choices) && (
            <>
              <span className={paste.fieldLabel} id={`${id}-fidelity`}>
                Fidelity
              </span>
              <div>
                <div
                  className={styles.segmented}
                  role="radiogroup"
                  aria-labelledby={`${id}-fidelity`}
                  data-value={choices.fidelity}
                  onKeyDown={onFidelityKey}
                >
                  <span className={styles.thumb} aria-hidden="true" />
                  {FIDELITIES.map(each => (
                    <button
                      key={each.value}
                      type="button"
                      role="radio"
                      data-value={each.value}
                      aria-checked={choices.fidelity === each.value}
                      tabIndex={choices.fidelity === each.value ? 0 : -1}
                      title={each.hint(plan.target.platform)}
                      onClick={() =>
                        dispatch({
                          type: "options",
                          change: { fidelity: each.value },
                        })
                      }
                    >
                      {each.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {asksSampleFormat(plan, choices) && (
            <>
              <label className={paste.fieldLabel} htmlFor={`${id}-format`}>
                Sample format
              </label>
              <div>
                <select
                  id={`${id}-format`}
                  className={styles.select}
                  value={choices.sampleFormat ?? defaultFormat}
                  title={sampleFormatTitle(plan.mode !== "port", formatHint)}
                  onChange={event =>
                    dispatch({
                      type: "options",
                      change: { sampleFormat: event.target.value === defaultFormat ? null : event.target.value },
                    })
                  }
                >
                  {plan.sampleFormats.map((format, index) => (
                    <option key={format.value} value={format.value}>
                      {index === 0 ? platformDefault(format.label, plan.target.platform) : format.label}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
