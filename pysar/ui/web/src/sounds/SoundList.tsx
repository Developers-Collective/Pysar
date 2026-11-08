import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties,
  type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import type { ArchiveDocument, SoundRow, SoundStateName } from "../../shared/archives";
import { SoundDataSource, SOUND_PAGE_SIZE } from "./SoundDataSource";
import styles from "./SoundList.module.css";
import { useSoundColumns } from "./useSoundColumns";
import { SoundPlayer } from "./SoundPlayer";
import { ArchiveStreamFolder } from "./ArchiveStreamFolder";
import { SoundTypeFilters } from "./SoundTypeFilters";
import { useSettings } from "../settings/settings";
import { ArchiveVersion, PlatformBadge, badgeFamily } from "../shell/PlatformBadge";
import { GameIcon } from "../shell/GameIcon";
import { labelPath } from "../shell/archiveLabel";
import { ArchiveSwitcher, HitsElsewhere, useSharesTab } from "../shell/ArchiveSwitcher";
import { isMac } from "../common";
import { revealShortcut, typesWith, type RevealRequest } from "./revealSound";
import { statesShown, toggleState } from "./soundStates";
import { STATE_LABELS } from "./soundSearch";
import { keptBelow, keptWithout, keyTarget, planPress, selectionHint, selectionLabel, selectsAll } from "./selectionModel";
import { isGone, rowNow } from "./soundPresence";
import { currentDropHighlight, subscribeDropHighlight } from "../pasting/dropTarget";
import type { SoundDragSource } from "../pasting/useSoundDrag";
import { hasDetails, ROW_HEIGHT, SoundListRow } from "./SoundListRow";
import { AwayPill, HiddenPill } from "./SoundListPills";
import { usePickState, useListSelection } from "./useListSelection";
import { nextKey, useReveal, useRevealState, type RevealList } from "./useReveal";
import { useSoundMenu } from "../exporting/useSoundMenu";

const OVERSCAN = 8;

interface SoundListProps { archive: ArchiveDocument; query: string; types: number; onTypesChange(types: number): void; source: SoundDataSource; player: SoundPlayer;
  onSelectionChange(sound: SoundRow | null): void; onOpenDetails(sound: SoundRow): void;
  /** Lets Show clear the search for a hidden selected sound */
  onQueryChange?(query: string): void;
  /** The tab's selected sound. The list finds and selects it when it shows again. */
  selectedSound?: SoundRow | null;
  /** A reveal request (revealSound.ts). onRevealed confirms the list handled it. */
  reveal?: RevealRequest | null; onRevealed?(nonce: number): void;
  /** Row press. Drags the selection once the pointer moves (useSoundDrag). */
  onDragPress?(event: ReactPointerEvent<HTMLElement>, source: SoundDragSource): void }

// An ID cell's padding and right border around its digits (SoundList.module.css' .row > div)
const ID_CELL_PADDING = 25;

