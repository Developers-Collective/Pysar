import { useEffect, useLayoutEffect, useRef } from "react";
import type { SoundStateName } from "../../shared/archives";
import { STATE_LABELS, type KindValue, type SuggestContext, type Suggestion, type Suggestions, type Token } from "../sounds/soundSearch";
import { chipLabel, isNamed, KEY_LABELS, KEY_TITLES, KIND_CODES, KIND_LABELS, keyDetail, NOUNS } from "./archiveSearchModel";
import { KeyIcon } from "./SearchChips";
import styles from "./ArchiveSearch.module.css";

/** The suggestion popover below the search field (ArchiveSearch.tsx) */
export function SearchSuggestions({ listId, suggestions, word, context, highlighted, active, onActive, onPick }: {
  listId: string; suggestions: Suggestions; word: Token; context: SuggestContext; highlighted: number; active: number;
  onActive(index: number): void; onPick(item: Suggestion): void;
}) {
  // Keep the popover inside the window and the highlighted row scrolled into view
  const popover = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = popover.current;
    if (!element) return;
    element.style.removeProperty("--popover-left");
    const over = element.getBoundingClientRect().right - (document.documentElement.clientWidth - 8);
    if (over > 0) element.style.setProperty("--popover-left", `${-1 - over}px`);
  });
  useEffect(() => {
    if (highlighted >= 0) document.getElementById(`${listId}-${highlighted}`)?.scrollIntoView({ block: "nearest" });
  }, [highlighted, listId]);

  // data-no-drag: presses over the title bar don't start a window drag
  return <div ref={popover} className={styles.popover} data-no-drag="" onMouseDown={event => event.preventDefault()}>
    <div className={styles.popoverTitle}>{suggestions.key ? KEY_TITLES[suggestions.key] : "Filters"}</div>
    <div id={listId} className={styles.options} role="listbox" aria-label={suggestions.key ? KEY_TITLES[suggestions.key] : "Filters"}>
      {suggestions.items.map((item, index) => <SuggestionRow key={index} id={`${listId}-${index}`} item={item} word={word} context={context}
        active={index === highlighted} onHover={() => { if (item.type !== "note" && index !== active) onActive(index); }} onPick={() => onPick(item)} />)}
    </div>
    <div className={styles.popoverHint} aria-hidden="true">
      <span><kbd>↑</kbd><kbd>↓</kbd> choose</span>
      <span><kbd>{suggestions.key ? "Enter" : "Tab"}</kbd> {suggestions.key ? "add filter" : "pick"}</span>
      <span><kbd>Esc</kbd> close</span>
    </div>
  </div>;
}

/** A suggestion row: a filter key with its detail, a value with its sound count, or a note */
function SuggestionRow({ id, item, word, context, active, onHover, onPick }: {
  id: string; item: Suggestion; word: Token; context: SuggestContext; active: boolean; onHover(): void; onPick(): void;
}) {
  if (item.type === "note") {
    const text = item.note === "loading" ? "Loading…"
      : item.note === "id" ? `Enter an ID or range, e.g. 100–200 (0–${Math.max(0, context.sounds - 1).toLocaleString("en-US")}).`
        : isNamed(word.key) ? `No matching ${NOUNS[word.key][1]} with sounds. Try another name.` : "No filters available.";
    return <div id={id} className={styles.note} role="option" aria-disabled="true" aria-selected={false}>{text}</div>;
  }
  if (item.type === "key") {
    return <div id={id} className={styles.option} role="option" aria-selected={active} data-active={active || undefined}
      onMouseMove={onHover} onClick={onPick}>
      <span className={styles.optionIcon}><KeyIcon chipKey={item.key} /></span>
      <span className={styles.optionKey}>{item.key}:</span>
      <span className={styles.optionLabel}>{KEY_LABELS[item.key]}</span>
      <span className={styles.optionDetail}>{keyDetail(item.key, context)}</span>
    </div>;
  }
  const { chip } = item;
  const counting = chip.key === "is" && context.states !== undefined && !context.states.complete;
  return <div id={id} className={styles.option} role="option" aria-selected={active} data-active={active || undefined}
    data-kind={chip.key === "type" ? KIND_CODES[chip.value as KindValue] : undefined} onMouseMove={onHover} onClick={onPick}>
    <span className={styles.optionIcon}><KeyIcon chipKey={chip.key} value={chip.value} /></span>
    <span className={styles.optionKey}>{chip.key}:</span>
    <span className={styles.optionValue}>{chip.key === "is" ? STATE_LABELS[chip.value as SoundStateName]
      : chip.key === "type" ? KIND_LABELS[chip.value as KindValue] : chipLabel(chip)}</span>
    {item.count !== undefined && <span className={styles.optionCount} data-counting={counting || undefined}
      title={counting ? "Pysar is still finding out about the archive's other sounds" : undefined}>
      {item.count.toLocaleString("en-US")}{counting ? "+" : ""}</span>}
  </div>;
}
