import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import type { BankProgram, BankWave } from "../../shared/banks";
import { isMac } from "../common";
import { useFileDrop, type FilePoint } from "../dropping/fileDrops";
import { MinusIcon, PlusIcon } from "../icons";
import { KeyboardPlayer } from "../sequences/KeyboardPlayer";
import { clampScroll, clampWhite, DEFAULT_WHITE, fitKeys, keyAt, keyEdge, keyLabel, keyRegionMap, keyRegions, keySpan, keyText, KEYS,
  MAX_VELOCITY, MAX_WHITE, noteName, PIANO_KEYS, programKeys, programKind, splitsVelocities, usageLevel, waveDrop, waveDropText, wheelZoom,
  ZOOM_STEP, zoomScroll, type ProgramUsage, type WaveDrop } from "./banksModel";
import styles from "./BanksView.module.css";

// The Banks view's 128-key strip. It plays the picked program through the host like the
// sequence keyboard does (desktop.pressBankNote and playback/keyboard.py). Notes mix over any
// playing sound. Keys sound while held and fade out with the release envelope. Each key region
// gets its own shade, root keys get a dot and the selected regions' keys a tint. The more the
// bank's sequences play a key, the stronger the strip at its bottom.
//
// The region map (BankMap.tsx) sits above the keys in the same scroll, placed by keyEdge(). Both
// zoom together: pinch, ⌘-scroll or the buttons. A new program fits its keys. WAV files dropped
// on the keys or the map go to onDropWaves.

/** Note on and off for one bank. Each press keeps its own id until released. */
export interface BankAudition {
  press(id: string, program: number, key: number, velocity: number): void;
  release(id: string): void;
  allOff(): void;
}

/** Plays a bank's notes through the host. All notes stop when the window loses focus or the
    bank changes. */
export function useBankAudition(archiveId: string, bankIndex: number | null, onError: (message: string) => void): BankAudition {
  const player = useRef<KeyboardPlayer | null>(null);
  // Program of the press in progress. KeyboardPlayer requests the note right away and reads it.
  const program = useRef(0);
  const report = useRef(onError);
  report.current = onError;
  useEffect(() => {
    if (bankIndex === null) return;
    const output = new KeyboardPlayer(
      (voice, key, velocity) => window.desktop.pressBankNote(archiveId, bankIndex, { voice, program: program.current, key, velocity }),
      voice => window.desktop.releaseKeyboardNote(voice), message => report.current(message));
    player.current = output;
    const off = () => output.allOff();
    window.addEventListener("blur", off);
    document.addEventListener("visibilitychange", off);
    return () => {
      window.removeEventListener("blur", off);
      document.removeEventListener("visibilitychange", off);
      output.dispose();
      if (player.current === output) player.current = null;
    };
  }, [archiveId, bankIndex]);
  return useMemo<BankAudition>(() => ({
    press(id, number, key, velocity) {
      program.current = number;
      player.current?.press(id, key, velocity);
    },
    release: id => player.current?.release(id),
    allOff: () => player.current?.allOff(),
  }), []);
}

/** What the map above the keys needs to line up with them */
export interface KeysLayout {
  /** White key width in px */
  white: number;
  /** Where dragged WAV files would go */
  drop: WaveDrop | null;
}


