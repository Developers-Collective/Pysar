// Input events preserve unfinished filters while focus and command mode change.
// Keyboard handling runs before the surrounding window's shortcuts.

import type { ChangeEvent, FocusEvent, KeyboardEvent, SyntheticEvent } from "react";
import { refreshCommandContext } from "../../features/soundActions/commandContext";
import type { ArchiveSearchState } from "./useArchiveSearch";

export function onFocus(search: ArchiveSearchState, event: FocusEvent<HTMLInputElement>): void {
  const { returnTo, setOpen, setCaret, draft } = search;

  // Enter and Escape return focus to the control that opened the search.
  if (event.relatedTarget instanceof HTMLElement && !event.currentTarget.form?.contains(event.relatedTarget)) {
    returnTo.current = event.relatedTarget;
  }

  setOpen(true);
  setCaret(event.currentTarget.selectionStart ?? draft.length);
}

export function onBlur(search: ArchiveSearchState, event: FocusEvent<HTMLInputElement>): void {
  const { editing, setOpen, setActive, setCaret, commanding, stopCommands, update } = search;

  editing.current = null;
  setOpen(false);
  setActive(-1);
  setCaret(null);

  if (commanding) {
    stopCommands();
  } else {
    update(event.currentTarget.value, null);
  }
}

export function onChange(search: ArchiveSearchState, event: ChangeEvent<HTMLInputElement>): void {
  const { commanding, setDraft, setCommandActive, setCaret, stopCommands } = search;
  const { editing, setOpen, setActive, update } = search;

  const value = event.target.value;
  if (value.startsWith(">")) {
    if (!commanding) {
      refreshCommandContext();
    }

    setDraft(value);
    setCommandActive(-1);
    setCaret(event.target.selectionStart ?? value.length);
    return;
  }

  // Clearing command text restores the tab's saved search.
  if (commanding && !value) {
    stopCommands();
    return;
  }

  editing.current = null;
  setOpen(true);
  setActive(-1);
  update(value, event.target.selectionStart ?? value.length);
}

export function onSelect(search: ArchiveSearchState, event: SyntheticEvent<HTMLInputElement>): void {
  const { commanding, caret, update } = search;

  const element = event.currentTarget;
  if (commanding || document.activeElement !== element || element.selectionStart === null) {
    return;
  }

  if (element.selectionStart !== caret) {
    update(element.value, element.selectionStart);
  }
}

export function onKeyDown(search: ArchiveSearchState, event: KeyboardEvent<HTMLInputElement>): void {
  // An IME owns the keys while it composes text. WebKit sends the Enter that
  // ends a composition with keyCode 229 and isComposing already false.
  if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
    if (event.key === "Enter") {
      event.preventDefault();
    }

    return;
  }

  if (search.commanding) {
    onCommandKey(search, event);
  } else {
    onFilterKey(search, event);
  }
}

function onCommandKey(search: ArchiveSearchState, event: KeyboardEvent<HTMLInputElement>): void {
  const { moveCommand, commandRows, commandHighlighted, pickCommand, stopCommands, leave } = search;

  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    moveCommand(event.key === "ArrowDown" ? 1 : -1);
  } else if (event.key === "Enter") {
    event.preventDefault();
    const row = commandRows[commandHighlighted];
    if (row) {
      pickCommand(row);
    }
  } else if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    stopCommands();
    leave();
  }
}

function onFilterKey(search: ArchiveSearchState, event: KeyboardEvent<HTMLInputElement>): void {
  const {
    word,
    shown,
    setOpen,
    setActive,
    moveActive,
    highlighted,
    choosable,
    pick,
    items,
    update,
    leave,
    chips,
    remove,
    chipButtons,
  } = search;

  const element = event.currentTarget;
  const atStart = element.selectionStart === 0 && element.selectionEnd === 0;

  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    if (shown) {
      moveActive(event.key === "ArrowDown" ? 1 : -1);
    } else {
      setOpen(true);
      setActive(-1);
    }
  } else if (shown && !event.shiftKey && picksSuggestion(search, event.key)) {
    event.preventDefault();
    const index = highlighted >= 0 ? highlighted : choosable[0]!;
    pick(items[index]);
  } else if (event.key === "Enter" && word?.key) {
    // Convert a complete filter into a chip.
    event.preventDefault();
    setOpen(false);
    update(element.value, null);
  } else if (event.key === "Enter") {
    // Apply the query before returning focus to the previous control.
    event.preventDefault();
    setOpen(false);
    update(element.value, null);
    leave();
  } else if (event.key === "Escape") {
    // Escape closes suggestions first and leaves the field on the next press.
    // The query stays applied until the clear button is used.
    event.preventDefault();
    event.stopPropagation();
    if (shown) {
      setOpen(false);
      update(element.value, null);
    } else {
      leave();
    }
  } else if (event.key === "Backspace" && atStart && chips.length) {
    event.preventDefault();
    remove(chips[chips.length - 1]!);
  } else if (event.key === "ArrowLeft" && atStart && chips.length) {
    event.preventDefault();
    chipButtons.current[chips.length - 1]?.focus();
  }
}

/**
 * Return whether a key picks a suggestion. Enter picks the highlighted row.
 * Tab picks one after typing or highlighting a row, and otherwise moves focus
 * out of the field.
 */
function picksSuggestion(search: ArchiveSearchState, key: string): boolean {
  const { word, highlighted, choosable } = search;

  if (key === "Enter") {
    return highlighted >= 0;
  }

  const typing = Boolean(word && (word.key || word.raw));
  return key === "Tab" && (highlighted >= 0 || typing) && choosable.length > 0;
}
