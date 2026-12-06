import { type CSSProperties, useCallback, useEffect, useRef, useState } from "react";
import type { BankProgram, BankRegion, BankStores, BankWave } from "../../../shared/banks";
import { audioExtensions } from "../../core/audioFiles";
import { useFileDrop } from "../../core/drops/fileDrops";
import { count } from "../../core/wording/words";
import buttons from "../../ui/Button.module.css";
import { LoopIcon } from "../../ui/icons";
import styles from "./BankRegionList.module.css";
import type { MapTarget } from "./bankMapMenu";
import { type Picking, picking, tabRegion, takeRegionKeys } from "./bankMapModel";
import { FULL } from "./bankRegionFields";
import { formatPan, formatTune, waveDetail, waveLabel } from "./bankRegionWords";
import {
  KEYS,
  keySpan,
  nextKey,
  noteName,
  splitsVelocities,
  velocitySpan,
  type WaveDrop,
  waveDrop,
} from "./banksModel";
import { ADD_KEYS_TITLE, NEVER_PLAYED, timesPlayed } from "./banksWords";
import { type ProgramUsage, regionUnused } from "./bankUsageModel";
import type { RegionTool, RegionToolId } from "./regionToolsModel";

const SMALL = `${buttons.button} ${buttons.sm}`;
const TOOL_NAMES: Record<RegionToolId, string> = { add: "Add region", split: "Split", remove: "Delete" };

// The table's columns, with Velocity for a program split by velocity.
const COLUMNS = "76px minmax(130px, 1.5fr) 72px 84px minmax(80px, 0.7fr)";
const COLUMNS_WITH_VELOCITY = "76px 64px minmax(130px, 1.5fr) 72px 84px minmax(80px, 0.7fr)";

/**
 * The program's regions as a table under the keys, a row per region. The
 * table takes the stage's remaining height and scrolls by itself. It shows
 * for every program, so the stage keeps its layout from a single wave to a
 * drum kit.
 *
 * Space plays the focused row. Audio files dropped on a row replace its wave,
 * and files dropped past the rows add keys.
 *
 * The bar over the table holds the buttons that change the regions. Leave
 * out tools while the bank can't be changed. The bar then has no buttons.
 */
export function BankRegionList({
  program,
  stores,
  waves,
  picked,
  onPick,
  onRemove,
  usage,
  onPlay,
  onDropWaves,
  onMenu,
  tools,
}: {
  program: BankProgram;

  /** The settings the program stores. They decide the Mix column. */
  stores: BankStores;
  waves: ReadonlyMap<number, BankWave>;
  picked: readonly number[];
  onPick(index: number, how: Picking): void;

  /**
   * Called on Delete to remove the picked regions. Leave it out while the
   * bank can't be changed.
   */
  onRemove?: () => void;
  usage: ProgramUsage | null;
  onPlay?(index: number | null): void;

  /**
   * Called with the audio files dropped on a row, or dropped past the rows
   * to add keys. Leave it out while the bank can't be changed.
   */
  onDropWaves?(paths: string[], drop: WaveDrop): void;

  /**
   * Called on a right-click on a row. Its split goes in the middle of the
   * row's keys.
   */
  onMenu?(target: MapTarget): void;

  tools?: RegionBarActions;
}) {
  const list = useRef<HTMLDivElement | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const velocities = splitsVelocities(program);
  const tab = tabRegion(program, focused, picked);
  const dropAt = (x: number, y: number): WaveDrop | null => {
    const row = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-region]");
    if (row && list.current?.contains(row)) {
      return waveDrop(program, { region: Number(row.dataset.region) }, picked);
    }

    // Past the rows, the files go on new keys above the program's highest.
    const high = Math.max(...program.regions.map(region => region.keys[1]));
    return high < KEYS - 1 ? { kind: "kit", key: nextKey(program) } : null;
  };
  const drop = useFileDrop<HTMLDivElement>(
    (paths, point) => {
      const target = dropAt(point.x, point.y);
      if (target) {
        onDropWaves?.(paths, target);
      }
    },
    { extensions: audioExtensions(), disabled: !onDropWaves },
  );
  const target = drop.over && drop.certain && drop.point ? dropAt(drop.point.x, drop.point.y) : null;
  const dropRef = drop.ref;
  const listRef = useCallback(
    (element: HTMLDivElement | null) => {
      list.current = element;
      dropRef(element);
    },
    [dropRef],
  );

  // Keep the first picked row in view, like after a pick on the map.
  const first = picked[0];
  useEffect(() => {
    if (first !== undefined) {
      list.current?.querySelector(`[data-region="${first}"]`)?.scrollIntoView({ block: "nearest" });
    }
  }, [first, program.number]);

  const columns = { "--region-columns": velocities ? COLUMNS_WITH_VELOCITY : COLUMNS } as CSSProperties;

  return (
    <section className={styles.section} aria-label="Regions" style={columns}>
      <div className={styles.bar}>
        <span className={styles.title}>
          Regions<span className={styles.count}>{program.regions.length}</span>
        </span>
        {tools && <RegionBarTools {...tools} />}
      </div>
      <div
        ref={listRef}
        className={styles.table}
        data-drop={drop.over || undefined}
        data-drop-end={target?.kind === "kit" || undefined}
        onKeyDown={event =>
          takeRegionKeys(event, program, focused ?? tab, onPick, list.current, {
            onPlay,
            onRemove,
            picked,
            list: true,
          })
        }
        onKeyUp={event => {
          if (event.key === " ") {
            event.preventDefault();
            onPlay?.(null);
          }
        }}
        onContextMenu={event => {
          const row = (event.target as HTMLElement).closest<HTMLElement>("[data-region]");
          const index = row ? Number(row.dataset.region) : null;
          const region = index === null ? undefined : program.regions[index];
          if (!onMenu || index === null || !region) {
            return;
          }

          event.preventDefault();
          const key = Math.round((region.keys[0] + region.keys[1] + 1) / 2);
          onMenu({ region: index, key, x: event.clientX, y: event.clientY });
        }}
      >
        <div className={styles.columns} aria-hidden="true">
          <span>Keys</span>
          {velocities && <span>Velocity</span>}
          <span>Wave</span>
          <span>Root</span>
          <span>Mix</span>
          <span className={styles.end}>Used</span>
        </div>
        <div role="listbox" aria-label="Regions" aria-multiselectable="true">
          {program.regions.map((region, index) => (
            <button
              key={index}
              type="button"
              role="option"
              aria-selected={picked.includes(index)}
              className={styles.regionRow}
              data-region={index}
              tabIndex={index === tab ? 0 : -1}
              data-unused={regionUnused(usage, index) || undefined}
              data-drop={(target?.kind === "regions" && target.regions.includes(index)) || undefined}
              onFocus={() => setFocused(index)}
              onBlur={() => onPlay?.(null)}
              onClick={event => onPick(index, picking(event))}
            >
              <RegionCells
                region={region}
                wave={waves.get(region.wave)}
                stores={stores}
                velocities={velocities}
                notes={usage?.regionNotes[index] ?? 0}
                unused={regionUnused(usage, index)}
              />
            </button>
          ))}
        </div>
        {!program.regions.length && <p className={styles.empty}>No regions</p>}
      </div>
    </section>
  );
}