/** The strip's zoom in scroll. Another view fits it to keys. */
function useKeysZoom(scroll: RefObject<HTMLDivElement | null>, keys: [number, number] | null, view: string) {
  const [zoom, setZoom] = useState({ white: DEFAULT_WHITE, fitted: true });
  const [width, setWidth] = useState(0);
  const live = useRef({ ...zoom, keys });
  live.current.keys = keys;
  // scrollLeft for the next layout, once the new width is applied
  const target = useRef<number | null>(null);

  const fit = useCallback(() => {
    const element = scroll.current;
    if (!element) return;
    const next = fitKeys(live.current.keys, element.clientWidth);
    target.current = next.scroll;
    live.current = { ...live.current, white: next.white, fitted: true };
    setZoom({ white: next.white, fitted: true });
  }, [scroll]);
  /** Zooms to white px per white key, keeping what's x px from the view's left in place */
  const zoomTo = useCallback((white: number, x?: number) => {
    const element = scroll.current;
    if (!element) return;
    const next = clampWhite(white, element.clientWidth);
    const from = target.current ?? element.scrollLeft;
    target.current = clampScroll(zoomScroll(from, x ?? element.clientWidth / 2, live.current.white, next), next, element.clientWidth);
    live.current = { ...live.current, white: next, fitted: false };
    setZoom({ white: next, fitted: false });
  }, [scroll]);

  useLayoutEffect(fit, [view, fit]);
  useLayoutEffect(() => {
    if (target.current === null || !scroll.current) return;
    scroll.current.scrollLeft = target.current;
    target.current = null;
  });
  useEffect(() => {
    const element = scroll.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      setWidth(element.clientWidth);
      if (live.current.fitted) fit();
      else if (clampWhite(live.current.white, element.clientWidth) !== live.current.white) zoomTo(live.current.white, 0);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [scroll, fit, zoomTo]);

  // Pinch and ⌘-scroll zoom around the pointer. A plain wheel pans unless the editor scrolls up and down.
  useEffect(() => {
    const element = scroll.current;
    if (!element) return;
    const offset = (clientX: number) => clientX - element.getBoundingClientRect().left;
    // WebKit's pinch. Some versions also send it as ⌃-wheel events.
    let pinch: number | null = null;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        if (pinch === null) zoomTo(live.current.white * wheelZoom(event), offset(event.clientX));
        return;
      }
      if (event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY) || element.scrollWidth <= element.clientWidth) return;
      const editor = element.closest<HTMLElement>("[data-bank-editor]");
      if (editor && editor.scrollHeight > editor.clientHeight + 1) return;
      event.preventDefault();
      element.scrollLeft += event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY;
    };
    type Gesture = Event & { scale: number; clientX: number };
    const start = (event: Event) => { event.preventDefault(); pinch = live.current.white; };
    const change = (event: Event) => {
      event.preventDefault();
      if (pinch !== null) zoomTo(pinch * (event as Gesture).scale, offset((event as Gesture).clientX));
    };
    const end = (event: Event) => { event.preventDefault(); pinch = null; };
    element.addEventListener("wheel", wheel, { passive: false });
    element.addEventListener("gesturestart", start);
    element.addEventListener("gesturechange", change);
    element.addEventListener("gestureend", end);
    return () => {
      element.removeEventListener("wheel", wheel);
      element.removeEventListener("gesturestart", start);
      element.removeEventListener("gesturechange", change);
      element.removeEventListener("gestureend", end);
    };
  }, [scroll, zoomTo]);

  return { ...zoom, width, fit, zoomTo };
}

export interface BankKeysProps {
  program: BankProgram | null;
  /** Names the program shown, like "3/12" for bank 3's program 12. Another one fits its keys. */
  view: string;
  waves: ReadonlyMap<number, BankWave>;
  audition: BankAudition;
  velocity: number;
  onVelocity(velocity: number): void;
  error: string | null;
  /** Keys of the selected regions */
  selected?: ReadonlySet<number>;
  /** Indexes of the picked regions, for drops */
  picked?: readonly number[];
  /** Keys held by the computer keyboard or MIDI */
  held?: ReadonlySet<number>;
  /** How the bank's sequences play the program, null while unknown */
  usage?: ProgramUsage | null;
  /** Shown above the keys, scrolling and zooming with them */
  above?: (layout: KeysLayout) => ReactNode;
  /** Shown before the velocity, like the program's name */
  label?: ReactNode;
  /** Takes WAV files dropped on the keys or the map. Absent while the bank can't be changed. */
  onDropWaves?(paths: string[], drop: WaveDrop): void;
}

const NO_KEYS: ReadonlySet<number> = new Set();
const NO_PICKS: readonly number[] = [];

