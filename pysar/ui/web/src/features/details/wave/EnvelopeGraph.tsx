import { type CSSProperties, type PointerEvent, useMemo, useRef, useState } from "react";
import { mixedTitle, waveEnds } from "../fieldWords";
import styles from "./EnvelopeGraph.module.css";
import { type Envelope, formatMilliseconds, formatSustain } from "./envelope";
import { dragValue, grabbed } from "./envelopeDragModel";
import {
  type EnvelopePartName,
  envelopeTimes,
  type Frame,
  type GraphLayout,
  graphLayout,
  type Handle,
} from "./envelopeLayout";
import wave from "./WaveView.module.css";

// The viewBox in graph units. It has headroom above full volume and room below
// silence, so the lines at either edge show.
const TOP = -0.08;
const HEIGHT = 1.16;

// REACH is how many pixels around a handle grab it. SLOP is how far in pixels
// the pointer moves before a drag starts.
const REACH = 10;
const SLOP = 3;

// Handles closer than this in pixels count as one spot. grabbed() in
// envelopeDragModel.ts picks one of them.
const SAME_SPOT = 4;

// How many envelopes of other regions draw at most behind the edited one.
const VARIANTS_DRAWN = 12;

const NAMES: Record<EnvelopePartName, string> = {
  attack: "Attack",
  hold: "Hold",
  decay: "Decay",
  sustain: "Sustain",
  release: "Release",
};

interface Drag {
  pointer: number;
  x: number;
  y: number;
  candidates: Handle[];
  layout: GraphLayout;
  part: EnvelopePartName | null;
}

/** Envelope values and the controls used to edit its graph. */
export interface EnvelopeGraphProps {
  envelope: Envelope;

  /** Game milliseconds per envelope millisecond. */
  clock: number;

  /** Wave end in milliseconds. null means the wave loops. */
  end: number | null;

  /** Other selected regions' envelopes, drawn faintly when they differ. */
  variants?: readonly Envelope[];

  /** Parts with a handle. The others can't be changed here. */
  editable: ReadonlySet<EnvelopePartName>;

  /** Parts the picked regions don't share. A drag sets them on all. */
  mixed?: ReadonlySet<EnvelopePartName>;
  disabled?: boolean;
  label: string;
  onChange(part: EnvelopePartName, value: number): void;

  /** Reset a part when its handle is double-clicked. */
  onReset?(part: EnvelopePartName): void;
}

