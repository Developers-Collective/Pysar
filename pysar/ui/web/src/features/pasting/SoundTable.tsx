// The paste sheet's table of sounds. Rows are rendered in batches as the table
// scrolls, so hundreds of sounds open quickly.
import {
  type Dispatch,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { PastePlan, PasteSoundPlan } from "../../../shared/pasting";
import styles from "../../ui/sheet/Sheet.module.css";
import { BulkBar } from "./BulkBar";
import { choiceProblems, chosenGroups, includedChoices, type SheetChoices } from "./pasteChoices";
import { playerPlays } from "./pastePlayers";
import { earlierNote } from "./pasteRetry";
import type { Earlier, Progress, SheetAction } from "./pasteSheetModel";
import { chosenOf } from "./pasteWords";
import { noSelection, type RowSelection, selectableRows, selectRow } from "./rowSelection";
import { type RowStatus, SoundRow } from "./SoundRow";
import table from "./SoundTable.module.css";
import { laysOutTracks } from "./streamLayout";

const ROWS_AT_ONCE = 80;

// Approximate row height, used to reserve space for rows not rendered yet.
const ROW_HEIGHT = 37;

// The loop note needs the tracks of each sequence that becomes a stream. The
// rows fetch those tracks up front only when at most this many sequences
// become streams. The host plays each sequence through to get its tracks. With
// more sequences, a row fetches the tracks when its track panel opens.
const PREFETCHED_TRACKS = 6;

/**
 * The per-sound table. Cmd/Ctrl-click and Shift-click select rows for the
 * BulkBar. Read-only while pasting, with finished rows ticked off.
 */
export function SoundTable({
  plan,
  choices,
  progress,
  earlier,
  openTracks,
  onToggleTracks,
  dispatch,
}: {
  plan: PastePlan;
  choices: SheetChoices;

  /** Set while pasting. */
  progress: Progress | null;
  earlier: Earlier | undefined;

  /** The IDs of the sounds whose track panels are open. */
  openTracks: ReadonlySet<number>;
  onToggleTracks(soundId: number): void;
  dispatch: Dispatch<SheetAction>;
}) {
  const [selection, setSelection] = useState<RowSelection>(noSelection);
  const [bulkNote, setBulkNote] = useState<string | null>(null);
  const [drawn, setDrawn] = useState(ROWS_AT_ONCE);
  const drawnRef = useRef(drawn);
  drawnRef.current = drawn;
  const scroller = useRef<HTMLDivElement>(null);
  const allBox = useRef<HTMLInputElement>(null);
  const editable = progress === null;
  const single = plan.sounds.length === 1;
  const order = useMemo(() => selectableRows(plan), [plan]);
  const orderRef = useRef(order);
  orderRef.current = order;
  const chosen = useMemo(() => includedChoices(plan, choices), [plan, choices]);
  const problems = useMemo(() => choiceProblems(plan, choices), [plan, choices]);

  // Position of each included sound in the paste order, for row status while
  // pasting.
  const places = useMemo(() => new Map(chosen.map(({ sound }, index) => [sound.soundId, index])), [chosen]);

  // Player menu items per type, shared by all rows of that type.
  const playerOptions = useMemo(() => {
    const made = new Map<string, ReactNode>();
    return (kind: string) => {
      let options = made.get(kind);
      if (options === undefined) {
        options = plan.players
          .filter(player => playerPlays(player, kind))
          .map(player => (
            <option key={player.index} value={player.index}>
              {player.name}
            </option>
          ));
        made.set(kind, options);
      }
      return options;
    };
  }, [plan.players]);

  // With no groups, sounds whose player's heap can't hold their files won't
  // load.
  const noGroups = useMemo(() => chosenGroups(plan, choices).length === 0, [plan, choices]);
  const selected = useMemo(() => new Set(order.filter(id => selection.ids.has(id))), [order, selection.ids]);
  const streamed = useMemo(() => chosen.filter(({ sound, choice }) => laysOutTracks(sound, choice)).length, [chosen]);
  const prefetch = streamed <= PREFETCHED_TRACKS;
  const panels = plan.sounds.some((sound, index) => {
    const choice = choices.sounds[index];
    return choice !== undefined && openTracks.has(sound.soundId) && laysOutTracks(sound, choice);
  });
  const bulk = editable && !single && selected.size > 1;
  const partly = chosen.length > 0 && chosen.length < order.length;

  // React has no prop for a checkbox's indeterminate state. The box exists
  // only when the table has more than one sound, so single is a dependency.
  useEffect(() => {
    if (allBox.current) {
      allBox.current.indeterminate = partly;
    }
  }, [partly, single]);

  // A new selection clears the bulk note. The note was about the old one.
  useEffect(() => setBulkNote(null), [selection]);

  const onRowClick = useCallback((event: ReactMouseEvent, soundId: number) => {
    if (event.target instanceof Element && event.target.closest("input, select, button, textarea, a")) {
      return;
    }

    // A text selection inside the row (an error message, say) isn't a row
    // click.
    if (
      document.getSelection()?.isCollapsed === false &&
      event.currentTarget.contains(document.getSelection()?.anchorNode ?? null)
    ) {
      return;
    }

    setSelection(old =>
      selectRow(orderRef.current, old, soundId, {
        toggle: event.metaKey || event.ctrlKey,
        range: event.shiftKey,
      }),
    );
  }, []);

  // Render more rows as the end comes into view.
  const total = plan.sounds.length;
  const drawMore = useCallback(() => {
    const element = scroller.current;
    const count = drawnRef.current;
    if (!element || count >= total) {
      return;
    }

    // Distance from the viewport bottom to the last rendered row, excluding
    // the reserved space.
    const below = element.scrollHeight - (total - count) * ROW_HEIGHT - (element.scrollTop + element.clientHeight);
    if (below > 240) {
      return;
    }

    const next = Math.min(total, count + Math.max(ROWS_AT_ONCE, Math.ceil((240 - below) / ROW_HEIGHT) + 20));
    drawnRef.current = next;
    setDrawn(next);
  }, [total]);

  // Keep the row being pasted in view.
  const activeIndex =
    progress && progress.done < chosen.length
      ? plan.sounds.indexOf(chosen[progress.done]?.sound as PasteSoundPlan)
      : -1;
  useEffect(() => {
    if (activeIndex < 0) {
      return;
    }

    if (activeIndex >= drawn) {
      setDrawn(Math.min(total, activeIndex + ROWS_AT_ONCE));
      return;
    }
    scroller.current?.querySelector<HTMLElement>('tr[data-status="active"]')?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex, drawn, total]);

  const rows = plan.sounds.slice(0, drawn);
  const statusOf = (sound: PasteSoundPlan): RowStatus | undefined => {
    if (!progress) {
      return undefined;
    }

    const at = places.get(sound.soundId);
    if (at === undefined) {
      return "out";
    }

    return at < progress.done ? "done" : at === progress.done ? "active" : "waiting";
  };

  return (
    <section className={`${styles.list} ${table.sounds}`} aria-label="Sounds" data-single={single || undefined}>
      {bulk && (
        <BulkBar
          plan={plan}
          choices={choices}
          ids={selected}
          note={bulkNote}
          onNote={setBulkNote}
          onClear={() => setSelection(noSelection)}
          dispatch={dispatch}
        />
      )}
      <div ref={scroller} className={table.tableScroll} data-panels={panels || undefined} onScroll={drawMore}>
        <table className={table.table}>
          <colgroup>
            {!single && <col className={table.includeColumn} />}
            <col />
            <col className={table.typeColumn} />
            <col className={table.playerColumn} />
          </colgroup>
          <thead>
            <tr>
              {!single && (
                <th className={table.includeCell}>
                  <input
                    ref={allBox}
                    type="checkbox"
                    className={styles.box}
                    aria-label="Include every sound"
                    checked={order.length > 0 && chosen.length === order.length}
                    disabled={!editable || order.length === 0}
                    onChange={event => dispatch({ type: "include", sounds: order, include: event.target.checked })}
                  />
                </th>
              )}
              <th>
                {single ? (
                  "Sound"
                ) : (
                  <>
                    Sounds <span className={table.headCount}>{chosenOf(chosen.length, order.length)}</span>
                  </>
                )}
              </th>
              <th>Type</th>
              <th>Player</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((sound, index) => {
              const choice = choices.sounds[index];
              if (!choice) {
                return null;
              }

              return (
                <SoundRow
                  key={sound.soundId}
                  plan={plan}
                  sound={sound}
                  choice={choice}
                  single={single}
                  editable={editable}
                  selected={!single && editable && selected.has(sound.soundId)}
                  problem={problems.get(sound.soundId) ?? null}
                  noGroups={noGroups}
                  earlier={earlierNote(earlier, sound, choice)}
                  status={statusOf(sound)}
                  playerOptions={playerOptions(choice.kind)}
                  tracksOpen={openTracks.has(sound.soundId)}
                  prefetchTracks={prefetch}
                  onToggleTracks={onToggleTracks}
                  onRowClick={onRowClick}
                  dispatch={dispatch}
                />
              );
            })}
            {drawn < total && (
              <tr
                className={table.notDrawn}
                aria-hidden="true"
                style={{
                  height: `${(total - drawn) * ROW_HEIGHT}px`,
                }}
              >
                <td colSpan={single ? 3 : 4} />
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
