// Apply field edits and suggestion choices to the current search snapshot.
// Unfinished filters stay in the field while complete terms reach the archive.

import type { RefObject } from "react";
import type { SoundFilters } from "../../../shared/archives";
import type { Suggestion } from "../../core/search/searchSuggestions";
import {
  CLEARED,
  type Search,
  type SearchChip,
  tokenAt,
  withChip,
  without,
  writeChip,
} from "../../core/search/soundSearch";
import { searchFromDraft } from "./archiveSearchModel";
import type { SearchArchive } from "./searchTypes";
import type { ArchiveSearchState } from "./useArchiveSearch";

type SearchActions = Pick<ArchiveSearchState, "update" | "pick" | "edit" | "remove" | "clear" | "moveActive">;

interface SearchActionContext
  extends Pick<
    ArchiveSearchState,
    | "setDraft"
    | "setCaret"
    | "word"
    | "editing"
    | "draft"
    | "caret"
    | "setActive"
    | "setOpen"
    | "input"
    | "choosable"
    | "highlighted"
  > {
  filters: SoundFilters | undefined;
  search: Search;
  selection: RefObject<[number, number] | null>;
  emitted: RefObject<{ query: string; archive: string | undefined }>;
  archive: SearchArchive | null;
  query: string;
  types: number;
  onSearchChange(search: Search): void;
}

/** Bind field actions to the values shown by the current render. */
export function createSearchActions(session: SearchActionContext): SearchActions {
  return {
    update: (text, at, extra, base) => update(session, text, at, extra, base),
    pick: item => pick(session, item),
    edit: chip => edit(session, chip),
    remove: chip => remove(session, chip),
    clear: () => clear(session),
    moveActive: step => moveActive(session, step),
  };
}

/**
 * Publish the search and turn complete filters into chips. Pass null for at
 * when editing ends to convert the caret's filter too.
 */
function update(
  session: SearchActionContext,
  text: string,
  at: number | null,
  extra: SearchChip[] = [],
  base: Search = session.search,
): void {
  const { filters, selection, setDraft, setCaret, emitted, archive, query, types, onSearchChange } = session;

  const taken = searchFromDraft(text, at, filters, extra, base);
  const next = taken.search;
  if (taken.text !== text && taken.caret !== null) {
    selection.current = [taken.caret, taken.caret];
  }

  setDraft(taken.text);
  if (at !== null) {
    setCaret(taken.caret);
  }

  emitted.current = { query: next.query, archive: archive?.id };
  if (next.query !== query || next.types !== types) {
    onSearchChange(next);
  }
}

function pick(session: SearchActionContext, item: Suggestion | undefined): void {
  const { word, editing, draft, caret, selection, setActive, setOpen } = session;

  if (!item || item.type === "note" || !word) {
    return;
  }

  editing.current = null;
  const typed = tokenAt(draft, caret ?? draft.length);
  if (item.type === "key") {
    // Insert the key so its values get suggested next.
    const head = `${item.key}:`;
    const at = typed.start + head.length;
    selection.current = [at, at];
    setActive(-1);
    setOpen(true);
    update(session, draft.slice(0, typed.start) + head + draft.slice(typed.end), at);
    return;
  }

  const rest = without(draft, typed);
  selection.current = [rest.caret, rest.caret];
  setActive(-1);
  setOpen(false);
  update(session, rest.text, rest.caret, [item.chip]);
}

/** Turn a chip into editable text with its value selected and suggested. */
function edit(session: SearchActionContext, chip: SearchChip): void {
  const { draft, input, selection, editing, setOpen, setActive, search } = session;

  const written = writeChip(chip);
  const quoted = written[chip.key.length + 1] === '"';
  const head = chip.key.length + 1 + (quoted ? 1 : 0);
  const end = written.length - (written.endsWith('"') ? 1 : 0);
  const text = draft ? `${written} ${draft}` : written;

  // Focus first so the focus handlers run before the text changes.
  input.current?.focus();
  selection.current = [head, end];
  editing.current = chip;
  setOpen(true);
  setActive(-1);
  update(session, text, head, [], withChip(search, chip, false));
}

function remove(session: SearchActionContext, chip: SearchChip): void {
  const { search, emitted, archive, onSearchChange } = session;

  const next = withChip(search, chip, false);
  emitted.current = { query: next.query, archive: archive?.id };
  onSearchChange(next);
}

function clear(session: SearchActionContext): void {
  const { setDraft, setActive, emitted, archive, onSearchChange, input } = session;

  setDraft("");
  setActive(-1);
  emitted.current = { query: "", archive: archive?.id };
  onSearchChange(CLEARED);
  input.current?.focus();
}

function moveActive(session: SearchActionContext, step: number): void {
  const { choosable, highlighted, setActive } = session;

  if (!choosable.length) {
    return;
  }

  // With no row highlighted yet, stepping down starts at the first row and
  // stepping up at the last.
  const at = choosable.indexOf(highlighted);
  if (at < 0) {
    const edge = step > 0 ? 0 : choosable.length - 1;
    setActive(choosable[edge]!);
    return;
  }

  const next = (at + step + choosable.length) % choosable.length;
  setActive(choosable[next]!);
}
