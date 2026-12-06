import { type MouseEvent, type ReactElement, useId } from "react";
import { keysOf } from "../../core/commands/commandTable";
import { SearchIcon, SmallCloseIcon } from "../../ui/icons";
import styles from "./ArchiveSearch.module.css";
import { CommandList } from "./CommandList";
import { SearchChips } from "./SearchChips";
import { SearchInput } from "./SearchInput";
import { SearchSuggestions } from "./SearchSuggestions";
import type { ArchiveSearchProps } from "./searchTypes";
import { useArchiveSearch } from "./useArchiveSearch";

/** Search the active archive or run a command without replacing its query. */
export function ArchiveSearch(props: ArchiveSearchProps): ReactElement {
  const { disabled = false } = props;
  const listId = useId();
  const search = useArchiveSearch(props);
  const {
    input,
    field,
    chips,
    chipButtons,
    draft,
    commanding,
    edit,
    remove,
    markCut,
    clear,
    commandsShown,
    commandRows,
    commandHighlighted,
    setCommandActive,
    pickCommand,
    shown,
    suggestions,
    word,
    context,
    highlighted,
    active,
    setActive,
    pick,
  } = search;

  const chipsShown = !commanding && chips.length > 0;
  const empty = !draft && !chips.length;
  const showClear = !commanding && !empty;
  const showShortcut = !commanding && empty;
  const clearTitle = chips.length ? "Clear search and filters" : "Clear search";

  // A click on the field's free space or its icon focuses the input.
  const onClick = (event: MouseEvent<HTMLFormElement>): void => {
    if (event.target instanceof Element && event.target.closest("button, input, [role=listbox]")) {
      return;
    }

    input.current?.focus();
  };

  return (
    <form
      className={styles.search}
      role="search"
      aria-label="Archive search"
      data-disabled={disabled && !commanding}
      data-chips={chipsShown ? chips.length : undefined}
      onClick={onClick}
      onSubmit={event => event.preventDefault()}
    >
      <SearchIcon className={styles.icon} width="16" height="16" strokeWidth={1.5} />
      <div ref={field} className={styles.field} onScroll={markCut}>
        {chipsShown && (
          <SearchChips
            chips={chips}
            disabled={disabled}
            chipButtons={chipButtons}
            input={input}
            onEdit={edit}
            onRemove={remove}
          />
        )}
        <SearchInput search={search} disabled={disabled} listId={listId} />
      </div>
      {showClear && (
        <button className={styles.clear} type="button" aria-label="Clear search" title={clearTitle} onClick={clear}>
          <SmallCloseIcon width="12" height="12" />
        </button>
      )}
      {showShortcut && (
        <kbd className={styles.shortcut} aria-hidden="true">
          {keysOf("edit.find")}
        </kbd>
      )}
      {commandsShown && (
        <CommandList
          listId={listId}
          rows={commandRows}
          highlighted={commandHighlighted}
          onHighlight={setCommandActive}
          onPick={pickCommand}
        />
      )}
      {shown && suggestions && word && (
        <SearchSuggestions
          listId={listId}
          suggestions={suggestions}
          word={word}
          context={context}
          highlighted={highlighted}
          active={active}
          onActive={setActive}
          onPick={pick}
        />
      )}
    </form>
  );
}
