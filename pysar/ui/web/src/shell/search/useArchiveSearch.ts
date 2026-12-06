import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { SoundFilters } from "../../../shared/archives";
import { type SuggestContext, type Suggestion, type Suggestions, suggest } from "../../core/search/searchSuggestions";
import {
  ALL_KINDS,
  chipsOf,
  parseQuery,
  type Search,
  type SearchChip,
  type Token,
} from "../../core/search/soundSearch";
import { known, namesOf } from "./archiveSearchHost";
import { choosableRows, suggestedIndex, suggestionContext, typedAt } from "./archiveSearchModel";
import { createSearchActions } from "./searchActions";
import type { ArchiveSearchProps } from "./searchTypes";
import { type CommandSearch, useSearchCommands } from "./useSearchCommands";
import { useSearchField, useSearchReturn } from "./useSearchField";

/** The editable search field and its filter or command suggestions. */
export interface ArchiveSearchState extends CommandSearch {
  input: RefObject<HTMLInputElement | null>;
  field: RefObject<HTMLDivElement | null>;
  chipButtons: RefObject<(HTMLButtonElement | null)[]>;
  chips: SearchChip[];

  /** Text in the field, including unfinished filters not yet in the query. */
  draft: string;
  setDraft(text: string): void;

  /** The caret's offset in the draft. Null while the field is unfocused. */
  caret: number | null;
  setCaret(caret: number | null): void;
  setOpen(open: boolean): void;

  /** The suggestion row moved to with the arrow keys or the pointer, or -1. */
  active: number;
  setActive(index: number): void;

  /** The chip being edited as text, until something else is typed. */
  editing: RefObject<SearchChip | null>;
  returnTo: RefObject<HTMLElement | null>;
  leave(): void;

  /** Fade the field's edges where chips or text overflow it. */
  markCut(): void;
  context: SuggestContext;

  /** The token at the caret. Null while unfocused or in command mode. */
  word: Token | null;
  suggestions: Suggestions | null;
  items: Suggestion[];

  /** Whether the suggestion popover is open. */
  shown: boolean;

  /** Indexes of the suggestion rows that can be picked. */
  choosable: number[];

  /** The suggestion row to highlight, or -1. */
  highlighted: number;

  /**
   * Publish text as the search and turn complete filters into chips. Pass
   * null for at when editing ends to convert the caret's filter too.
   */
  update(text: string, at: number | null, extra?: SearchChip[], base?: Search): void;
  pick(item: Suggestion | undefined): void;
  edit(chip: SearchChip): void;
  remove(chip: SearchChip): void;
  clear(): void;
  moveActive(step: number): void;
}

/** Keep unfinished filter text local while publishing complete searches. */
export function useArchiveSearch({
  query,
  types = ALL_KINDS,
  onSearchChange,
  archive = null,
  disabled = false,
}: ArchiveSearchProps): ArchiveSearchState {
  const input = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLDivElement>(null);
  const chipButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const search: Search = { query, types };
  const chips = chipsOf(search);

  const [draft, setDraft] = useState(() => parseQuery(query).text);
  const [caret, setCaret] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const editing = useRef<SearchChip | null>(null);
  const emitted = useRef({ query, archive: archive?.id });

  // Selection to apply after the next render.
  const selection = useRef<[number, number] | null>(null);

  // A tab switch or Show in List can replace the query from outside the field.
  // Queries emitted by this field keep the text as typed.
  useLayoutEffect(() => {
    if (emitted.current.query === query && emitted.current.archive === archive?.id) {
      return;
    }

    emitted.current = { query, archive: archive?.id };
    setDraft(parseQuery(query).text);
    setActive(-1);
  }, [query, archive?.id]);

  const archiveId = archive?.id;
  const revision = archive?.editRevision ?? 0;
  const focused = caret !== null;

  const { returnTo, leave } = useSearchReturn(input);
  const commands = useSearchCommands({ draft, query, disabled, focused, input, setDraft, leave });
  const markCut = useSearchField({ input, field, selection, focused, chipCount: chips.length, returnTo });
  const filters = useSearchFilters(archiveId, revision, focused);
  const { commanding } = commands;

  const context = suggestionContext(search, archive?.summary, archive?.states?.(), filters);
  const word = caret === null || commanding ? null : typedAt(draft, caret);
  const suggestions = word && archive ? suggest(word, context) : null;
  const items = suggestions?.items ?? [];
  const shown = open && focused && items.length > 0;
  const choosable = choosableRows(items);
  const highlighted = suggestedIndex(suggestions, active, editing.current);

  const actions = createSearchActions({
    filters,
    search,
    selection,
    setDraft,
    setCaret,
    emitted,
    archive,
    query,
    types,
    onSearchChange,
    word,
    editing,
    draft,
    caret,
    setActive,
    setOpen,
    input,
    choosable,
    highlighted,
  });

  return {
    input,
    field,
    chipButtons,
    chips,
    draft,
    setDraft,
    caret,
    setCaret,
    setOpen,
    active,
    setActive,
    editing,
    returnTo,
    leave,
    markCut,
    context,
    word,
    suggestions,
    items,
    shown,
    choosable,
    highlighted,
    ...actions,
    ...commands,
  };
}

/** Fetch filter names on focus and refresh them after an archive edit. */
function useSearchFilters(archiveId: string | undefined, revision: number, focused: boolean): SoundFilters | undefined {
  const [filters, setFilters] = useState<SoundFilters>();

  useEffect(() => {
    const kept = archiveId ? known.get(archiveId) : undefined;
    setFilters(kept?.revision === revision ? kept.filters : undefined);

    if (!archiveId || !focused || (kept?.filters && kept.revision === revision)) {
      return;
    }

    let live = true;
    const entry = namesOf(archiveId, revision);
    void entry.asked.then(() => {
      if (live) {
        setFilters(entry.filters);
      }
    });

    return () => {
      live = false;
    };
  }, [archiveId, revision, focused]);

  return filters;
}