/** Show the envelope's level over time with handles for editing each part. */
export function EnvelopeGraph({
  envelope,
  clock,
  end,
  variants,
  editable,
  mixed,
  disabled,
  label,
  onChange,
  onReset,
}: EnvelopeGraphProps) {
  const svg = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const times = useMemo(() => envelopeTimes(envelope, clock), [envelope, clock]);
  const frame: Frame | undefined = drag?.part ? drag.layout.frame : undefined;
  const layout = useMemo(() => graphLayout(times, end, frame), [times, end, frame]);
  const ghosts = useMemo(
    () =>
      distinct(variants ?? [], envelope)
        .slice(0, VARIANTS_DRAWN)
        .map(each => graphLayout(envelopeTimes(each, clock), end, layout.frame).outline),
    [variants, envelope, clock, end, layout.frame],
  );
  const handles = disabled ? [] : layout.handles.filter(each => editable.has(each.part));

  // Convert pointer coordinates to graph units.
  const place = (event: PointerEvent): { x: number; y: number } | null => {
    const box = svg.current?.getBoundingClientRect();
    if (!box || box.width <= 0 || box.height <= 0) {
      return null;
    }

    return { x: (event.clientX - box.left) / box.width, y: TOP + ((event.clientY - box.top) / box.height) * HEIGHT };
  };
  const pixels = (handle: Handle) => {
    const box = svg.current!.getBoundingClientRect();
    return { x: box.left + handle.x * box.width, y: box.top + ((handle.y - TOP) / HEIGHT) * box.height };
  };

  // Find handles within reach of the pointer, nearest first.
  const reached = (clientX: number, clientY: number) =>
    handles
      .map(handle => ({
        handle,
        distance: Math.hypot(pixels(handle).x - clientX, pixels(handle).y - clientY),
      }))
      .filter(each => each.distance <= REACH)
      .sort((a, b) => a.distance - b.distance);

  function down(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !handles.length || !svg.current) {
      return;
    }

    const near = reached(event.clientX, event.clientY);
    if (!near.length) {
      return;
    }

    const nearest = pixels(near[0]!.handle);
    const candidates = near
      .filter(each => Math.hypot(pixels(each.handle).x - nearest.x, pixels(each.handle).y - nearest.y) <= SAME_SPOT)
      .map(each => each.handle);
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ pointer: event.pointerId, x: event.clientX, y: event.clientY, candidates, layout, part: null });
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    if (!drag || event.pointerId !== drag.pointer) {
      return;
    }

    let part = drag.part;
    if (!part) {
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (Math.hypot(dx, dy) < SLOP) {
        return;
      }

      part = grabbed(drag.candidates, dx, dy)?.part ?? null;
      if (!part) {
        return;
      }

      setDrag({ ...drag, part });
    }
    const at = place(event);
    if (!at) {
      return;
    }

    const value = dragValue(part, drag.layout, envelope, clock, at.x, at.y);
    if (value !== envelope[part]) {
      onChange(part, value);
    }
  }

  const stop = () => setDrag(null);
  const grabbing = drag?.part ? layout.handles.find(each => each.part === drag.part) : undefined;

  return (
    <div
      className={styles.graph}
      data-dragging={drag?.part ?? undefined}
      data-disabled={disabled || undefined}
      data-ends={end !== null || undefined}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
      onDoubleClick={event => {
        // Pointer capture sends the clicks to the graph rather than the
        // handle.
        const hit = svg.current ? reached(event.clientX, event.clientY)[0] : undefined;
        if (hit) {
          onReset?.(hit.handle.part);
        }
      }}
    >
      <svg
        ref={svg}
        className={`${wave.sketch} ${styles.svg}`}
        viewBox={`0 ${TOP} 1 ${HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={label}
      >
        {/* -20 and -40 dB */}
        <path className={styles.grid} d="M0 0.3333H1M0 0.6667H1" />
        <path className={wave.area} d={layout.area} />
        {ghosts.map((outline, index) => (
          <path key={index} className={styles.variant} d={outline} />
        ))}
        {end === null ? (
          <path className={wave.stop} d={`M${layout.stop} 0V1`} />
        ) : (
          <path className={wave.end} d={`M${layout.stop} ${TOP}V1`} />
        )}
        {layout.ghost && <path className={wave.ghost} d={layout.ghost} />}
        {layout.strokes.map((each, index) => (
          <path key={index} className={wave.part} data-part={each.name} d={each.path} />
        ))}
      </svg>
      {handles.map(handle => (
        <span
          key={handle.part}
          className={styles.handle}
          data-part={handle.part}
          data-axis={handle.axis}
          data-mixed={mixed?.has(handle.part) || undefined}
          data-active={drag?.part === handle.part || undefined}
          style={spot(handle)}
          title={mixed?.has(handle.part) ? mixedTitle(NAMES[handle.part]) : NAMES[handle.part]}
        />
      ))}
      {grabbing && (
        <span className={styles.bubble} style={spot(grabbing)} data-below={grabbing.y < 0.5 || undefined}>
          {NAMES[grabbing.part]}{" "}
          {grabbing.part === "sustain" ? formatSustain(envelope.sustain) : formatMilliseconds(times[grabbing.part])}
        </span>
      )}
      {end !== null && (
        <span className={wave.ends} style={{ "--at": Math.min(1, layout.stop) } as CSSProperties}>
          {waveEnds(formatMilliseconds(end))}
        </span>
      )}
    </div>
  );
}

/** Position a handle over the graph in CSS coordinates. */
function spot(handle: Handle): CSSProperties {
  const x = Math.min(1, Math.max(0, handle.x));
  return { "--x": x, left: `${x * 100}%`, top: `${((handle.y - TOP) / HEIGHT) * 100}%` } as CSSProperties;
}

/** Return distinct variants, excluding the main envelope. */
function distinct(variants: readonly Envelope[], envelope: Envelope): Envelope[] {
  const seen = new Set([key(envelope)]);
  return variants.filter(each => {
    const id = key(each);
    if (seen.has(id)) {
      return false;
    }

    seen.add(id);
    return true;
  });
}

const key = (envelope: Envelope) =>
  `${envelope.attack}/${envelope.hold}/${envelope.decay}/${envelope.sustain}/${envelope.release}`;