export function SoundList({ archive, query: inputQuery, types, onTypesChange, source, player, onSelectionChange, onOpenDetails, onQueryChange,
  selectedSound = null, reveal = null, onRevealed, onDragPress }: SoundListProps) {
  useSyncExternalStore(player.subscribe, player.getActivity);
  const playback = player.getSnapshot();
  // The ID column fits the largest ID exactly, measured in the cells' own font
  const idDigits = Math.max(2, String(Math.max(0, archive.summary.sound_count - 1)).length);
  const idMeasure = useRef<HTMLSpanElement>(null);
  const [idWidth, setIdWidth] = useState(() => idDigits * 8 + ID_CELL_PADDING);
  useLayoutEffect(() => {
    const width = idMeasure.current?.getBoundingClientRect().width;
    if (width) setIdWidth(Math.ceil(width) + ID_CELL_PADDING);
  }, [idDigits]);
  const { tracksColumn } = useSettings();
  const columns = useSoundColumns(idWidth, tracksColumn);
  const normalizedQuery = inputQuery.trim().slice(0, 512);
  const [query, setQuery] = useState(normalizedQuery);
  const filterKey = JSON.stringify([query, types]);
  const previousFilter = useRef(filterKey);
  const previousArchive = useRef<string | null>(null);
  const initialView = source.view(archive.id, query, types);
  const viewport = columns.viewport;
  const grid = useRef<HTMLDivElement>(null);
  const view = useRef(initialView);
  const frame = useRef(0);
  const [scrollTop, setScrollTop] = useState(initialView.scrollTop);
  const [height, setHeight] = useState(480);
  const [selected, setSelected] = useState<number | null>(initialView.selected);
  const [total, setTotal] = useState<number | null>(() => source.total(archive.id, query, types) ?? initialView.total ?? (query || types !== 7 ? null : archive.summary.sound_count));
  const [, redraw] = useState(0);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  // The selected sound. It stays selected across search and filter changes, or hidden reports
  // what hides it.
  const chosen = useRef<SoundRow | null>(selectedSound);
  const revealState = useRevealState();
  const { seek, setSeek, hidden, setHidden, showFound, jump, setJump } = revealState;
  const selectionState = usePickState(archive.id, initialView.selected);
  const { picks, setPicks, picksRef, anchor, pickJob } = selectionState;
  // The focused row as last seen, with its filter and index. SoundDataSource only keeps a few
  // pages. This keeps the row around for Copy and drags after its page is evicted.
  const focusedRow = useRef<{ filter: string; index: number; row: SoundRow } | null>(null);
  // pressRow selects on pointerdown and the following click belongs to that press. A screen
  // reader's click comes without a press and selects the row itself.
  const pressedRow = useRef(false);
  const platform = window.desktop.platform;
  // Rows fade while their sounds are dragged from here (useSoundDrag).
  const carried = useSyncExternalStore(subscribeDropHighlight, () => currentDropHighlight().from === archive.id);
  // Rows past the archive's count come from a page fetched before an undo removed them
  // (soundPresence.ts). They show until refetched but can't be selected or copied.
  const soundCount = archive.summary.sound_count;
  const present = (row: SoundRow | undefined) => row && row.sound_id < soundCount ? row : undefined;

  /** Drops a focused sound the archive no longer has, or that another sound replaced (an undo
      then a paste). Clears the selection and the inspector. */
  function letGo(sound: SoundRow) {
    const held = chosen.current ?? focusedRow.current?.row;
    if (!held || held.sound_id !== sound.sound_id || held.name !== sound.name) return;
    chosen.current = null;
    focusedRow.current = null;
    anchor.current = null;
    showFound.current = false;
    view.current = { ...view.current, selected: null };
    setSelected(null);
    setSeek(null);
    setHidden(current => current?.sound.sound_id === sound.sound_id ? null : current);
    setPicks(current => current && keptWithout(current, sound));
    onSelectionChange(null);
  }

  // On archive change or remount, deselect sounds the archive no longer has. Sounds past the
  // count go at once. The focused one goes if the host now has another sound at its index.
  // Runs before the effect below so it doesn't seek a sound that's gone.
  useLayoutEffect(() => {
    setPicks(current => current && keptBelow(current, soundCount));
    const held = chosen.current ?? focusedRow.current?.row;
    if (!held) return;
    if (isGone(held, soundCount)) { letGo(held); return; }
    let live = true;
    void rowNow((id, soundId) => window.desktop.getSoundRow(id, soundId), archive.id, held.sound_id).then(row => {
      if (live && isGone(held, undefined, row)) letGo(held);
    });
    return () => { live = false; };
  }, [archive.id, archive.editRevision, soundCount]);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(normalizedQuery), normalizedQuery ? 100 : 0);
    return () => window.clearTimeout(timer);
  }, [normalizedQuery]);

  useLayoutEffect(() => {
    // If only the sound count changed (a paste or its undo), keep the current scroll and
    // selection instead of restoring the saved view (source.view).
    const recounted = previousFilter.current === filterKey && previousArchive.current === archive.id;
    previousArchive.current = archive.id;
    const saved = recounted ? view.current : previousFilter.current === filterKey ? source.view(archive.id, query, types) : { query, types, scrollTop: 0, selected: null };
    // Invalidate range fetches (pickRows) for the previous search and filter.
    if (previousFilter.current !== filterKey) pickJob.current++;
    previousFilter.current = filterKey;
    view.current = saved;
    if (viewport.current) viewport.current.scrollTop = saved.scrollTop;
    setScrollTop(saved.scrollTop);
    setSelected(saved.selected);
    // A total from before the count changed is stale.
    setTotal(source.total(archive.id, query, types) ?? (recounted ? null : saved.total) ?? (query || types !== 7 ? null : archive.summary.sound_count));
    setError("");
    // Find the selected sound in the new list.
    if (saved.selected === null && chosen.current) setSeek({ sound: chosen.current, show: showFound.current, key: nextKey() });
    else setHidden(null);
  }, [archive.id, archive.summary.sound_count, query, types, filterKey, source]);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () => setHeight(element.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame.current);
      source.saveView(archive.id, view.current);
    };
  }, [archive.id, source]);

  const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const end = Math.min(total ?? 0, Math.ceil((scrollTop + height) / ROW_HEIGHT) + OVERSCAN);
  const firstPage = total === null ? 0 : Math.floor(start / SOUND_PAGE_SIZE);
  const lastPage = total === null ? 0 : Math.floor(Math.max(start, end - 1) / SOUND_PAGE_SIZE);

  // Refetch rows after every edit (undo and redo included) and when the host learns more, like
  // which sounds are empty. Saving clears edited states and found stream files become readable.
  useEffect(() => { source.revise(archive.id, archive.editRevision); }, [archive.id, archive.editRevision, source]);
  useEffect(() => window.desktop.onSoundRowsChanged(change => { if (change.id === archive.id) source.refresh(archive.id); }), [archive.id, source]);
  const saved = useRef({ dirty: archive.dirty, missing: archive.streams.missing });
  useEffect(() => {
    const before = saved.current;
    saved.current = { dirty: archive.dirty, missing: archive.streams.missing };
    if (before.dirty !== archive.dirty || before.missing !== archive.streams.missing) source.refresh(archive.id);
  }, [archive.id, archive.dirty, archive.streams.missing, source]);
  const stateSummary = source.stateSummary(archive.id);
  const shownStates = statesShown(types);
  const shownState = shownStates.length ? shownStates.map(state => STATE_LABELS[state].toLowerCase()).join(" or ") : null;
  const pickState = (state: SoundStateName) => onTypesChange(toggleState(types, state));

  useEffect(() => {
    if (total === 0) return;
    const last = total === null ? 0 : Math.max(0, Math.ceil(total / SOUND_PAGE_SIZE) - 1);
    const pages = Array.from({ length: lastPage - firstPage + 1 }, (_, i) => firstPage + i).filter(page => page <= last);
    if (lastPage < last) pages.push(lastPage + 1);
    if (firstPage > 0) pages.push(firstPage - 1);
    return source.watch({
      id: archive.id, query, types, pages,
      onPage: (page) => { view.current = { ...view.current, total: page.total }; setTotal(page.total); redraw(value => value + 1); },
      onError: (reason) => setError(reason.message),
    });
  }, [archive.id, query, types, firstPage, lastPage, total, retry, source]);

  /** Focuses a row. Without keep it becomes the only selected sound. Scrolls it into view unless
      scroll is false. */
  function select(index: number, focus = true, keep = false, scroll = true) {
    setSelected(index);
    if (!keep) {
      pickJob.current++;
      anchor.current = index;
      setPicks(null);
    }
    view.current = { ...view.current, selected: index };
    // A different sound from any pending seek or reveal.
    chosen.current = present(source.row(archive.id, query, index, types)) ?? null;
    showFound.current = false;
    setSeek(null);
    setHidden(null);
    const element = viewport.current;
    if (!element) return;
    const top = index * ROW_HEIGHT;
    if (scroll && top < element.scrollTop) element.scrollTop = top;
    else if (scroll && top + ROW_HEIGHT > element.scrollTop + element.clientHeight - ROW_HEIGHT - 10) element.scrollTop = top + 2 * ROW_HEIGHT + 10 - element.clientHeight;
    if (focus) grid.current?.focus({ preventScroll: true });
  }

  // Follow the playing sound through Next and Autoplay. When only the search or filter changed,
  // keep the selected sound instead (seek).
  const followed = useRef("");
  useEffect(() => {
    const playing = JSON.stringify([playback.documentId, playback.sound?.sound_id, playback.list?.query, playback.list?.types, playback.list?.index]);
    const moved = followed.current !== playing;
    followed.current = playing;
    // Don't break up a multi-selection the user may still be building.
    if ((!moved && chosen.current) || picksRef.current) return;
    if (playback.documentId === archive.id && playback.list?.query === query && (playback.list.types ?? 7) === types) select(playback.list.index, false);
  }, [archive.id, query, types, playback.documentId, playback.sound?.sound_id, playback.list?.query, playback.list?.types, playback.list?.index]);

  // The focused row from the cache, else as last seen (focusedRow).
  const rowAtHand = selected === null ? undefined : present(source.row(archive.id, query, selected, types));
  if (rowAtHand) focusedRow.current = { filter: filterKey, index: selected!, row: rowAtHand };
  const lastFocused = focusedRow.current;
  const selectedRow = rowAtHand ?? (lastFocused?.index === selected && lastFocused.filter === filterKey ? present(lastFocused.row) : undefined);
  // Don't report a deselection while the sound is being found or is hidden.
  useEffect(() => {
    if (!selectedRow) return;
    chosen.current = selectedRow;
    onSelectionChange(selectedRow);
  }, [selectedRow, onSelectionChange]);

  const list: RevealList = {
    archiveId: archive.id, source, query, types, total, soundCount, filterKey, selected, selectedRow, chosen, view, grid, select,
    setSelected, setTotal, focusedRow, viewport, onSelectionChange, reveal, onRevealed,
  };
  const { pickedRef, isPicked, keepsPicks, selecting, extendTo, togglePick, pickAll } = useListSelection(selectionState, list);

  /** Pointerdown on a row. Selects per planPress and may start dragging the selection. */
  function pressRow(event: ReactPointerEvent<HTMLDivElement>, index: number, row: SoundRow | undefined) {
    if (event.button !== 0 || !event.isPrimary) return;
    // The click that follows (on the row or bubbling from a button) belongs to this press. It
    // comes right after release. A cancelled press gets no click.
    pressedRow.current = true;
    const release = () => {
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
      window.setTimeout(() => { pressedRow.current = false; });
    };
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", release, true);
    // Buttons focus the row in their own click handlers.
    if ((event.target as Element).closest("button")) return;
    if (!row) { select(index); return; }
    const plan = planPress(event, platform, isPicked(index, row));
    if (plan.select === "none") return;
    let drags = plan.drag;
    if (plan.select === "only") select(index);
    else if (plan.select === "toggle") togglePick(index, row);
    // No drag while the range is still loading. The drag would carry the old selection.
    else if (plan.select === "range" || plan.select === "addRange") drags = extendTo(index, plan.select === "addRange") && drags;
    const click = plan.clickSelectsOnly ? () => select(index) : undefined;
    // Without drag support the press acts as the click.
    if (!onDragPress) click?.();
    else if (drags) onDragPress(event, { sourceId: archive.id, sounds: () => pickedRef.current, onClick: click });
  }

  useReveal(revealState, selectionState, list);

  // Right-click selects the row unless it's part of the selection, then shows the menu for the selection
  const [openSoundMenu, soundMenu] = useSoundMenu(archive.id);
  function showSoundMenu(event: ReactMouseEvent<HTMLDivElement>) {
    const index = Number((event.target as HTMLElement).closest<HTMLElement>("[data-sound-index]")?.dataset.soundIndex);
    const row = Number.isInteger(index) ? present(source.row(archive.id, query, index, types)) : undefined;
    if (!row) return;
    if (!isPicked(index, row)) select(index);
    openSoundMenu(event);
  }

  // Which way the selected row is when more than half of it is out of view. While a new search
  // is still finding it, keep the old value so the pill doesn't flash on every keystroke.
  const middle = selected === null ? null : (selected + 1.5) * ROW_HEIGHT;
  const awayNow = middle === null || total === null || selected! >= total || jump ? null
    : middle < scrollTop + ROW_HEIGHT ? "above" : middle > scrollTop + height ? "below" : null;
  const wasAway = useRef<typeof awayNow>(awayNow);
  const away = seek && !seek.show ? wasAway.current : awayNow;
  if (!seek) wasAway.current = awayNow;
  const awayName = selectedRow?.name ?? chosen.current?.name ?? "the selected sound";
  const hint = revealShortcut();
  function showHidden() {
    if (!hidden?.by) return;
    showFound.current = true;
    if (hidden.by.types) onTypesChange(typesWith(types, hidden.sound, archive.summary));
    if (hidden.by.search) onQueryChange?.("");
  }
  useEffect(() => {
    if (selectedRow) player.prepareSound(archive.id, selectedRow.sound_id);
  }, [archive.id, selectedRow?.sound_id, player]);
  const rowId = (index: number) => `sound-${archive.id}-${index}`;
  // Empty sounds (SoundRow.empty) can't be played from the list. The playing one can still be
  // paused.
  const playable = (row: SoundRow) => !row.empty || (playback.documentId === archive.id && playback.sound?.sound_id === row.sound_id &&
    ["playing", "loading", "paused"].includes(playback.status));
  const filtering = normalizedQuery !== query;
  const mac = isMac();
  // The header's segments name the archive instead
  const sharesTab = useSharesTab(archive.id);
  // Hidden while a range is still loading.
  const severalHint = selecting ? null : selectionHint(picks, platform);
  return (
    <section className={styles.panel} aria-label="Sounds" style={{
      "--sound-row-height": `${ROW_HEIGHT}px`,
      "--sound-columns": columns.widths.map(width => `${width}px`).join(" "),
      "--sound-table-width": `${columns.widths.reduce((sum, width) => sum + width, 0)}px`,
    } as CSSProperties}>
      <div className={styles.heading}>
        <div className={styles.titleBlock}>
          <h1><PlatformBadge platform={archive.platform} family={badgeFamily(archive)} large />
            <GameIcon game={archive.game} size="heading" />
            {/* Titled like its tab, with a qualifier for same-named tabs. Hover shows the path. */}
            <span className={styles.archiveName} title={labelPath(archive)}>{archive.title}
              {!sharesTab && (archive.subtitle || archive.inner) && <span className={styles.inner}> / {archive.subtitle || archive.inner}</span>}
              {archive.qualifier && <span className={styles.inner}> — {archive.qualifier}</span>}</span>
            <ArchiveVersion platform={archive.platform} version={archive.summary.version} family={badgeFamily(archive)} /></h1>
          {/* A ROM's archives share the tab. Their segments sit under the title. */}
          <ArchiveSwitcher id={archive.id} />
        </div>
        <div className={styles.headingActions}>
          <ArchiveStreamFolder archive={archive} player={player} />
          <span className={styles.count} aria-live="polite">
            {filtering || total === null ? "Searching…" : `${total.toLocaleString("en-US")} ${total === 1 ? "sound" : "sounds"}${shownState && stateSummary && !stateSummary.complete ? " so far" : ""}`}</span>
          <SoundTypeFilters types={types} summary={archive.summary} states={stateSummary} onChange={onTypesChange} />
        </div>
      </div>
      <div
        ref={grid} className={styles.grid} role="grid" aria-label="Sounds" tabIndex={0} aria-multiselectable="true"
        aria-keyshortcuts={`ArrowUp ArrowDown Home End PageUp PageDown Space Enter Shift+ArrowUp Shift+ArrowDown ${mac ? "Meta" : "Control"}+A Escape F`}
        aria-rowcount={total === null ? -1 : total + 1} aria-colcount={4}
        aria-activedescendant={selected !== null && selected >= start && selected < end && selectedRow ? rowId(selected) : undefined}
        onContextMenu={showSoundMenu}
        onKeyDown={(event) => {
          const target = event.target as HTMLElement;
          if (target.closest('[role="separator"], input, textarea, select') || !total) return;
          const focusedRow = target.closest<HTMLElement>("[data-sound-index]");
          if (target !== event.currentTarget && !focusedRow) return;
          // ⌘A (Ctrl+A) selects every sound instead of page text.
          if (selectsAll(event, platform)) {
            event.preventDefault();
            pickAll();
            return;
          }
          // Escape collapses to the focused sound.
          if (event.key === "Escape" && picks && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
            event.preventDefault();
            event.stopPropagation();
            if (selected !== null) select(selected);
            else { pickJob.current++; setPicks(null); }
            return;
          }
          if (event.altKey || event.ctrlKey || event.metaKey) return;
          // Native buttons keep Enter and Space. Arrow keys still work after tabbing to a row's
          // play button and return focus to the grid.
          if ((event.key === "Enter" || event.key === " ") && selectedRow && !target.closest("button")) {
            event.preventDefault();
            if (!event.repeat) {
              if (event.key === "Enter" && hasDetails(selectedRow)) onOpenDetails(selectedRow);
              else if (playable(selectedRow)) player.toggle(archive.id, selectedRow, { query, types, index: selected!, total });
            }
            return;
          }
          const current = focusedRow ? Number(focusedRow.dataset.soundIndex) : selected;
          const next = keyTarget(event.key, current, total, Math.floor(height / ROW_HEIGHT));
          if (next === null) return;
          event.preventDefault();
          // Shift extends from the anchor.
          if (event.shiftKey) extendTo(next);
          else select(next);
        }}
      >
        <div
          ref={viewport} className={styles.viewport}
          onScroll={(event) => {
            view.current = { ...view.current, scrollTop: event.currentTarget.scrollTop };
            if (!frame.current) frame.current = requestAnimationFrame(() => {
              frame.current = 0;
              setScrollTop(view.current.scrollTop);
            });
          }}
        >
          <div className={`${styles.row} ${styles.columns}`} role="row" aria-rowindex={1}>
            {["Playback", "ID", "Name", ...tracksColumn ? ["Tracks"] : [], "Type"].map((label, index) => <div role="columnheader" key={label} aria-label={label}>
              {index > 0 && label}
              {index === 1 && <span ref={idMeasure} className={styles.idMeasure} aria-hidden="true">{"0".repeat(idDigits)}</span>}
            </div>)}
          </div>
          <div className={styles.canvas} role="rowgroup" style={{ height: (total ?? 0) * ROW_HEIGHT }}
            data-several={picks ? true : undefined} data-carried={carried || undefined}>
            {Array.from({ length: Math.max(0, end - start) }, (_, i) => {
              const index = start + i;
              const row = present(source.row(archive.id, query, index, types));
              const playing = row && playback.documentId === archive.id && playback.sound?.sound_id === row.sound_id && (playback.status === "playing" || playback.status === "loading");
              const silent = row && !playable(row);
              return (
                <SoundListRow
                  key={index} index={index} id={rowId(index)} row={row} types={types} tracksColumn={tracksColumn} playing={Boolean(playing)} silent={Boolean(silent)}
                  focused={selected === index} picked={isPicked(index, row)} pulse={jump?.index === index ? jump.key : null}
                  onPointerDown={event => pressRow(event, index, row)}
                  onClick={() => {
                    if (pressedRow.current) pressedRow.current = false;
                    else select(index);
                  }}
                  onDoubleClick={() => {
                    if (row && hasDetails(row)) onOpenDetails(row);
                    else if (row && !silent) player.toggle(archive.id, row, { query, types, index, total: total ?? undefined });
                  }}
                  onPlay={row => { select(index, true, keepsPicks(index, row)); player.toggle(archive.id, row, { query, types, index, total: total ?? undefined }); }}
                  onDetails={row => { select(index, true, keepsPicks(index, row)); onOpenDetails(row); }}
                  onPickState={(row, state) => { select(index, true, keepsPicks(index, row)); pickState(state); }}
                />
              );
            })}
          </div>
        </div>
        {away && <AwayPill away={away} name={awayName} hint={hint}
          onClick={() => {
            if (selected === null) return;
            setJump({ index: selected, key: nextKey() });
            grid.current?.focus({ preventScroll: true });
          }} />}
        {hidden && <HiddenPill key={hidden.key} hidden={hidden} types={types} shownState={shownState} canClearSearch={Boolean(onQueryChange)}
          onShow={showHidden} />}
        {error ? <div className={styles.message} role="alert"><p>Couldn't load sounds.</p><p>{error}</p><button type="button" onClick={() => { setError(""); setRetry(value => value + 1); }}>Retry</button></div>
          : total === null ? <p className={styles.message} role="status">Loading…</p>
            : total === 0 ? <div className={styles.message}>
              <p className={styles.messageText}>{types !== 7 ? "No sounds match these filters." : query ? "No matching sounds." : "No sounds."}</p>
              <HitsElsewhere id={archive.id} />
            </div> : null}
      </div>
      <div className={styles.footer}>
        <span>{selecting ? "Selecting…" : selectionLabel(picks, selectedRow?.name ?? null) ?? (query || types !== 7 ? `${archive.summary.sound_count.toLocaleString("en-US")} sounds total` : "Select a sound")}</span>
        {severalHint
          ? <span className={styles.shortcuts} title={`Copy them with ${mac ? "⌘C" : "Ctrl+C"} and paste them into another archive with ${mac ? "⌘V" : "Ctrl+V"}, or drag them onto another tab or window: the paste sheet asks first.`
            + ` ${mac ? "⌘-click" : "Ctrl-click"}: add or remove a sound. Shift-click: select from the sound clicked last. Esc: one sound again.`}>{severalHint}</span>
          : <span className={styles.shortcuts} title={`Up/Down: select. Home/End: first/last. Page Up/Down: move a page. Space: play/pause. Enter: sound details. ${hint}: back to the selected sound.`
            + ` Shift with them or Shift-click: select from the sound clicked last. ${mac ? "⌘-click: add or remove a sound. ⌘A" : "Ctrl-click: add or remove a sound. Ctrl+A"}: select all. Esc: one sound again. Drag sounds onto another tab or window to copy them there.`}>↑ ↓ Navigate · Space Play / pause{hasDetails(selectedRow) ? " · Enter Details" : ""}</span>}
      </div>
      {soundMenu}
    </section>
  );
}
