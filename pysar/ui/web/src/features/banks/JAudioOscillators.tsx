import type { JAudioInstrument, JAudioOscillator, JAudioPoint, JAudioTable } from "../../../shared/banks";
import {
  CURVE_TITLE,
  curveMode,
  OSCILLATOR_HINTS,
  oscillatorLabel,
  pointCurve,
  pointLevel,
  pointTime,
  RELEASE_TITLE,
  removeOscillator,
  removePoint,
  tableEnd,
} from "./banksWords";
import { Choice, clamp, floatOf, NumberField, plain } from "./JAudioFields";
import styles from "./JAudioInstrument.module.css";
import {
  FULL,
  HOLD,
  LOOP,
  levelText,
  levelValue,
  oscillatorKind,
  PITCH,
  STOP,
  TARGETS,
  tickMilliseconds,
  timeText,
  timeTicks,
} from "./jaudioModel";
import { PopupSelect } from "./PopupSelect";

export const CURVES = ["Linear", "Square", "Square root", "Sample cell"];
const CURVE_CHOICES = CURVES.map((name, mode) => [mode, name] as const);
const ENDINGS = [
  ["hold", "Hold"],
  ["stop", "Stop"],
  ["loop", "Loop"],
] as const;
const RELEASES = [
  ["own", "Its own table"],
  ["continues", "The attack goes on"],
  ["none", "Cuts off"],
] as const;

// A curve that Pysar has no name for stays among the choices, like "Mode 5".
const curveChoices = (mode: number) =>
  mode < CURVES.length ? CURVE_CHOICES : [[mode, curveMode(mode)] as const, ...CURVE_CHOICES];

// The release can let the attack go on only when the oscillator has an
// attack. It can cut off where the bank allows that, or when it cuts off
// already.
const releaseChoices = (hasAttack: boolean, mayCut: boolean) =>
  RELEASES.filter(([each]) => (each === "continues" ? hasAttack : each === "none" ? mayCut : true));

// How long after the last point an added point comes.
export const NEW_POINT_MS = 100;

export const MAX_POINTS = 64;

export const targetOptions = TARGETS.map((name, index) => [index, name] as const);

/**
 * The editor of an oscillator's table: its points and how it ends. Times show
 * in ms at the oscillator's rate. Levels show in percent.
 */
export function TableEditor({
  label,
  table,
  rate,
  onChange,
  disabled,
}: {
  label: string;
  table: JAudioTable;
  rate: number;
  onChange(table: JAudioTable): void;
  disabled?: boolean;
}) {
  const perTick = tickMilliseconds(rate);
  const points = table.points;
  const setPoint = (index: number, point: Partial<JAudioPoint>) =>
    onChange({ ...table, points: points.map((each, at) => (at === index ? { ...each, ...point } : each)) });
  const remove = (index: number) => {
    const next = points.filter((_, at) => at !== index);

    // A loop's end value is the index of the point that the loop goes back
    // to. That index moves with the points.
    const end =
      table.end.mode === LOOP
        ? {
            ...table.end,
            value: clamp(
              table.end.value > index ? table.end.value - 1 : table.end.value,
              0,
              Math.max(0, next.length - 1),
            ),
          }
        : table.end;
    onChange({ points: next, end: next.length || end.mode !== LOOP ? end : { mode: HOLD, time: 0, value: 0 } });
  };
  const add = () => {
    const last = points.at(-1);

    // A table that doesn't run counts in ticks. 60 ticks are NEW_POINT_MS at
    // rate 1.
    const wait = perTick === null ? 60 : clamp(Math.round(NEW_POINT_MS / perTick), 1, FULL);
    onChange({ ...table, points: [...points, { mode: last?.mode ?? 0, time: wait, value: last?.value ?? FULL }] });
  };
  const ending = table.end.mode === LOOP ? "loop" : table.end.mode === STOP ? "stop" : "hold";
  return (
    <div className={styles.table}>
      <div className={styles.tableHead}>
        <span>{label}</span>
        <span>{perTick === null ? "Ticks" : "ms"}</span>
        <span>Level</span>
      </div>
      {points.map((point, index) => (
        <div key={index} className={styles.point}>
          <PopupSelect
            name={pointCurve(index + 1)}
            value={point.mode}
            choices={curveChoices(point.mode)}
            disabled={disabled}
            title={CURVE_TITLE}
            onChange={mode => setPoint(index, { mode })}
          />
          <NumberField
            label={pointTime(index + 1)}
            value={point.time}
            show={ticks => timeText(ticks, rate)}
            read={text => timeTicks(text, rate)}
            disabled={disabled}
            onChange={value => setPoint(index, { time: value })}
          />
          <NumberField
            label={pointLevel(index + 1)}
            value={point.value}
            show={levelText}
            read={levelValue}
            unit="%"
            disabled={disabled}
            onChange={value => setPoint(index, { value })}
          />
          <button
            type="button"
            className={styles.remove}
            aria-label={removePoint(index + 1)}
            title="Remove point"
            disabled={disabled}
            onClick={() => remove(index)}
          >
            ×
          </button>
        </div>
      ))}
      <div className={styles.tableEnd}>
        <Choice
          label="Then"
          name={tableEnd(label)}
          value={ending}
          options={points.length > 0 ? ENDINGS : ENDINGS.slice(0, 2)}
          disabled={disabled}
          onChange={next => {
            const mode = next === "loop" ? LOOP : next === "stop" ? STOP : HOLD;
            onChange({
              ...table,
              end: {
                mode,
                time: mode === table.end.mode ? table.end.time : 0,
                value: mode === table.end.mode ? table.end.value : 0,
              },
            });
          }}
        />
        {ending === "loop" && (
          <Choice
            label="From point"
            value={table.end.value}
            disabled={disabled}
            options={points.map((_, index) => [index, String(index + 1)] as const)}
            onChange={value =>
              onChange({
                ...table,
                end: {
                  ...table.end,
                  value,
                },
              })
            }
          />
        )}
        <button type="button" className={styles.add} disabled={disabled || points.length >= MAX_POINTS} onClick={add}>
          Add point
        </button>
      </div>
    </div>
  );
}

