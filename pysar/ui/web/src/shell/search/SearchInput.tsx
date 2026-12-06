import type { ReactElement } from "react";
import { isMac } from "../../core/common";
import { SEARCH_PLACEHOLDER } from "../../ui/shellWords";
import styles from "./ArchiveSearch.module.css";
import { onBlur, onChange, onFocus, onKeyDown, onSelect } from "./searchInputEvents";
import type { ArchiveSearchState } from "./useArchiveSearch";

interface SearchInputProps {
  search: ArchiveSearchState;
  disabled: boolean;
  listId: string;
}

/** Show the combobox with its keys for filter suggestions and command mode. */
export function SearchInput({ search, disabled, listId }: SearchInputProps): ReactElement {
  const { input, draft, commanding, chips, shown, commandsShown, commandHighlighted, highlighted } = search;
  const expanded = shown || commandsShown;
  const shortcuts = isMac() ? "Meta+F Meta+K" : "Control+F Control+K";

  let activeRow = -1;
  if (commandsShown) {
    activeRow = commandHighlighted;
  } else if (shown) {
    activeRow = highlighted;
  }

  const activeDescendant = activeRow >= 0 ? `${listId}-${activeRow}` : undefined;

  return (
    <input
      ref={input}
      className={styles.input}
      type="search"
      role="combobox"
      disabled={disabled && !commanding}
      aria-label={commanding ? "Find a command" : "Search archive"}
      aria-keyshortcuts={shortcuts}
      aria-autocomplete="list"
      aria-expanded={expanded}
      aria-controls={expanded ? listId : undefined}
      aria-activedescendant={activeDescendant}
      placeholder={chips.length ? "" : SEARCH_PLACEHOLDER}
      autoComplete="off"
      autoCapitalize="none"
      spellCheck={false}
      value={draft}
      onFocus={event => onFocus(search, event)}
      onBlur={event => onBlur(search, event)}
      onChange={event => onChange(search, event)}
      onSelect={event => onSelect(search, event)}
      onKeyDown={event => onKeyDown(search, event)}
    />
  );
}