export function BankKeys({ program, view, waves, audition, velocity, onVelocity, error, selected = NO_KEYS, picked = NO_PICKS, held: inputKeys = NO_KEYS,
  usage = null, above, label, onDropWaves }: BankKeysProps) {
  const scroll = useRef<HTMLDivElement | null>(null);
  const [held, setHeld] = useState<Record<string, number>>({});
  const range = program ? programKeys(program) : null;
  const velocities = program ? splitsVelocities(program) : false;
  // Where ← → start: the middle of the program's keys
  const [cursor, setCursor] = useState(60);
  const [hover, setHover] = useState<number | null>(null);
  const zoom = useKeysZoom(scroll, range, view);
  const { white } = zoom;

  const middle = range ? Math.round((range[0] + range[1]) / 2) : 60;
  const [cursorView, setCursorView] = useState(view);
  if (cursorView !== view) {
    setCursorView(view);
    setCursor(middle);
  }
  // Release held notes when the program changes
  useEffect(() => () => { audition.allOff(); setHeld({}); }, [program?.number, audition]);

  function press(id: string, key: number) {
    if (!program || held[id] !== undefined) return;
    setHeld(current => ({ ...current, [id]: key }));
    audition.press(id, program.number, key, velocity);
  }
  function release(id: string) {
    audition.release(id);
    setHeld(current => {
      if (current[id] === undefined) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
  }
  const actions = useRef({ press, release, setCursor });
  actions.current = { press, release, setCursor };
  const keyActions = useMemo<KeyActions>(() => ({
    press: (id, key) => actions.current.press(id, key),
    release: id => actions.current.release(id),
    focus: key => actions.current.setCursor(key),
  }), []);

  function move(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Escape") { audition.allOff(); setHeld({}); return; }
    if (!(event.target instanceof HTMLElement) || event.target.dataset.key === undefined) return;
    const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(KEYS - 1, cursor + step));
    setCursor(next);
    scroll.current?.querySelector<HTMLElement>(`[data-key="${next}"]`)?.focus();
  }

  /** Content x of a client x */
  const contentX = (clientX: number) => {
    const element = scroll.current;
    return element ? clientX - element.getBoundingClientRect().left + element.scrollLeft : 0;
  };
  function hovered(event: ReactPointerEvent) {
    const onKey = (event.target as HTMLElement).closest<HTMLElement>("[data-key]");
    const key = onKey ? Number(onKey.dataset.key) : keyAt(contentX(event.clientX), white);
    if (key !== hover) setHover(key);
  }

  /** Where files dragged to point go: the region or key under it */
  function dropAt(point: FilePoint): WaveDrop | null {
    const element = scroll.current;
    if (!program || !element) return null;
    const under = document.elementFromPoint(point.x, point.y);
    if (!under || !element.contains(under)) return null;
    const zone = under.closest<HTMLElement>("[data-region]");
    if (zone) return waveDrop(program, { region: Number(zone.dataset.region) }, picked);
    const onKey = under.closest<HTMLElement>("[data-key]");
    const key = onKey ? Number(onKey.dataset.key) : keyAt(contentX(point.x), white);
    const map = under.closest<HTMLElement>("[data-map]");
    let at = velocity;
    if (map && velocities) {
      const box = map.getBoundingClientRect();
      at = Math.max(0, Math.min(MAX_VELOCITY, Math.floor((1 - (point.y - box.top) / box.height) * (MAX_VELOCITY + 1))));
    }
    return waveDrop(program, { key, velocity: at }, picked);
  }
  const drop = useFileDrop<HTMLDivElement>((paths, point) => {
    const target = dropAt(point);
    if (target) onDropWaves?.(paths, target);
  }, { extensions: [".wav"], disabled: !onDropWaves || !program });
  const aimed = drop.over && drop.point ? dropAt(drop.point) : null;
  // Files that may not be WAVs don't get told where they'd play
  const dropTarget = drop.certain ? aimed : null;
  const unsure = aimed !== null && !drop.certain;
  const dropRef = drop.ref;
  const scrollRef = useCallback((element: HTMLDivElement | null) => {
    scroll.current = element;
    dropRef(element);
  }, [dropRef]);

  const pointerKeys = Object.values(held);
  const pressedText = [...pointerKeys, ...inputKeys].sort((a, b) => a - b).join(",");
  const pressed = useMemo(() => new Set(pressedText ? pressedText.split(",").map(Number) : []), [pressedText]);
  const heldKey = pointerKeys.at(-1) ?? [...inputKeys].at(-1);
  const kind = program ? programKind(program) : null;
  const shownKey = heldKey ?? hover;
  const status = unsure ? "Drop to import" : dropTarget && program ? waveDropText(program, dropTarget)
    : shownKey !== null && shownKey !== undefined && program ? keyText(program, shownKey, velocity, waves, usage)
      : label ? "" : range ? `${kind?.label ?? "Plays"} ${keySpan(range)}` : "Select a program.";

  const dropText = JSON.stringify(dropTarget);
  // Hover changes skip the map. The drop target is compared by value.
  const aboveShown = useMemo(() => above?.({ white, drop: dropTarget }), [above, white, dropText]);
  const kitKey = dropTarget?.kind === "kit" ? dropTarget.key : null;
  const column = (key: number) => ({ left: keyEdge(key, white), width: keyEdge(key + 1, white) - keyEdge(key, white) });

  return <div className={styles.keys} role="group" aria-label="Bank keys">
    <div className={styles.keysControls}>
      {label}
      {velocities && <label className={styles.keysVelocity} title="The velocity the keys play: the program plays other instruments at other velocities">
        <span>Velocity</span>
        <input type="range" min={1} max={MAX_VELOCITY} value={velocity} aria-label="Velocity the keys play"
          onChange={event => onVelocity(Number(event.target.value))} />
        <span className={styles.keysValue}>{velocity}</span>
      </label>}
      <span className={styles.keysNow} aria-live={heldKey === undefined && !aimed ? "off" : "polite"}
        data-drop={aimed ? "" : undefined}>{status}</span>
      <span className={styles.zoom} role="group" aria-label="Zoom">
        <button type="button" className={styles.zoomButton} aria-label="Zoom out" title="Zoom out"
          disabled={white <= clampWhite(0, zoom.width) + .01} onClick={() => zoom.zoomTo(white / ZOOM_STEP)}><MinusIcon /></button>
        <button type="button" className={styles.fit} aria-pressed={zoom.fitted} disabled={!program} onClick={zoom.fit}>Fit</button>
        <button type="button" className={styles.zoomButton} aria-label="Zoom in" title={`Zoom in (pinch or ${isMac() ? "⌘" : "Ctrl"}-scroll)`}
          disabled={white >= MAX_WHITE} onClick={() => zoom.zoomTo(white * ZOOM_STEP)}><PlusIcon /></button>
      </span>
    </div>
    <KeysOverview scroll={scroll} program={program} white={white} width={zoom.width} />
    <div ref={scrollRef} className={styles.keysScroll} data-keys-scroll="" onKeyDown={move} data-drop={drop.over || undefined}
      onPointerMove={hovered} onPointerLeave={() => setHover(null)}>
      {above && <div className={styles.above} style={{ width: PIANO_KEYS.width * white }}>
        {aboveShown}
        {hover !== null && !dropTarget && <i className={styles.hoverColumn} style={column(hover)} aria-hidden="true" />}
        {kitKey !== null && <i className={styles.kitColumn} style={{ left: keyEdge(kitKey, white), right: 0 }} aria-hidden="true" />}
      </div>}
      <PianoStrip program={program} white={white} selected={selected} pressed={pressed} cursor={cursor} velocity={velocity} waves={waves}
        usage={usage} kitKey={kitKey} actions={keyActions} />
    </div>
    {error && <p className={styles.keysError} role="alert">{error}</p>}
  </div>;
}

interface KeyActions { press(id: string, key: number): void; release(id: string): void; focus(key: number): void }

/** The 128 keys. Kept apart so hovering doesn't redraw them. */
const PianoStrip = memo(function PianoStrip({ program, white, selected, pressed, cursor, velocity, waves, usage, kitKey, actions }: {
  program: BankProgram | null; white: number; selected: ReadonlySet<number>; pressed: ReadonlySet<number>; cursor: number; velocity: number;
  waves: ReadonlyMap<number, BankWave>; usage: ProgramUsage | null; kitKey: number | null; actions: KeyActions;
}) {
  const places = useMemo(() => keyRegionMap(program), [program]);
  const roots = useMemo(() => new Set(program?.regions.map(region => region.rootKey) ?? []), [program]);
  const titles = useMemo(() => PIANO_KEYS.keys.map(({ key }) => keyText(program, key, velocity, waves, usage).replace(/^\S+/, name => `${name} (${key})`)),
    [program, velocity, waves, usage]);
  // A pointer's note stops when it slides off its key. The key holds pointer capture. Check what's under the pointer instead.
  function leave(event: ReactPointerEvent<HTMLButtonElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const under = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-key]");
    if (under !== event.currentTarget) actions.release(`pointer-${event.pointerId}`);
  }
  return <div className={styles.piano} style={{ width: PIANO_KEYS.width * white, "--white": `${white}px` } as CSSProperties}
    data-zoomed={white >= 22 || undefined}>
    {PIANO_KEYS.keys.map(({ key, black, left, width }) => {
      const place = places[key] ?? -1;
      const starts = place >= 0 && places[key - 1] !== place;
      const use = usage?.keys.get(key);
      const level = use ? usageLevel(use.notes, usage!.most) : 0;
      const name = keyLabel(key, white);
      return <button key={key} type="button" className={black ? styles.blackKey : styles.whiteKey} data-key={key}
        data-plays={place >= 0 || undefined} data-shade={place >= 0 ? place % 2 : undefined} data-starts={starts || undefined}
        data-root={roots.has(key) || undefined} data-selected={selected.has(key) || undefined} data-used={level ? "" : undefined}
        data-drop={kitKey === key || undefined} aria-pressed={pressed.has(key)}
        aria-label={`Play ${noteName(key)}`} title={titles[key]}
        tabIndex={key === cursor ? 0 : -1} disabled={!program}
        style={{ left: left * white, width: width * white, "--use": level } as CSSProperties}
        onFocus={() => actions.focus(key)}
        onPointerDown={event => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
          actions.press(`pointer-${event.pointerId}`, key);
        }}
        onPointerUp={event => {
          actions.release(`pointer-${event.pointerId}`);
          if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerMove={leave} onPointerCancel={event => actions.release(`pointer-${event.pointerId}`)}
        onLostPointerCapture={event => actions.release(`pointer-${event.pointerId}`)}
        onKeyDown={event => { if ((event.key === " " || event.key === "Enter") && !event.repeat) { event.preventDefault(); actions.press(`key-${key}`, key); } }}
        onKeyUp={event => { if (event.key === " " || event.key === "Enter") actions.release(`key-${key}`); }}
        onBlur={() => actions.release(`key-${key}`)}>
        {name && <span>{name}</span>}
      </button>;
    })}
  </div>;
});

/** The whole keyboard in small with the part in view, shown while zoomed in. Click or drag to pan. */
function KeysOverview({ scroll, program, white, width }: {
  scroll: RefObject<HTMLDivElement | null>; program: BankProgram | null; white: number; width: number;
}) {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    const element = scroll.current;
    if (!element) return;
    const update = () => setLeft(element.scrollLeft);
    update();
    element.addEventListener("scroll", update, { passive: true });
    return () => element.removeEventListener("scroll", update);
  }, [scroll]);
  const ranges = useMemo(() => program ? keyRegions(program) : [], [program]);
  const total = PIANO_KEYS.width * white;
  if (!width || total <= width + 1) return null;
  const size = width / total;
  const percent = (key: number) => `${keyEdge(key, 1) / PIANO_KEYS.width * 100}%`;
  const pan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (scroll.current) scroll.current.scrollLeft = ((event.clientX - box.left) / box.width - size / 2) * total;
  };
  return <div className={styles.overview} aria-hidden="true"
    onPointerDown={event => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      pan(event);
    }}
    onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) pan(event); }}>
    {ranges.map((range, place) => <i key={place} data-shade={place % 2}
      style={{ left: percent(range.keys[0]), width: `calc(${percent(range.keys[1] + 1)} - ${percent(range.keys[0])})` }} />)}
    <span style={{ left: `${Math.min(1 - size, left / total) * 100}%`, width: `${size * 100}%` }} />
  </div>;
}