// The table of a new attack: full level, held.
export const CONSTANT: JAudioTable = {
  points: [
    {
      mode: 0,
      time: 0,
      value: FULL,
    },
  ],
  end: {
    mode: HOLD,
    time: 0,
    value: 0,
  },
};

// The table of a new release: down to 0 in 60 ticks, then stop.
export const FADE: JAudioTable = {
  points: [{ mode: 3, time: 60, value: 0 }],
  end: { mode: STOP, time: 0, value: 0 },
};

/**
 * The card that edits one oscillator and its attack and release tables. Pass
 * optional when the bank lets a release cut off without a table.
 */
export function OscillatorEditor({
  oscillator,
  index,
  optional,
  onChange,
  onRemove,
  disabled,
}: {
  oscillator: JAudioOscillator;
  index: number;
  optional: boolean;
  onChange(oscillator: JAudioOscillator): void;
  onRemove(): void;
  disabled?: boolean;
}) {
  const set = (change: Partial<JAudioOscillator>) => onChange({ ...oscillator, ...change });
  const release = oscillator.releaseContinues ? "continues" : oscillator.release ? "own" : "none";
  return (
    <div className={styles.card}>
      <div className={styles.cardHead}>
        <strong>{oscillatorKind(oscillator)}</strong>
        <span className={styles.muted}>{oscillatorLabel(index + 1)}</span>
        <button
          type="button"
          className={styles.remove}
          aria-label={removeOscillator(index + 1)}
          title="Remove oscillator"
          disabled={disabled}
          onClick={onRemove}
        >
          ×
        </button>
      </div>
      <Choice
        label="Target"
        value={oscillator.target}
        options={targetOptions}
        disabled={disabled}
        onChange={target => set({ target })}
        hint={OSCILLATOR_HINTS.target}
      />
      <NumberField
        label="Rate"
        value={oscillator.rate}
        show={plain}
        read={floatOf}
        disabled={disabled}
        unit="×"
        onChange={rate => set({ rate })}
        hint={OSCILLATOR_HINTS.rate}
      />
      <NumberField
        label="Width"
        value={oscillator.width}
        show={plain}
        read={floatOf}
        disabled={disabled}
        onChange={width => set({ width })}
        hint={OSCILLATOR_HINTS.width}
      />
      <NumberField
        label="Vertex"
        value={oscillator.vertex}
        show={plain}
        read={floatOf}
        disabled={disabled}
        onChange={vertex => set({ vertex })}
        hint={OSCILLATOR_HINTS.vertex}
      />
      {oscillator.attack ? (
        <TableEditor
          label="Attack"
          table={oscillator.attack}
          rate={oscillator.rate}
          disabled={disabled}
          onChange={attack => set({ attack, release: oscillator.releaseContinues ? attack : oscillator.release })}
        />
      ) : (
        <div className={styles.split}>
          <span className={styles.muted}>Attack holds full level</span>
          <button
            type="button"
            className={styles.add}
            disabled={disabled}
            onClick={() =>
              set({
                attack: CONSTANT,
              })
            }
          >
            Add table
          </button>
        </div>
      )}
      <Choice
        label="Release"
        value={release}
        options={releaseChoices(Boolean(oscillator.attack), optional || release === "none")}
        disabled={disabled}
        hint={RELEASE_TITLE}
        onChange={value => {
          if (value === "continues") {
            set({ releaseContinues: true, release: oscillator.attack });
          } else if (value === "none") {
            set({ releaseContinues: false, release: null });
          } else {
            set({
              releaseContinues: false,
              release: oscillator.release && !oscillator.releaseContinues ? oscillator.release : FADE,
            });
          }
        }}
      />
      {release === "own" && oscillator.release && (
        <TableEditor
          label="Release"
          table={oscillator.release}
          rate={oscillator.rate}
          disabled={disabled}
          onChange={table => set({ release: table })}
        />
      )}
    </div>
  );
}

/**
 * The cards of an instrument's oscillators. The Envelope rows above them also
 * edit the first oscillator's tables.
 */
export function OscillatorsEditor({
  oscillators,
  limits,
  onChange,
  disabled,
}: {
  oscillators: JAudioOscillator[];
  limits: JAudioInstrument["limits"];
  onChange(oscillators: JAudioOscillator[]): void;
  disabled?: boolean;
}) {
  const add = () =>
    onChange([
      ...oscillators,
      {
        target: PITCH,
        rate: 1,
        width: 1,
        vertex: 0,
        attack: CONSTANT,
        release: limits.optionalTables ? null : CONSTANT,
        releaseContinues: false,
      },
    ]);
  return (
    <>
      {oscillators.map((oscillator, index) => (
        <OscillatorEditor
          key={index}
          oscillator={oscillator}
          index={index}
          optional={limits.optionalTables}
          disabled={disabled}
          onChange={next => onChange(oscillators.map((each, at) => (at === index ? next : each)))}
          onRemove={() => onChange(oscillators.filter((_, at) => at !== index))}
        />
      ))}
      {oscillators.length < limits.oscillators && (
        <button type="button" className={styles.add} disabled={disabled} onClick={add}>
          Add oscillator
        </button>
      )}
    </>
  );
}
