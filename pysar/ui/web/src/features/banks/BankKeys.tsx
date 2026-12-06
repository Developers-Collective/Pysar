// A 128-key strip for auditioning the active bank program. BankMap shares its
// scroll container and key geometry so the map and keyboard zoom together.

import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { BankProgram, BankWave } from "../../../shared/banks";
import { audioExtensions } from "../../core/audioFiles";
import { type FilePoint, useFileDrop } from "../../core/drops/fileDrops";
import { MinusIcon, PlusIcon } from "../../ui/icons";
import styles from "./BankKeys.module.css";
import { clampWhite, keyAt, keyEdge, MAX_WHITE, PIANO_KEYS, ZOOM_STEP } from "./bankKeysModel";
import { waveDropText } from "./bankRegionWords";
import {
  KEYS,
  keySpan,
  MAX_VELOCITY,
  programKeys,
  programKind,
  splitsVelocities,
  type WaveDrop,
  waveDrop,
} from "./banksModel";
import { KEYS_VELOCITY_TITLE, SELECT_PROGRAM, zoomInTitle } from "./banksWords";
import { keyText, type ProgramUsage } from "./bankUsageModel";
import { KeysOverview, PianoStrip, type RootDrag } from "./PianoStrip";
import type { BankAudition, KeyActions } from "./useBankAudition";
import { type KeysLayout, useKeysZoom } from "./useKeysZoom";

/** The props of BankKeys, the keyboard that plays a program. */
export interface BankKeysProps {
  program: BankProgram | null;

  /**
   * A string that names the shown program, like "3/12" for bank 3's program
   * 12. When it changes, the keys zoom to fit the new program.
   */
  view: string;
  waves: ReadonlyMap<number, BankWave>;
  audition: BankAudition;
  velocity: number;
  onVelocity(velocity: number): void;
  error: string | null;

  /** Keys covered by the selected regions. */
  selected?: ReadonlySet<number>;

  /** Selected region indices used to target drops. */
  picked?: readonly number[];

  /** Keys held by the computer keyboard or MIDI. */
  held?: ReadonlySet<number>;

  /** Program usage by the bank's sequences, or null while unknown. */
  usage?: ProgramUsage | null;

  /** Content above the keys that scrolls and zooms with them. */
  above?: (layout: KeysLayout) => ReactNode;

  /** Label before the velocity control, like the program's name. */
  label?: ReactNode;

  /**
   * Called with the audio files dropped on the keys or the map. Leave it out
   * while the bank can't be changed.
   */
  onDropWaves?(paths: string[], drop: WaveDrop): void;

  /** Selected region's root key and its drag handler. */
  rootDrag?: RootDrag;
}

const NO_KEYS: ReadonlySet<number> = new Set();
const NO_PICKS: readonly number[] = [];

