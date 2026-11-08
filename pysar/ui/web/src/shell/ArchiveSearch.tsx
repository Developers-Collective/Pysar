import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ArchiveSummary, SoundFilters, SoundStateSummary } from "../../shared/archives";
import { SearchIcon, SmallCloseIcon } from "../icons";
import {
  chipsOf, CLEARED, knownValue, parseQuery, searchedText, suggest, takeChips, tokenAt, withChip, without, withWords, writeChip,
  type Search, type SearchChip, type SuggestContext, type Suggestion,
} from "../sounds/soundSearch";
import { isMac } from "../common";
import { known, namesOf, typedAt } from "./archiveSearchModel";
import { SearchChips } from "./SearchChips";
import { SearchSuggestions } from "./SearchSuggestions";
import styles from "./ArchiveSearch.module.css";

// The title bar's archive search (⌘F, ⌘K). Words match sound names and numbers, and filters
// become chips inside the field, Discord-style (soundSearch.ts).
//
// Typing a key and colon (is: type: player: bank: group: id:) suggests values. Picking one
// or typing it in full makes a chip. Backspace at the start removes the last chip. Clicking a
// chip turns it back into editable text. Type and state chips mirror the filter bar
// (SoundTypeFilters). An empty focused field suggests the available filters.

/** The active archive, for suggestions */
export interface SearchArchive {
  id: string;
  summary: ArchiveSummary;
  /** Chip names are refetched when it changes */
  editRevision: number;
  /** State counts known so far */
  states?(): SoundStateSummary | undefined;
}

interface ArchiveSearchProps {
  /** The tab's query: chips of names and ids, then words */
  query: string;
  types?: number;
  onSearchChange(search: Search): void;
  archive?: SearchArchive | null;
  disabled?: boolean;
}

