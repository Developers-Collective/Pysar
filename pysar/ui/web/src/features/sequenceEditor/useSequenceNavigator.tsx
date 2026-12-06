import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  editorPlaysFrom,
  LABEL_UNUSED_BY_CODE,
  labelPlayers,
  NO_LABELS,
  NO_MATCHING_LABELS,
  SHOW_IN_CODE,
  underScope,
} from "./editorWords";
import {
  groupOutline,
  isGroupOpen,
  labelAtLine,
  labelGroup,
  labelKind,
  nearestStop,
  type OutlineRow,
  outline,
  outlineRows,
  referencesText,
  startsText,
  type TrackGroup,
  tracksText,
} from "./navigatorModel";
import { type NavLabel, ROW, type Row, type SequenceNavigatorProps } from "./navigatorTypes";
import { visibleNotes } from "./score/scoreModel";
import { commonPrefix } from "./score/scoreOverviewDrawing";

/**
 * The state, keys and rows of the sequence navigator. The hook groups and
 * filters the labels, keeps the cursor's label in view and lights up the
 * labels that sound during playback.
 */
export function useSequenceNavigator(props: SequenceNavigatorProps) {
  const { labels, focusSymbol, entryLabel, entireFile, labelTracks, callers, otherSounds, score, soundName } = props;
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase();
  const number = /^\d+$/.test(words) ? Number(words) : null;
  const entry = labels.find(label => label.public && label.name === entryLabel) ?? null;
  const focus = labels.find(label => label.symbol === focusSymbol) ?? null;
  const soundsAt = useMemo(() => {
    const result = new Map<string, string[]>();
    for (const sound of otherSounds) {
      if (sound.label) {
        result.set(sound.label, [...(result.get(sound.label) ?? []), sound.name]);
      }
    }
    return result;
  }, [otherSounds]);
  const startContext = useMemo(() => ({ soundsAt, soundName }), [soundsAt, soundName]);
  const listed = useMemo(() => outline(labels, entireFile, focusSymbol), [labels, entireFile, focusSymbol]);
  const byLine = useMemo(() => [...listed].sort((a, b) => a.line - b.line), [listed]);

  // The names' common prefix is drawn muted, and inside a track group it's
  // left out.
  const prefix = useMemo(() => commonPrefix(listed.map(label => label.name)), [listed]);

  // The labels that the sound and the editor start at stay under the start,
  // whatever tracks play them.
  const starts = useMemo(() => new Set([focusSymbol, ...(entry ? [entry.symbol] : [])]), [focusSymbol, entry]);
  const groups = useMemo(() => groupOutline(listed, labelTracks, starts), [listed, labelTracks, starts]);
  const groupOf = (label: NavLabel | null) =>
    label ? labelGroup(labelTracks.get(label.symbol), starts.has(label.symbol)) : null;
  const current = labelAtLine(byLine, props.cursorLine);
  const currentGroup = groupOf(current);
  const focusGroup = groupOf(focus);

  // The user's fold choices by group. When the cursor moves into another
  // group, the choice for that group is dropped. The group then opens and
  // shows the cursor's label. This happens during render. React's docs
  // adjust state this way when a prop changes.
  const [choices, setChoices] = useState<ReadonlyMap<TrackGroup, boolean>>(new Map());
  const [cursorGroup, setCursorGroup] = useState(currentGroup);
  if (cursorGroup !== currentGroup) {
    setCursorGroup(currentGroup);
    setChoices(old => new Map([...old].filter(([group]) => group !== currentGroup)));
  }

  const rows = useMemo(() => {
    const startsAt = (label: NavLabel) => (label.public ? (soundsAt.get(label.name) ?? []) : []);
    const labelRow = (label: NavLabel, grouped: boolean, match: string | null): Row => ({
      type: "label",
      key: `l${label.symbol}/${label.line}`,
      label,
      kind: labelKind(label, callers.get(label.symbol)?.from ?? []),
      start: label === entry,
      starts: startsAt(label),
      match,
      grouped,
    });

    if (!words) {
      const open = (group: TrackGroup) => isGroupOpen(group, [currentGroup, focusGroup], choices);
      const rowOf = (row: OutlineRow<NavLabel>): Row => {
        if (row.type === "label") {
          return labelRow(row.label, row.grouped, null);
        }

        return row.type === "caption" ? { ...row, key: `c${row.caption}` } : { ...row, key: `g${row.group}` };
      };
      return outlineRows(groups, open).map(rowOf);
    }

    // While filtering, the outline is a flat list of the matches.
    const list: Row[] = [];
    if (number !== null && number >= 1) {
      list.push({ type: "line", key: "line", line: number });
    }

    for (const label of listed) {
      // Match the symbol (local labels include their parent) or a sound that
      // starts there.
      const named = label.symbol.toLowerCase().includes(words);
      const match = named ? null : (startsAt(label).find(name => name.toLowerCase().includes(words)) ?? null);
      if (named || match) {
        list.push(labelRow(label, false, match));
      }
    }

    return list;
  }, [listed, words, number, soundsAt, callers, entry, groups, currentGroup, focusGroup, choices]);
  const found = rows.filter(row => row.type === "label").length;

  // Virtualized list: render only the rows in view plus a margin.
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 400 });
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) {
      return;
    }

    const observer = new ResizeObserver(() =>
      setView(old =>
        old.height === element.clientHeight
          ? old
          : {
              ...old,
              height: element.clientHeight,
            },
      ),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const first = Math.max(0, Math.floor(view.top / ROW) - 6);
  const last = Math.min(rows.length, Math.ceil((view.top + view.height) / ROW) + 6);

  // Captions can't take focus. Without an active row, the first row that can
  // take focus is the list's tab stop.
  const [active, setActive] = useState<string | null>(null);
  const focusRow = useRef(false);
  const firstStop = nearestStop(rows, 0, 1);
  const activeAt = rows.findIndex(row => row.key === active);
  const activeIndex = activeAt >= 0 ? activeAt : firstStop;

  /**
   * Scroll a row into view by as little as needed. Pass center to put a row
   * that is out of view in the middle instead.
   */
  function show(index: number, center = false) {
    const element = scroller.current;
    if (!element || !rows[index]) {
      return;
    }

    const top = index * ROW;
    const bottom = top + ROW;
    const out = top < element.scrollTop || bottom > element.scrollTop + element.clientHeight;
    if (out && center) {
      element.scrollTop = Math.max(0, top - (element.clientHeight - ROW) / 2);
    } else if (top < element.scrollTop) {
      element.scrollTop = top;
    } else if (bottom > element.scrollTop + element.clientHeight) {
      element.scrollTop = bottom - element.clientHeight;
    }

    // Update the range of rendered rows now, not on the scroll event. The row
    // to focus has to render before it can take focus.
    const now = element.scrollTop;
    setView(old => (old.top === now ? old : { ...old, top: now }));
  }
  useEffect(() => {
    if (!focusRow.current) {
      return;
    }

    focusRow.current = false;
    scroller.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(active ?? "")}"]`)?.focus({
      preventScroll: true,
    });
  });

  /**
   * Move keyboard focus to a row. Pass preview to also show the line of a
   * label or line row in the code. The code doesn't take focus then.
   */
  function moveTo(index: number, preview: boolean) {
    const row = rows[index];
    if (!row) {
      return;
    }

    setActive(row.key);
    focusRow.current = true;
    show(index);
    if (preview && row.type !== "group") {
      go(row, false);
    }
  }

  /**
   * Show a row's line in the code, or open or fold a group's row. Pass focus
   * to move keyboard focus into the code as well.
   */
  function go(row: Row, focus: boolean) {
    if (row.type === "line") {
      props.onLine(row.line, focus);
    } else if (row.type === "label") {
      props.onLabel(row.label, focus);
    } else if (row.type === "group") {
      fold(row.group, !row.open);
    }
  }

  /** Open or fold a group. The choice holds until the cursor enters it. */
  function fold(group: TrackGroup, open: boolean) {
    setChoices(old => new Map(old).set(group, open));
  }

  /** Esc clears the filter first, then returns to the code. */
  function escape() {
    if (query) {
      setQuery("");
      filter.current?.focus();
    } else {
      props.onLeave();
    }
  }
  function onListKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    const row = rows[activeIndex];
    const step = ({ ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 } as Record<string, number>)[event.key];
    if (step !== undefined) {
      event.preventDefault();
      if (step < 0 && activeIndex === firstStop) {
        filter.current?.focus();
        return;
      }

      moveTo(nearestStop(rows, activeIndex + step, step < 0 ? -1 : 1), Math.abs(step) === 1);
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      moveTo(event.key === "Home" ? firstStop : nearestStop(rows, rows.length - 1, -1), false);
    } else if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && row?.type === "group") {
      event.preventDefault();
      fold(row.group, event.key === "ArrowRight");
    } else if (event.key === "Enter" || event.key === " ") {
      if (!row) {
        return;
      }

      event.preventDefault();
      go(row, event.key === "Enter");
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      escape();
    }
  }

  // Keep the cursor's label in view unless the user is pointing at or focused
  // in the list.
  const busy = useRef(false);
  const currentIndex = current ? rows.findIndex(row => row.type === "label" && row.label === current) : -1;
  useEffect(() => {
    if (currentIndex >= 0 && !busy.current) {
      show(currentIndex, true);
    }
  }, [currentIndex]); // eslint-disable-line react-hooks/exhaustive-deps

  // Light up labels of the sounding notes directly in the DOM. Re-rendering at
  // the player's rate would be too costly.
  const root = useRef<HTMLElement>(null);
  const { player, documentId, soundId } = props;
  const light = useRef(() => {});
  light.current = () => {
    const snapshot = player.getSnapshot();
    const here =
      snapshot.documentId === documentId && snapshot.sound?.sound_id === soundId && snapshot.status === "playing";
    const on = new Set<string>();
    if (here && score) {
      const position = snapshot.position;
      for (const track of score.tracks) {
        for (const index of visibleNotes(score, track, position, position)) {
          const note = score.score.notes[index]!;
          const label =
            note.at <= position && note.end > position ? labelAtLine(byLine, props.toLine(note.line)) : null;
          if (label) {
            on.add(label.symbol);
          }
        }
      }
    }
    for (const row of root.current?.querySelectorAll<HTMLElement>("[data-symbol]") ?? []) {
      row.toggleAttribute("data-on", on.has(row.dataset.symbol!));
    }
  };
  useEffect(() => player.subscribe(() => light.current()), [player]);

  // Light the rows up after every render too, for rows that just scrolled
  // into view.
  useLayoutEffect(() => light.current());

  const filter = useRef<HTMLInputElement>(null);

  /**
   * A row's hover hint: name, sounds starting there, references, line and
   * tracks.
   */
  const hintOf = ({ label, kind, start, starts }: Extract<Row, { type: "label" }>) => {
    const calls = callers.get(label.symbol);
    const startHere = [...(start ? [soundName] : []), ...starts];
    const tracks = labelTracks.get(label.symbol) ?? [];
    const scope = label.symbol.includes("::") ? label.symbol.slice(0, label.symbol.lastIndexOf("::")) : null;

    // Name the label that each reference sits in. When that label has the
    // same name as this one, use its symbol instead.
    const from = (calls?.from ?? []).map(each => ({
      line: each.line,
      name: !each.label
        ? null
        : each.label.symbol === label.symbol
          ? label.name
          : each.label.name === label.name
            ? each.label.symbol
            : each.label.name,
    }));
    return [
      scope ? underScope(label.name, scope) : label.name,
      ...(startHere.length ? [startsText(startHere)] : []),
      ...(label === focus && !start ? [editorPlaysFrom(soundName, entry?.name ?? null)] : []),
      // A start label with no references skips the "nothing goes to it" line.
      ...(startHere.length && !from.length ? [] : [referencesText(kind, label.name, from, label.track)]),
      `Line ${label.line}${
        tracks.length
          ? labelPlayers(tracksText(tracks))
          : !label.included
            ? LABEL_UNUSED_BY_CODE(focus?.name ?? "shown")
            : ""
      }`,
      SHOW_IN_CODE,
    ].join("\n");
  };

  const focusIsEntry = !focus || focus === entry;
  const empty = words ? NO_MATCHING_LABELS : NO_LABELS;
  return {
    query,
    setQuery,
    words,
    entry,
    focus,
    soundsAt,
    startContext,
    listed,
    rows,
    found,
    prefix,
    scroller,
    setView,
    first,
    last,
    activeIndex,
    firstStop,
    setActive,
    moveTo,
    go,
    escape,
    onListKey,
    current,
    busy,
    root,
    filter,
    hintOf,
    focusIsEntry,
    empty,
  };
}