/** The keyboard that plays the program and shows its regions on the keys. */
export function BankKeys({
  program,
  view,
  waves,
  audition,
  velocity,
  onVelocity,
  error,
  selected = NO_KEYS,
  picked = NO_PICKS,
  held: inputKeys = NO_KEYS,
  usage = null,
  above,
  label,
  onDropWaves,
  rootDrag,
}: BankKeysProps) {
  const scroll = useRef<HTMLDivElement | null>(null);
  const [held, setHeld] = useState<Record<string, number>>({});
  const range = program ? programKeys(program) : null;
  const velocities = program ? splitsVelocities(program) : false;

  // Key navigated by Left/Right arrows. Resets to the midpoint of the new
  // program's key range when switching programs.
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

  // Release held notes when the program changes.
  useEffect(
    () => () => {
      audition.allOff();
      setHeld({});
    },
    [program?.number, audition],
  );

  function press(id: string, key: number) {
    if (!program || held[id] !== undefined) {
      return;
    }

    setHeld(current => ({ ...current, [id]: key }));
    audition.press(id, program.number, key, velocity);
  }
  function release(id: string) {
    audition.release(id);
    setHeld(current => {
      if (current[id] === undefined) {
        return current;
      }

      const next = { ...current };
      delete next[id];
      return next;
    });
  }

  // keyActions keeps one identity across renders for the memoized
  // PianoStrip. It reaches the latest handlers through this ref.
  const actions = useRef({ press, release, setCursor });
  actions.current = { press, release, setCursor };
  const keyActions = useMemo<KeyActions>(
    () => ({
      press: (id, key) => actions.current.press(id, key),
      release: id => actions.current.release(id),
      focus: key => actions.current.setCursor(key),
    }),
    [],
  );

  function move(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }

    if (event.key === "Escape") {
      audition.allOff();
      setHeld({});
      return;
    }
    if (!(event.target instanceof HTMLElement) || event.target.dataset.key === undefined) {
      return;
    }

    const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (!step) {
      return;
    }

    event.preventDefault();
    const next = Math.max(0, Math.min(KEYS - 1, cursor + step));
    setCursor(next);
    scroll.current?.querySelector<HTMLElement>(`[data-key="${next}"]`)?.focus();
  }

  // Convert the pointer's client position to the scrolled key coordinates.
  const contentX = (clientX: number) => {
    const element = scroll.current;
    return element ? clientX - element.getBoundingClientRect().left + element.scrollLeft : 0;
  };
  function hovered(event: ReactPointerEvent) {
    const onKey = (event.target as HTMLElement).closest<HTMLElement>("[data-key]");
    const key = onKey ? Number(onKey.dataset.key) : keyAt(contentX(event.clientX), white);
    if (key !== hover) {
      setHover(key);
    }
  }

  /**
   * Where files dropped at point would go: the region under point, or else
   * the key there. null when point isn't over the keys or the map.
   */
  function dropAt(point: FilePoint): WaveDrop | null {
    const element = scroll.current;
    if (!program || !element) {
      return null;
    }

    const under = document.elementFromPoint(point.x, point.y);
    if (!under || !element.contains(under)) {
      return null;
    }

    const zone = under.closest<HTMLElement>("[data-region]");
    if (zone) {
      return waveDrop(program, { region: Number(zone.dataset.region) }, picked);
    }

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
  const drop = useFileDrop<HTMLDivElement>(
    (paths, point) => {
      const target = dropAt(point);
      if (target) {
        onDropWaves?.(paths, target);
      }
    },
    { extensions: audioExtensions(), disabled: !onDropWaves || !program },
  );
  const aimed = drop.over && drop.point ? dropAt(drop.point) : null;

  // Until the dragged files are known to be audio files, the status doesn't
  // say where they'd play. It says "Drop to import" instead.
  const dropTarget = drop.certain ? aimed : null;
  const unsure = aimed !== null && !drop.certain;
  const dropRef = drop.ref;
  const scrollRef = useCallback(
    (element: HTMLDivElement | null) => {
      scroll.current = element;
      dropRef(element);
    },
    [dropRef],
  );

  const pointerKeys = Object.values(held);
  const pressedText = [...pointerKeys, ...inputKeys].sort((a, b) => a - b).join(",");
  const pressed = useMemo(() => new Set(pressedText ? pressedText.split(",").map(Number) : []), [pressedText]);
  const heldKey = pointerKeys.at(-1) ?? [...inputKeys].at(-1);
  const kind = program ? programKind(program) : null;
  const shownKey = heldKey ?? hover;
  const status = unsure
    ? "Drop to import"
    : dropTarget && program
      ? waveDropText(program, dropTarget)
      : shownKey !== null && shownKey !== undefined && program
        ? keyText(program, shownKey, velocity, waves, usage)
        : label
          ? ""
          : range
            ? `${kind?.label ?? "Plays"} ${keySpan(range)}`
            : SELECT_PROGRAM;

  const dropText = JSON.stringify(dropTarget);

  // The map above the keys doesn't re-render on hover. dropText compares the
  // drop target by value.
  const aboveShown = useMemo(() => above?.({ white, drop: dropTarget }), [above, white, dropText]);
  const kitKey = dropTarget?.kind === "kit" ? dropTarget.key : null;
  const column = (key: number) => ({
    left: keyEdge(key, white),
    width: keyEdge(key + 1, white) - keyEdge(key, white),
  });

  return (
    <div className={styles.keys} role="group" aria-label="Bank keys">
      <div className={styles.keysControls}>
        {label}
        {velocities && (
          <label className={styles.keysVelocity} title={KEYS_VELOCITY_TITLE}>
            <span>Velocity</span>
            <input
              type="range"
              min={1}
              max={MAX_VELOCITY}
              value={velocity}
              aria-label="Velocity the keys play"
              onChange={event => onVelocity(Number(event.target.value))}
            />
            <span className={styles.keysValue}>{velocity}</span>
          </label>
        )}
        <span
          className={styles.keysNow}
          aria-live={heldKey === undefined && !aimed ? "off" : "polite"}
          data-drop={aimed ? "" : undefined}
        >
          {status}
        </span>
        <span className={styles.zoom} role="group" aria-label="Zoom">
          <button
            type="button"
            className={styles.zoomButton}
            aria-label="Zoom out"
            title="Zoom out"
            disabled={white <= clampWhite(0, zoom.width) + 0.01}
            onClick={() => zoom.zoomTo(white / ZOOM_STEP)}
          >
            <MinusIcon />
          </button>
          <button
            type="button"
            className={styles.fit}
            aria-pressed={zoom.fitted}
            disabled={!program}
            onClick={zoom.fit}
          >
            Fit
          </button>
          <button
            type="button"
            className={styles.zoomButton}
            aria-label="Zoom in"
            title={zoomInTitle()}
            disabled={white >= MAX_WHITE}
            onClick={() => zoom.zoomTo(white * ZOOM_STEP)}
          >
            <PlusIcon />
          </button>
        </span>
      </div>
      <KeysOverview scroll={scroll} program={program} white={white} width={zoom.width} />
      <div
        ref={scrollRef}
        className={styles.keysScroll}
        data-keys-scroll=""
        onKeyDown={move}
        data-drop={drop.over || undefined}
        onPointerMove={hovered}
        onPointerLeave={() => setHover(null)}
      >
        {above && (
          <div className={styles.above} style={{ width: PIANO_KEYS.width * white }}>
            {aboveShown}
            {hover !== null && !dropTarget && (
              <i className={styles.hoverColumn} style={column(hover)} aria-hidden="true" />
            )}
            {kitKey !== null && (
              <i
                className={styles.kitColumn}
                style={{
                  left: keyEdge(kitKey, white),
                  right: 0,
                }}
                aria-hidden="true"
              />
            )}
          </div>
        )}
        <PianoStrip
          program={program}
          white={white}
          selected={selected}
          pressed={pressed}
          cursor={cursor}
          velocity={velocity}
          waves={waves}
          usage={usage}
          kitKey={kitKey}
          actions={keyActions}
          rootDrag={rootDrag}
        />
      </div>
      {error && (
        <p className={styles.keysError} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
