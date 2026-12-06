import {
  type CSSProperties,
  memo,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { BankProgram, BankWave } from "../../../shared/banks";
import { keyEdge, keyLabel, PIANO_KEYS } from "./bankKeysModel";
import { keyRegionMap, keyRegions, noteName } from "./banksModel";
import { playLabel, ROOT_DRAG_HINT } from "./banksWords";
import { keyText, type ProgramUsage, usageLevel } from "./bankUsageModel";
import styles from "./PianoStrip.module.css";
import type { KeyActions } from "./useBankAudition";

/** Selected region's root key and a handler for moving it. */
export interface RootDrag {
  key: number;
  onDrop(key: number): void;
}

/**
 * The 128 keys that play the program. The keys are a memoized component of
 * their own, so hovering over BankKeys doesn't redraw them.
 */
export const PianoStrip = memo(function PianoStrip({
  program,
  white,
  selected,
  pressed,
  cursor,
  velocity,
  waves,
  usage,
  kitKey,
  actions,
  rootDrag,
}: {
  program: BankProgram | null;
  white: number;
  selected: ReadonlySet<number>;
  pressed: ReadonlySet<number>;
  cursor: number;
  velocity: number;
  waves: ReadonlyMap<number, BankWave>;
  usage: ProgramUsage | null;
  kitKey: number | null;
  actions: KeyActions;

  /**
   * The picked region's root key and where a drag of it goes, like
   * Kontakt's. Only the dot on the key drags. The rest of the key plays its
   * note like any other key. Leave it out while no single region is picked
   * or the bank can't be changed.
   */
  rootDrag?: RootDrag;
}) {
  // The key under the pointer while the root key is dragged.
  const [rootTo, setRootTo] = useState<number | null>(null);
  const places = useMemo(() => keyRegionMap(program), [program]);
  const roots = useMemo(() => new Set(program?.regions.map(region => region.rootKey) ?? []), [program]);
  const titles = useMemo(
    () =>
      PIANO_KEYS.keys.map(({ key }) =>
        keyText(program, key, velocity, waves, usage).replace(/^\S+/, name => `${name} (${key})`),
      ),
    [program, velocity, waves, usage],
  );

  // A pointer's note stops when it slides off its key. The key holds pointer
  // capture. Check what's under the pointer instead.
  function leave(event: ReactPointerEvent<HTMLButtonElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
      return;
    }

    const under = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-key]");
    if (rootTo !== null) {
      if (under) {
        setRootTo(Number(under.dataset.key));
      }
      return;
    }
    if (under !== event.currentTarget) {
      actions.release(`pointer-${event.pointerId}`);
    }
  }
  return (
    <div
      className={styles.piano}
      style={{ width: PIANO_KEYS.width * white, "--white": `${white}px` } as CSSProperties}
      data-zoomed={white >= 22 || undefined}
    >
      {PIANO_KEYS.keys.map(({ key, black, left, width }) => {
        const place = places[key] ?? -1;
        const starts = place >= 0 && places[key - 1] !== place;
        const use = usage?.keys.get(key);
        const level = use ? usageLevel(use.notes, usage!.most) : 0;
        const name = keyLabel(key, white);
        return (
          <button
            key={key}
            type="button"
            className={black ? styles.blackKey : styles.whiteKey}
            data-key={key}
            data-plays={place >= 0 || undefined}
            data-shade={place >= 0 ? place % 2 : undefined}
            data-starts={starts || undefined}
            data-root={roots.has(key) || undefined}
            data-root-picked={rootDrag?.key === key || undefined}
            data-root-to={rootTo === key || undefined}
            data-selected={selected.has(key) || undefined}
            data-used={level ? "" : undefined}
            data-drop={kitKey === key || undefined}
            aria-pressed={pressed.has(key)}
            aria-label={playLabel(noteName(key))}
            title={rootDrag?.key === key ? `${titles[key]}\n${ROOT_DRAG_HINT}` : titles[key]}
            tabIndex={key === cursor ? 0 : -1}
            disabled={!program}
            style={{ left: left * white, width: width * white, "--use": level } as CSSProperties}
            onFocus={() => actions.focus(key)}
            onPointerDown={event => {
              if (event.button !== 0) {
                return;
              }

              event.preventDefault();
              event.currentTarget.focus({ preventScroll: true });
              event.currentTarget.setPointerCapture(event.pointerId);
              if (event.target instanceof HTMLElement && event.target.dataset.rootHandle !== undefined) {
                setRootTo(key);
              } else {
                actions.press(`pointer-${event.pointerId}`, key);
              }
            }}
            onPointerUp={event => {
              if (rootTo !== null) {
                if (rootTo !== rootDrag?.key) {
                  rootDrag?.onDrop(rootTo);
                }
                setRootTo(null);
              }
              actions.release(`pointer-${event.pointerId}`);
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                event.currentTarget.releasePointerCapture(event.pointerId);
              }
            }}
            onPointerMove={leave}
            onPointerCancel={event => {
              setRootTo(null);
              actions.release(`pointer-${event.pointerId}`);
            }}
            onLostPointerCapture={event => actions.release(`pointer-${event.pointerId}`)}
            onKeyDown={event => {
              if ((event.key === " " || event.key === "Enter") && !event.repeat) {
                event.preventDefault();
                actions.press(`key-${key}`, key);
              }
            }}
            onKeyUp={event => {
              if (event.key === " " || event.key === "Enter") {
                actions.release(`key-${key}`);
              }
            }}
            onBlur={() => actions.release(`key-${key}`)}
          >
            {name && <span>{name}</span>}
            {rootDrag?.key === key && <i className={styles.rootHandle} data-root-handle="" aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );
});

/**
 * A small view of the whole keyboard that marks the part in view. It shows
 * only while the keys are zoomed in. A click or a drag on it pans the keys.
 */
export function KeysOverview({
  scroll,
  program,
  white,
  width,
}: {
  scroll: RefObject<HTMLDivElement | null>;
  program: BankProgram | null;
  white: number;
  width: number;
}) {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    const element = scroll.current;
    if (!element) {
      return;
    }

    const update = () => setLeft(element.scrollLeft);
    update();
    element.addEventListener("scroll", update, { passive: true });
    return () => element.removeEventListener("scroll", update);
  }, [scroll]);
  const ranges = useMemo(() => (program ? keyRegions(program) : []), [program]);
  const total = PIANO_KEYS.width * white;
  if (!width || total <= width + 1) {
    return null;
  }

  const size = width / total;
  const percent = (key: number) => `${(keyEdge(key, 1) / PIANO_KEYS.width) * 100}%`;
  const pan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (scroll.current) {
      scroll.current.scrollLeft = ((event.clientX - box.left) / box.width - size / 2) * total;
    }
  };
  return (
    <div
      className={styles.overview}
      aria-hidden="true"
      onPointerDown={event => {
        if (event.button !== 0) {
          return;
        }

        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        pan(event);
      }}
      onPointerMove={event => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          pan(event);
        }
      }}
    >
      {ranges.map((range, place) => (
        <i
          key={place}
          data-shade={place % 2}
          style={{
            left: percent(range.keys[0]),
            width: `calc(${percent(range.keys[1] + 1)} - ${percent(range.keys[0])})`,
          }}
        />
      ))}
      <span style={{ left: `${Math.min(1 - size, left / total) * 100}%`, width: `${size * 100}%` }} />
    </div>
  );
}
