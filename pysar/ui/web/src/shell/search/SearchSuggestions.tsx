import type { ReactElement } from "react";
import type { SuggestContext, Suggestion, Suggestions } from "../../core/search/searchSuggestions";
import type { Token } from "../../core/search/soundSearch";
import { count } from "../../core/wording/words";
import { STILL_COUNTING } from "../../ui/shellWords";
import styles from "./ArchiveSearch.module.css";
import { ChipIcon, KeyIcon } from "./SearchChips";
import { KEY_LABELS, KEY_TITLES, keyDetail, kindCode, noteText, valueLabel } from "./searchWords";
import { useSearchPopover } from "./useSearchField";

interface SearchSuggestionsProps {
  listId: string;
  suggestions: Suggestions;
  word: Token;
  context: SuggestContext;
  highlighted: number;
  active: number;
  onActive(index: number): void;
  onPick(item: Suggestion): void;
}

/** Show filter suggestions in a popover below the search field. */
export function SearchSuggestions({
  listId,
  suggestions,
  word,
  context,
  highlighted,
  active,
  onActive,
  onPick,
}: SearchSuggestionsProps): ReactElement {
  const popover = useSearchPopover(listId, highlighted);
  const title = suggestions.key ? KEY_TITLES[suggestions.key] : "Filters";

  const highlightRow = (item: Suggestion, index: number): void => {
    if (item.type !== "note" && index !== active) {
      onActive(index);
    }
  };

  // data-no-drag keeps presses over the title bar from starting a window
  // drag. Preventing mousedown keeps focus in the field during a click.
  return (
    <div ref={popover} className={styles.popover} data-no-drag="" onMouseDown={event => event.preventDefault()}>
      <div className={styles.popoverTitle}>{title}</div>
      <div id={listId} className={styles.options} role="listbox" aria-label={title}>
        {suggestions.items.map((item, index) => (
          <SuggestionRow
            key={index}
            id={`${listId}-${index}`}
            item={item}
            word={word}
            context={context}
            active={index === highlighted}
            onHover={() => highlightRow(item, index)}
            onPick={() => onPick(item)}
          />
        ))}
      </div>
    </div>
  );
}

interface SuggestionRowProps {
  id: string;
  item: Suggestion;
  word: Token;
  context: SuggestContext;
  active: boolean;
  onHover(): void;
  onPick(): void;
}

/** Show a filter key with details or a value with its sound count or a note. */
function SuggestionRow({ id, item, word, context, active, onHover, onPick }: SuggestionRowProps): ReactElement {
  if (item.type === "note") {
    const text = noteText(item.note, word.key, context.sounds);
    return (
      <div id={id} className={styles.note} role="option" aria-disabled="true" aria-selected={false}>
        {text}
      </div>
    );
  }

  if (item.type === "key") {
    return (
      <div
        id={id}
        className={styles.option}
        role="option"
        aria-selected={active}
        data-active={active || undefined}
        onMouseMove={onHover}
        onClick={onPick}
      >
        <span className={styles.optionIcon}>
          <KeyIcon chipKey={item.key} />
        </span>
        <span className={styles.optionKey}>{item.key}:</span>
        <span className={styles.optionLabel}>{KEY_LABELS[item.key]}</span>
        <span className={styles.optionDetail}>{keyDetail(item.key, context)}</span>
      </div>
    );
  }

  const { chip } = item;
  const label = valueLabel(chip);
  const counting = chip.key === "is" && context.states !== undefined && !context.states.complete;

  return (
    <div
      id={id}
      className={styles.option}
      role="option"
      aria-selected={active}
      data-active={active || undefined}
      data-kind={kindCode(chip)}
      onMouseMove={onHover}
      onClick={onPick}
    >
      <span className={styles.optionIcon}>
        <ChipIcon chip={chip} />
      </span>
      <span className={styles.optionKey}>{chip.key}:</span>
      <span className={styles.optionValue}>{label}</span>
      {item.count !== undefined && (
        <span
          className={styles.optionCount}
          data-counting={counting || undefined}
          title={counting ? STILL_COUNTING : undefined}
        >
          {count(item.count)}
          {counting ? "+" : ""}
        </span>
      )}
    </div>
  );
}
