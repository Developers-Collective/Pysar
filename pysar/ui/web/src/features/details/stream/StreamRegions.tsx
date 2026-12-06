import { type KeyboardEvent, type PointerEvent, useRef, useState } from "react";
import { edgeName, edgeTitle } from "../detailsWords";
import {
  at,
  bands,
  boundaryLimits,
  type Region,
  regionHint,
  SNAP_PIXELS,
  snapped,
  snapTargets,
  touching,
} from "./regionModel";
import styles from "./StreamRegions.module.css";
import { type Draft, handles, type RegionEditor } from "./useRegionEditor";

/**
 * The region timeline under the waveform. Each region is a numbered band.
 * The edges of the bands move by dragging or with the arrow keys.
 */
export function RegionTimeline({ editor }: { editor: RegionEditor }) {
  const { regions, audio, selected, playhead } = editor;
  const [draft, setDraft] = useState<Draft | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const items = regions.items;
  if (!items.length) {
    return null;
  }

  const samples = audio.samples;
  const rate = audio.sampleRate;
  const shown = draft ? moved(items, draft, regions.touchGap) : items;
  const movable = !editor.readOnly && !editor.busy;

  function sampleAt(clientX: number): number {
    const box = strip.current!.getBoundingClientRect();
    return box.width > 0 ? ((clientX - box.left) / box.width) * samples : 0;
  }
  function place(index: number, edge: "start" | "end", sample: number, tolerance: number): Draft {
    const limits = boundaryLimits(items, index, edge, samples, regions.touchGap);
    const found = snapped(sample, snapTargets(items, index, playhead), tolerance, limits);
    return { index, edge, sample: found.sample, snapped: found.snapped };
  }
  function commit(next: Draft | null) {
    setDraft(null);
    if (!next) {
      return;
    }

    const region = items[next.index]!;
    if (next.sample !== (next.edge === "start" ? region.start : region.end)) {
      editor.edit({ kind: "move", index: next.index, edge: next.edge, sample: next.sample });
    }
  }
  function onKey(event: KeyboardEvent<HTMLSpanElement>, index: number, edge: "start" | "end", sample: number) {
    const current = draft && draft.index === index && draft.edge === edge ? draft.sample : sample;

    // Move by a hundredth of a second. Shift moves by one second. Alt moves by
    // one sample.
    const step = event.altKey ? 1 : event.shiftKey ? rate : Math.round(rate / 100);
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      setDraft(place(index, edge, current + (event.key === "ArrowLeft" ? -step : step), 0));
    } else if (event.key === "Enter" && draft) {
      event.preventDefault();
      commit(draft);
    } else if (event.key === "Escape" && draft) {
      event.preventDefault();
      event.stopPropagation();
      setDraft(null);
    }
  }

  const tolerance = (width: number) => (width > 0 ? (SNAP_PIXELS / width) * samples : 0);
  return (
    <div
      ref={strip}
      className={styles.timeline}
      data-dragging={draft ? true : undefined}
      role="group"
      aria-label="Regions"
    >
      {bands(shown, samples).map(band => (
        <button
          key={band.index}
          type="button"
          className={styles.band}
          data-odd={band.odd || undefined}
          data-selected={selected === band.index || undefined}
          style={{
            left: `${band.left * 100}%`,
            width: `${band.width * 100}%`,
          }}
          title={regionHint(band.region, band.index, rate)}
          aria-label={regionHint(band.region, band.index, rate)}
          onClick={() => editor.select(selected === band.index ? null : band.index)}
          onDoubleClick={() => editor.play(band.index, false)}
          onKeyDown={event => {
            if (event.key === "Enter") {
              event.preventDefault();
              editor.play(band.index, false);
            }
          }}
        >
          <span>{band.index}</span>
        </button>
      ))}
      {playhead !== null && samples > 0 && (
        <span
          className={styles.playhead}
          style={{
            left: `${(playhead / samples) * 100}%`,
          }}
          aria-hidden="true"
        />
      )}
      {handles(items, regions.touchGap).map(({ index, edge, sample }) => {
        const active = draft?.index === index && draft.edge === edge ? draft : null;
        const where = active ? active.sample : sample;
        const name = edgeName(index, edge);
        return (
          <span
            key={`${index}/${edge}`}
            className={styles.handle}
            role="slider"
            tabIndex={movable ? 0 : -1}
            aria-label={name}
            aria-disabled={!movable || undefined}
            aria-valuemin={0}
            aria-valuemax={samples}
            aria-valuenow={where}
            aria-valuetext={at(where, rate)}
            data-active={active ? true : undefined}
            data-snapped={active?.snapped || undefined}
            style={{ left: `${(where / samples) * 100}%` }}
            title={edgeTitle(name, at(where, rate), movable)}
            onPointerDown={event => {
              if (!movable || event.button !== 0) {
                return;
              }

              event.preventDefault();
              event.currentTarget.setPointerCapture(event.pointerId);
              setDraft(place(index, edge, sample, 0));
            }}
            onPointerMove={(event: PointerEvent<HTMLSpanElement>) => {
              if (!active || !event.currentTarget.hasPointerCapture(event.pointerId)) {
                return;
              }

              setDraft(place(index, edge, sampleAt(event.clientX), tolerance(strip.current!.clientWidth)));
            }}
            onPointerUp={event => {
              if (active && event.currentTarget.hasPointerCapture(event.pointerId)) {
                commit(active);
              }
            }}
            onPointerCancel={() => setDraft(null)}
            onKeyDown={event => {
              if (movable) {
                onKey(event, index, edge, sample);
              }
            }}
            onBlur={() => {
              if (active) {
                commit(active);
              }
            }}
          >
            {active && <span className={styles.handleTime}>{at(active.sample, rate)}</span>}
          </span>
        );
      })}
    </div>
  );
}

/**
 * The regions with draft's edge moved, for drawing a drag in progress. The
 * edge of a touching neighbor moves too and keeps its gap. pysar_core moves
 * the edges the same way.
 */
function moved(items: readonly Region[], draft: Draft, gap: number): Region[] {
  const next = items.map(region => ({ ...region }));
  const { index, edge, sample } = draft;
  const region = next[index]!;
  const before = next[index - 1];
  const after = next[index + 1];
  if (edge === "start") {
    if (before && touching(items, index - 1, gap)) {
      before.end = sample - (region.start - before.end);
    }
    region.start = sample;
  } else {
    if (after && touching(items, index, gap)) {
      after.start = sample + (after.start - region.end);
    }
    region.end = sample;
  }
  return next;
}