export function ArchiveSearch({ query, types = 7, onSearchChange, archive = null, disabled = false }: ArchiveSearchProps) {
  const input = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLDivElement>(null);
  const chipButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const mac = isMac();
  const listId = useId();
  const search: Search = { query, types };
  const chips = chipsOf(search);
  // The field's text. It can include a half-typed filter the tab doesn't search for yet (searchedText()).
  const [draft, setDraft] = useState(() => parseQuery(query).text);
  // null while unfocused
  const [caret, setCaret] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  // The chip being edited as text, until something else is typed
  const editing = useRef<SearchChip | null>(null);
  const [filters, setFilters] = useState<SoundFilters | undefined>(undefined);
  const emitted = useRef({ query, archive: archive?.id });
  // Selection to apply after the next render
  const selection = useRef<[number, number] | null>(null);

  // Sync the text when the query changes from outside, like a tab switch or Show in List.
  // Queries this field sent keep the text as typed.
  useLayoutEffect(() => {
    if (emitted.current.query === query && emitted.current.archive === archive?.id) return;
    emitted.current = { query, archive: archive?.id };
    setDraft(parseQuery(query).text);
    setActive(-1);
  }, [query, archive?.id]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (disabled || event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey) return;
      const modifier = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (modifier && ["f", "k"].includes(event.key.toLowerCase())) {
        event.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mac, disabled]);

  // Fetch chip names on focus, and again after an edit
  const archiveId = archive?.id;
  const revision = archive?.editRevision ?? 0;
  const focused = caret !== null;
  useEffect(() => {
    const kept = archiveId ? known.get(archiveId) : undefined;
    setFilters(kept?.revision === revision ? kept.filters : undefined);
    if (!archiveId || !focused || kept?.filters && kept.revision === revision) return;
    let live = true;
    const entry = namesOf(archiveId, revision);
    void entry.asked.then(() => { if (live) setFilters(entry.filters); });
    return () => { live = false; };
  }, [archiveId, revision, focused]);

  useLayoutEffect(() => {
    const at = selection.current;
    if (!at || !input.current) return;
    selection.current = null;
    input.current.setSelectionRange(at[0], at[1]);
  });

  // Scroll to the end while focused and to the start otherwise
  useLayoutEffect(() => {
    const element = field.current;
    if (element) element.scrollLeft = focused ? element.scrollWidth : 0;
    markCut();
  }, [chips.length, focused]);
  // data-cut fades the overflowing edges
  function markCut() {
    const element = field.current;
    if (!element) return;
    const start = element.scrollLeft > 1;
    const end = element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
    const cut = start && end ? "both" : start ? "start" : end ? "end" : "";
    if ((element.dataset.cut ?? "") !== cut) {
      if (cut) element.dataset.cut = cut;
      else delete element.dataset.cut;
    }
  }
  useLayoutEffect(markCut);

  const context: SuggestContext = {
    search, sounds: archive?.summary.sound_count ?? 0,
    kinds: { seq: archive?.summary.seq_count ?? 0, wave: archive?.summary.wave_count ?? 0, stream: archive?.summary.stream_count ?? 0 },
    states: archive?.states?.(), filters,
    counts: { player: archive?.summary.player_count ?? 0, bank: archive?.summary.bank_count ?? 0, group: archive?.summary.group_count ?? 0 },
  };
  const word = caret === null ? null : typedAt(draft, caret);
  const suggestions = word && archive ? suggest(word, context) : null;
  const items = suggestions?.items ?? [];
  const shown = open && focused && items.length > 0;
  const choosable = items.flatMap((item, index) => item.type === "note" ? [] : [index]);
  // Highlight priority: arrow or pointer choice > edited chip's value > the filter's first value
  const before = editing.current;
  const previous = before ? items.findIndex(item => item.type === "value" && item.chip.key === before.key && item.chip.value === before.value) : -1;
  const highlighted = choosable.includes(active) ? active : previous >= 0 ? previous : suggestions?.pick ? choosable[0] ?? -1 : -1;

  /** Emits the search for text. Complete filters become chips, except the one at the caret (at null converts all). */
  function update(text: string, at: number | null, extra: SearchChip[] = [], base: Search = search) {
    const taken = takeChips(text, at, (key, value) => knownValue(key, value, { filters }));
    let next = withWords(base, searchedText(taken.text, taken.caret));
    for (const chip of [...taken.chips, ...extra]) next = withChip(next, chip, true);
    if (taken.text !== text && taken.caret !== null) selection.current = [taken.caret, taken.caret];
    setDraft(taken.text);
    if (at !== null) setCaret(taken.caret);
    emitted.current = { query: next.query, archive: archive?.id };
    if (next.query !== query || next.types !== types) onSearchChange(next);
  }

  function pick(item: Suggestion | undefined) {
    if (!item || item.type === "note" || !word) return;
    editing.current = null;
    const typed = tokenAt(draft, caret ?? draft.length);
    if (item.type === "key") {
      // Insert the key so its values get suggested next
      const head = `${item.key}:`;
      const at = typed.start + head.length;
      selection.current = [at, at];
      setActive(-1);
      setOpen(true);
      update(draft.slice(0, typed.start) + head + draft.slice(typed.end), at);
      return;
    }
    const rest = without(draft, typed);
    selection.current = [rest.caret, rest.caret];
    setActive(-1);
    setOpen(false);
    update(rest.text, rest.caret, [item.chip]);
  }

  /** Turns a chip back into text with its value selected and its values suggested */
  function edit(chip: SearchChip) {
    const written = writeChip(chip);
    const head = chip.key.length + 1 + (written[chip.key.length + 1] === '"' ? 1 : 0);
    const text = draft ? `${written} ${draft}` : written;
    // Focus first so the focus handlers run before the text changes
    input.current?.focus();
    selection.current = [head, written.length - (written.endsWith('"') ? 1 : 0)];
    editing.current = chip;
    setOpen(true);
    setActive(-1);
    update(text, head, [], withChip(search, chip, false));
  }

  function remove(chip: SearchChip) {
    const next = withChip(search, chip, false);
    emitted.current = { query: next.query, archive: archive?.id };
    onSearchChange(next);
  }

  function clear() {
    setDraft("");
    setActive(-1);
    emitted.current = { query: "", archive: archive?.id };
    onSearchChange(CLEARED);
    input.current?.focus();
  }

  function moveActive(step: number) {
    if (!choosable.length) return;
    const at = choosable.indexOf(highlighted);
    setActive(choosable[at < 0 ? (step > 0 ? 0 : choosable.length - 1) : (at + step + choosable.length) % choosable.length]!);
  }

  const nothing = !draft && !chips.length;
  return (
    <form
      className={styles.search}
      role="search"
      aria-label="Archive search"
      data-disabled={disabled}
      data-chips={chips.length || undefined}
      onClick={(event) => { if (!(event.target as HTMLElement).closest("button, input, [role=listbox]")) input.current?.focus(); }}
      onSubmit={(event) => event.preventDefault()}
    >
      <SearchIcon className={styles.icon} width="16" height="16" strokeWidth={1.5} />
      <div ref={field} className={styles.field} onScroll={markCut}>
        {chips.length > 0 && <SearchChips chips={chips} disabled={disabled} chipButtons={chipButtons} input={input} onEdit={edit} onRemove={remove} />}
        <input
          ref={input}
          className={styles.input}
          type="search"
          role="combobox"
          disabled={disabled}
          aria-label="Search archive"
          aria-keyshortcuts={mac ? "Meta+F Meta+K" : "Control+F Control+K"}
          aria-autocomplete="list"
          aria-expanded={shown}
          aria-controls={shown ? listId : undefined}
          aria-activedescendant={shown && highlighted >= 0 ? `${listId}-${highlighted}` : undefined}
          placeholder={chips.length ? "" : "Search archive…"}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={draft}
          onFocus={(event) => { setOpen(true); setCaret(event.currentTarget.selectionStart ?? draft.length); }}
          onBlur={(event) => { editing.current = null; setOpen(false); setActive(-1); setCaret(null); update(event.currentTarget.value, null); }}
          onChange={(event) => {
            editing.current = null;
            setOpen(true);
            setActive(-1);
            update(event.target.value, event.target.selectionStart ?? event.target.value.length);
          }}
          onSelect={(event) => {
            const element = event.currentTarget;
            if (document.activeElement === element && element.selectionStart !== null && element.selectionStart !== caret) update(element.value, element.selectionStart);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
              if (event.key === "Enter") event.preventDefault();
              return;
            }
            const element = event.currentTarget;
            const atStart = element.selectionStart === 0 && element.selectionEnd === 0;
            // Tab picks only when something is typed or chosen. Otherwise it leaves the field.
            const typing = Boolean(word && (word.key || word.raw));
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              if (!shown) { setOpen(true); setActive(-1); }
              else moveActive(event.key === "ArrowDown" ? 1 : -1);
            } else if (shown && !event.shiftKey && (event.key === "Enter" ? highlighted >= 0 : event.key === "Tab" && (highlighted >= 0 || typing) && choosable.length > 0)) {
              event.preventDefault();
              pick(items[highlighted >= 0 ? highlighted : choosable[0]!]);
            } else if (event.key === "Enter" && word?.key) {
              // Convert a complete filter into a chip
              event.preventDefault();
              setOpen(false);
              update(element.value, null);
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              if (shown) { setOpen(false); update(element.value, null); }
              else if (draft) update("", 0);
              else element.blur();
            } else if (event.key === "Backspace" && atStart && chips.length) {
              event.preventDefault();
              remove(chips[chips.length - 1]!);
            } else if (event.key === "ArrowLeft" && atStart && chips.length) {
              event.preventDefault();
              chipButtons.current[chips.length - 1]?.focus();
            }
          }}
        />
      </div>
      {!nothing ? (
        <button
          className={styles.clear}
          type="button"
          aria-label="Clear search"
          title={chips.length ? "Clear search and filters" : "Clear search (Esc)"}
          onClick={clear}
        >
          <SmallCloseIcon width="12" height="12" />
        </button>
      ) : (
        <kbd className={styles.shortcut} aria-hidden="true">{mac ? "⌘ F" : "Ctrl F"}</kbd>
      )}
      {shown && suggestions && word && <SearchSuggestions listId={listId} suggestions={suggestions} word={word} context={context} highlighted={highlighted}
        active={active} onActive={setActive} onPick={pick} />}
    </form>
  );
}
