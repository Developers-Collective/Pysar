import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import type { BankWave, BankWaveChoice, BankWavePick } from "../../../shared/banks";
import { LoopIcon, SearchIcon, SmallCheckIcon, SmallChevronDownIcon } from "../../ui/icons";
import { ActionPopover } from "../../ui/menus/ActionPopover";
import { moveBetweenRows } from "../../ui/panel/PanelParts";
import { waveDetail, waveLabel } from "./bankRegionWords";
import { NEW_WAVE_TITLE, NO_WAVE_MATCHES } from "./banksWords";
import button from "./PopupButton.module.css";
import { usePopupButton } from "./usePopupButton";
import picker from "./WavePicker.module.css";
import {
  choiceKey,
  choiceName,
  filterWaveChoices,
  groupChoices,
  isCurrentWave,
  pickOf,
  waveDuration,
} from "./wavePickerModel";

const OPTION = "[role='option']";

/** The Wave picker's wave, the waves it offers and what a pick does. */
export interface WavePickerProps {
  /** The id of the row's label. The label names the button. */
  labelId: string;

  /** The bank's wave that the regions play, or undefined when they differ. */
  wave: number | undefined;

  /** All waves available to the bank, or null until the host lists them. */
  choices: BankWaveChoice[] | null;
  waves: ReadonlyMap<number, BankWave>;
  onPick(pick: BankWavePick): void;
}

/**
 * A pop-up button that shows the wave the picked regions play, with its
 * length and a loop mark. A click opens a popover with every wave that the
 * bank can play, and picking one assigns it to the regions.
 *
 * The button stays off while choices is null.
 */
export function WavePicker({ labelId, wave, choices, waves, onPick }: WavePickerProps) {
  const popup = usePopupButton();
  const valueId = useId();
  const played = wave === undefined ? undefined : waves.get(wave);
  const length = played ? waveDuration(played) : null;

  function choose(choice: BankWaveChoice): void {
    popup.close();
    if (!isCurrentWave(choice, wave)) {
      onPick(pickOf(choice));
    }
  }

  return (
    <>
      <button
        ref={popup.trigger}
        type="button"
        className={button.button}
        aria-labelledby={`${labelId} ${valueId}`}
        aria-haspopup="dialog"
        aria-expanded={popup.anchor !== null}
        title={waveDetail(played) || undefined}
        disabled={!choices}
        onClick={popup.open}
      >
        <span id={valueId} className={button.value}>
          {wave === undefined ? "Mixed" : waveLabel(played, wave)}
        </span>
        {(length || played?.loops) && (
          <span className={button.meta}>
            {length}
            {played?.loops && <LoopIcon />}
          </span>
        )}
        <SmallChevronDownIcon />
      </button>
      {popup.anchor && choices && (
        <ActionPopover anchor={popup.anchor} label="Waves" className={picker.popover} onClose={popup.close}>
          <WaveChoices choices={choices} wave={wave} onChoose={choose} />
        </ActionPopover>
      )}
    </>
  );
}

interface WaveChoicesProps {
  choices: BankWaveChoice[];
  wave: number | undefined;
  onChoose(choice: BankWaveChoice): void;
}

// The popover's filter over the waves grouped by wave archive. The filter
// takes the focus, and Enter picks the first wave that matches. The arrow
// keys move from the filter into the list and back.
function WaveChoices({ choices, wave, onChoose }: WaveChoicesProps) {
  const [query, setQuery] = useState("");
  const filter = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const shown = filterWaveChoices(choices, query);
  const first = shown[0];
  const tabStop = shown.find(choice => isCurrentWave(choice, wave)) ?? first;

  // Scroll the current wave into view once the popover opens.
  useEffect(() => {
    list.current?.querySelector(`${OPTION}[aria-selected="true"]`)?.scrollIntoView({ block: "nearest" });
  }, []);

  function onFilterKey(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === "Escape" && query) {
      // The first Escape clears the filter. The next one closes the popover.
      event.preventDefault();
      setQuery("");
    } else if (event.key === "Enter" && query && first) {
      event.preventDefault();
      onChoose(first);
    } else if (event.key === "ArrowDown") {
      moveBetweenRows(event, list.current, OPTION);
    }
  }

  function onListKey(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === "ArrowUp" && document.activeElement === list.current?.querySelector(OPTION)) {
      event.preventDefault();
      filter.current?.focus();
      return;
    }

    moveBetweenRows(event, list.current, OPTION);
  }

  // data-primary makes the popover focus the filter when it opens.
  return (
    <>
      <label className={picker.filter}>
        <SearchIcon />
        <input
          ref={filter}
          type="search"
          data-primary=""
          placeholder="Filter waves"
          aria-label="Filter waves"
          value={query}
          spellCheck={false}
          autoComplete="off"
          onChange={event => setQuery(event.target.value)}
          onKeyDown={onFilterKey}
        />
      </label>
      {shown.length ? (
        <div ref={list} className={picker.list} role="listbox" aria-label="Waves" onKeyDown={onListKey}>
          {groupChoices(shown).map(([name, group]) => (
            <div key={name} role="group" aria-label={name || "The bank's waves"}>
              {name && (
                <div className={picker.group} aria-hidden="true">
                  {name}
                </div>
              )}
              {group.map(choice => (
                <WaveOption
                  key={choiceKey(choice)}
                  choice={choice}
                  current={isCurrentWave(choice, wave)}
                  tabStop={choice === tabStop}
                  onChoose={onChoose}
                />
              ))}
            </div>
          ))}
        </div>
      ) : (
        <p className={picker.empty}>{NO_WAVE_MATCHES}</p>
      )}
    </>
  );
}

interface WaveOptionProps {
  choice: BankWaveChoice;

  /** Whether the picked regions play this wave. It shows a check mark. */
  current: boolean;

  /** Whether Tab reaches this option. One option of the list is the stop. */
  tabStop: boolean;
  onChoose(choice: BankWaveChoice): void;
}

// One line like a menu item: a check mark on the current wave, then the
// wave's name. Its length and a loop mark sit at the end, with "new" for a
// wave that the bank doesn't use yet. An unreadable wave says why in its
// tooltip.
function WaveOption({ choice, current, tabStop, onChoose }: WaveOptionProps) {
  const length = waveDuration(choice);

  return (
    <button
      type="button"
      role="option"
      className={picker.option}
      aria-selected={current}
      tabIndex={tabStop ? 0 : -1}
      title={choice.error ?? undefined}
      onClick={() => onChoose(choice)}
    >
      <span className={picker.check}>{current && <SmallCheckIcon />}</span>
      <span className={picker.name}>{choiceName(choice)}</span>
      <span className={picker.meta}>
        {length}
        {choice.loops && <LoopIcon role="img" aria-label="Loops" />}
        {choice.number === null && (
          <span className={picker.tag} title={NEW_WAVE_TITLE}>
            new
          </span>
        )}
      </span>
    </button>
  );
}