/** What the buttons of the Regions bar do. */
export interface RegionBarActions {
  /** Add region, Split and Delete as they stand for the picked regions. */
  list: readonly RegionTool[];

  /** Run one of those buttons. Only called for a button that can run. */
  onRun(tool: RegionTool): void;

  /** Ask for audio files and add them as one key each. */
  onAddKeys(): void;
}

// The bar's buttons: the two that add, then Split and Delete. A button that
// can't run stays in place, and its tooltip says why.
function RegionBarTools({ list, onRun, onAddKeys }: RegionBarActions) {
  const button = (tool: RegionTool) => (
    <button
      key={tool.id}
      type="button"
      className={SMALL}
      title={tool.hint}
      disabled={!tool.change}
      onClick={() => onRun(tool)}
    >
      {TOOL_NAMES[tool.id]}
    </button>
  );

  return (
    <div className={styles.tools} role="group" aria-label="Region actions">
      {list.filter(tool => tool.id === "add").map(button)}
      <button type="button" className={SMALL} title={ADD_KEYS_TITLE} onClick={onAddKeys}>
        Add keys…
      </button>
      {list.filter(tool => tool.id !== "add").map(button)}
    </div>
  );
}

// A region's cells in the table's columns. Mix shows the pan and the volume
// only where the program stores them.
function RegionCells({
  region,
  wave,
  stores,
  velocities,
  notes,
  unused,
}: {
  region: BankRegion;
  wave: BankWave | undefined;
  stores: BankStores;
  velocities: boolean;
  notes: number;
  unused: boolean;
}) {
  const tune = stores.tune ? formatTune(region.tune) : null;
  const pan = stores.pan === false ? null : (formatPan(region.pan) ?? "Center");
  const volume = stores.volume && region.volume !== FULL ? `${Math.round((region.volume / FULL) * 100)}%` : null;
  const mix = [pan, volume].filter(Boolean).join(", ");

  return (
    <>
      <span className={styles.number}>{keySpan(region.keys)}</span>
      {velocities && <span className={styles.number}>{velocitySpan(region.velocities) ?? "All"}</span>}
      <span className={styles.wave} title={waveDetail(wave)}>
        <span className={styles.waveName}>{waveLabel(wave, region.wave)}</span>
        {wave?.loops === true && <LoopIcon />}
      </span>
      <span className={styles.number}>
        {noteName(region.rootKey)}
        {tune && <span className={styles.muted}> {tune}</span>}
      </span>
      <span className={styles.muted}>{mix || "–"}</span>
      <span
        className={`${styles.number} ${styles.end}`}
        title={notes ? timesPlayed(notes) : unused ? NEVER_PLAYED : undefined}
      >
        {region.ignoresNoteOff && <span className={styles.muted}>Plays out </span>}
        {notes ? count(notes) : <span className={styles.muted}>–</span>}
      </span>
    </>
  );
}
