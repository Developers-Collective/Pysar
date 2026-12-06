import type { MouseEvent, ReactElement, SyntheticEvent } from "react";
import { TabSearchIcon } from "../../ui/icons";
import { listTabsTitle } from "../../ui/shellWords";
import titleBar from "../TitleBar.module.css";
import styles from "./TabSearch.module.css";
import { TabSearchList } from "./TabSearchList";
import { type TabSearchProps, useTabSearch } from "./useTabSearch";

/**
 * Show the List all tabs button and its searchable panel. Pass all archive
 * tabs as tabs and one representative per group as strip.
 */
export function TabSearch(props: TabSearchProps): ReactElement {
  const { tabs, strip, activeId } = props;
  const state = useTabSearch(props);
  const { button, layer, open, query, changeQuery, highlight, listId, shown, close, show, onKeyDown } = state;

  const highlighted = shown[highlight];
  const activeDescendant = highlighted ? `${listId}-${highlighted.id}` : undefined;

  const toggle = (): void => {
    if (open) {
      close();
    } else {
      show();
    }
  };

  // Escape fires cancel. close() keeps the state in step and returns focus to
  // the button.
  const onCancel = (event: SyntheticEvent<HTMLDialogElement>): void => {
    event.preventDefault();
    close();
  };

  // A click on the dialog itself lands on the backdrop around the panel.
  const onBackdropClick = (event: MouseEvent<HTMLDialogElement>): void => {
    if (event.target === event.currentTarget) {
      close();
    }
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className={titleBar.menuButton}
        aria-label="List all tabs"
        aria-haspopup="dialog"
        aria-expanded={open !== null}
        title={listTabsTitle(strip.length)}
        onClick={toggle}
      >
        <TabSearchIcon width="20" height="20" />
      </button>
      {open && (
        <dialog
          ref={layer}
          className={styles.layer}
          aria-label="All tabs"
          onCancel={onCancel}
          onClick={onBackdropClick}
        >
          <div className={styles.panel} style={{ top: open.top, right: open.right }}>
            <input
              className={styles.search}
              type="search"
              autoFocus
              value={query}
              placeholder="Find a tab"
              spellCheck={false}
              role="combobox"
              aria-label="Find a tab"
              aria-expanded="true"
              aria-controls={listId}
              aria-activedescendant={activeDescendant}
              onChange={event => changeQuery(event.target.value)}
              onKeyDown={onKeyDown}
            />
            <TabSearchList tabs={tabs} activeId={activeId} state={state} />
          </div>
        </dialog>
      )}
    </>
  );
}
