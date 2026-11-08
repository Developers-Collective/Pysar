import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ArchiveDocument } from "../../shared/archives";
import type { BankDetails, BankEnvelope, BankProgram, JAudioEffect, JAudioInstrument, JAudioInstrumentEdit, JAudioOscillator, JAudioPoint,
  JAudioTable } from "../../shared/banks";
import { errorMessage } from "../common";
import { FormActions, type Draft, type FieldSpec } from "../sounds/SoundSettingsFields";
import { EnvelopeRows, numberOf } from "../sounds/WaveFields";
import { useMounted } from "../sounds/useMounted";
import view from "../sounds/StreamView.module.css";
import { HOLD, LOOP, PITCH, STOP, TARGETS, VOLUME, float32, levelText, levelValue, oscillatorKind, parsed, randomSpan, tickMilliseconds, timeText,
  timeTicks } from "./jaudioModel";
import styles from "./JAudioInstrument.module.css";

// The JAudio parts of the Banks view's inspector (BankInspector.tsx). A JAudio instrument plays
// one envelope, its oscillators and its effects on all its regions, so they're edited for the
// program (JAudioProgramForm, desktop.editJAudioInstrument). A drum key keeps only effects, which
// the region form edits with EffectsEditor. Values show in milliseconds, percent and cents.
// Tables keep the stored ticks and levels, and a typed value snaps to the nearest stored one
// when its field is left.

const PARTS = ["attack", "hold", "decay", "sustain", "release"] as const;
const CURVES = ["Linear", "Square", "Square root", "Sample cell"];
const SOURCES = ["None", "Velocity", "Key"];
const NEW_POINT_MS = 100;
const MAX_POINTS = 64;
const FULL = 0x7FFF;

const plain = (value: number) => String(Number(value.toPrecision(6)));
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const floatOf = (text: string) => float32(parsed(text));

/** A text field for a stored number that shows it in other units. What's typed takes effect at
    once. Leaving the field shows the stored value it became. */
function NumberField({ label, value, show, read, onChange, disabled, hint, unit }: {
  label: string; value: number; show(value: number): string; read(text: string): number | null; onChange(value: number): void;
  disabled?: boolean; hint?: string; unit?: string;
}) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? show(value);
  return <label className={styles.field} title={hint}>
    <span>{label}</span>
    <span className={styles.input}>
      <input type="text" inputMode="decimal" value={shown} disabled={disabled} spellCheck={false} autoComplete="off" aria-label={label}
        aria-invalid={text !== null && read(text) === null || undefined}
        onChange={event => { setText(event.target.value); const next = read(event.target.value); if (next !== null) onChange(next); }}
        onBlur={() => setText(null)}
        onKeyDown={event => { if (event.key === "Enter" && !event.metaKey && !event.ctrlKey) { event.preventDefault(); event.currentTarget.blur(); } }} />
      {unit && <span className={styles.unit}>{unit}</span>}
    </span>
  </label>;
}

function Choice({ label, value, options, onChange, disabled, hint }: {
  label: string; value: number; options: readonly (readonly [number, string])[]; onChange(value: number): void; disabled?: boolean; hint?: string;
}) {
  return <label className={styles.field} title={hint}>
    <span>{label}</span>
    <select value={value} disabled={disabled} aria-label={label} onChange={event => onChange(Number(event.target.value))}>
      {!options.some(([each]) => each === value) && <option value={value}>{value}</option>}
      {options.map(([each, text]) => <option key={each} value={each}>{text}</option>)}
    </select>
  </label>;
}

const targetOptions = TARGETS.map((name, index) => [index, name] as const);

/** A table's points and how it ends. Times show in ms at the oscillator's rate, levels in percent. */
function TableEditor({ label, table, rate, onChange, disabled }: {
  label: string; table: JAudioTable; rate: number; onChange(table: JAudioTable): void; disabled?: boolean;
}) {
  const perTick = tickMilliseconds(rate);
  const points = table.points;
  const setPoint = (index: number, point: Partial<JAudioPoint>) =>
    onChange({ ...table, points: points.map((each, at) => at === index ? { ...each, ...point } : each) });
  const remove = (index: number) => {
    const next = points.filter((_, at) => at !== index);
    const end = table.end.mode === LOOP ? { ...table.end, value: clamp(table.end.value > index ? table.end.value - 1 : table.end.value, 0, Math.max(0, next.length - 1)) } : table.end;
    onChange({ points: next, end: next.length || end.mode !== LOOP ? end : { mode: HOLD, time: 0, value: 0 } });
  };
  const add = () => {
    const last = points.at(-1);
    const wait = perTick === null ? 60 : clamp(Math.round(NEW_POINT_MS / perTick), 1, FULL);
    onChange({ ...table, points: [...points, { mode: last?.mode ?? 0, time: wait, value: last?.value ?? FULL }] });
  };
  const ending = table.end.mode === LOOP ? "loop" : table.end.mode === STOP ? "stop" : "hold";
  return <div className={styles.table}>
    <div className={styles.tableHead}><span>{label}</span><span>{perTick === null ? "Ticks" : "ms"}</span><span>Level</span></div>
    {points.map((point, index) => <div key={index} className={styles.point}>
      <select aria-label={`Point ${index + 1} curve`} value={point.mode} disabled={disabled} onChange={event => setPoint(index, { mode: Number(event.target.value) })}
        title="The curve the level follows to this point">
        {point.mode >= CURVES.length && <option value={point.mode}>Mode {point.mode}</option>}
        {CURVES.map((name, mode) => <option key={mode} value={mode}>{name}</option>)}
      </select>
      <NumberField label={`Point ${index + 1} time`} value={point.time} show={ticks => timeText(ticks, rate)} read={text => timeTicks(text, rate)}
        disabled={disabled} onChange={value => setPoint(index, { time: value })} />
      <NumberField label={`Point ${index + 1} level`} value={point.value} show={levelText} read={levelValue} unit="%"
        disabled={disabled} onChange={value => setPoint(index, { value })} />
      <button type="button" className={styles.remove} aria-label={`Remove point ${index + 1}`} title="Remove point" disabled={disabled}
        onClick={() => remove(index)}>×</button>
    </div>)}
    <div className={styles.tableEnd}>
      <label className={styles.field}>
        <span>Then</span>
        <select value={ending} disabled={disabled} aria-label={`${label} end`} onChange={event => {
          const mode = event.target.value === "loop" ? LOOP : event.target.value === "stop" ? STOP : HOLD;
          onChange({ ...table, end: { mode, time: mode === table.end.mode ? table.end.time : 0, value: mode === table.end.mode ? table.end.value : 0 } });
        }}>
          <option value="hold">Hold</option>
          <option value="stop">Stop</option>
          {points.length > 0 && <option value="loop">Loop</option>}
        </select>
      </label>
      {ending === "loop" && <Choice label="From point" value={table.end.value} disabled={disabled}
        options={points.map((_, index) => [index, String(index + 1)] as const)} onChange={value => onChange({ ...table, end: { ...table.end, value } })} />}
      <button type="button" className={styles.add} disabled={disabled || points.length >= MAX_POINTS} onClick={add}>Add point</button>
    </div>
  </div>;
}

const CONSTANT: JAudioTable = { points: [{ mode: 0, time: 0, value: FULL }], end: { mode: HOLD, time: 0, value: 0 } };
const FADE: JAudioTable = { points: [{ mode: 3, time: 60, value: 0 }], end: { mode: STOP, time: 0, value: 0 } };

function OscillatorEditor({ oscillator, index, optional, onChange, onRemove, disabled }: {
  oscillator: JAudioOscillator; index: number; optional: boolean; onChange(oscillator: JAudioOscillator): void; onRemove(): void; disabled?: boolean;
}) {
  const set = (change: Partial<JAudioOscillator>) => onChange({ ...oscillator, ...change });
  const release = oscillator.releaseContinues ? "continues" : oscillator.release ? "own" : "none";
  return <div className={styles.card}>
    <div className={styles.cardHead}>
      <strong>{oscillatorKind(oscillator)}</strong>
      <span className={styles.muted}>Oscillator {index + 1}</span>
      <button type="button" className={styles.remove} aria-label={`Remove oscillator ${index + 1}`} title="Remove oscillator" disabled={disabled}
        onClick={onRemove}>×</button>
    </div>
    <Choice label="Target" value={oscillator.target} options={targetOptions} disabled={disabled} onChange={target => set({ target })}
      hint="What the oscillator moves. Volume and pitch multiply, pan shifts." />
    <NumberField label="Rate" value={oscillator.rate} show={plain} read={floatOf} disabled={disabled} unit="×"
      onChange={rate => set({ rate })} hint="How fast the tables run: 1 is 600 ticks a second" />
    <NumberField label="Width" value={oscillator.width} show={plain} read={floatOf} disabled={disabled}
      onChange={width => set({ width })} hint="The tables' levels are multiplied by this" />
    <NumberField label="Vertex" value={oscillator.vertex} show={plain} read={floatOf} disabled={disabled}
      onChange={vertex => set({ vertex })} hint="Added to the tables' levels" />
    {oscillator.attack
      ? <TableEditor label="Attack" table={oscillator.attack} rate={oscillator.rate} disabled={disabled}
        onChange={attack => set({ attack, release: oscillator.releaseContinues ? attack : oscillator.release })} />
      : <div className={styles.split}>
        <span className={styles.muted}>Attack holds full level</span>
        <button type="button" className={styles.add} disabled={disabled} onClick={() => set({ attack: CONSTANT })}>Add table</button>
      </div>}
    <label className={styles.field} title="What plays once the note ends">
      <span>Release</span>
      <select value={release} disabled={disabled} aria-label="Release" onChange={event => {
        const value = event.target.value;
        if (value === "continues") set({ releaseContinues: true, release: oscillator.attack });
        else if (value === "none") set({ releaseContinues: false, release: null });
        else set({ releaseContinues: false, release: oscillator.release && !oscillator.releaseContinues ? oscillator.release : FADE });
      }}>
        <option value="own">Its own table</option>
        {oscillator.attack && <option value="continues">The attack goes on</option>}
        {(optional || release === "none") && <option value="none">Cuts off</option>}
      </select>
    </label>
    {release === "own" && oscillator.release && <TableEditor label="Release" table={oscillator.release} rate={oscillator.rate} disabled={disabled}
      onChange={table => set({ release: table })} />}
  </div>;
}

/** An instrument's oscillators. The envelope rows above edit the first one's tables too. */
function OscillatorsEditor({ oscillators, limits, onChange, disabled }: {
  oscillators: JAudioOscillator[]; limits: JAudioInstrument["limits"]; onChange(oscillators: JAudioOscillator[]): void; disabled?: boolean;
}) {
  const add = () => onChange([...oscillators, { target: PITCH, rate: 1, width: 1, vertex: 0, attack: CONSTANT, release: limits.optionalTables ? null : CONSTANT,
    releaseContinues: false }]);
  return <>
    {oscillators.map((oscillator, index) => <OscillatorEditor key={index} oscillator={oscillator} index={index} optional={limits.optionalTables}
      disabled={disabled} onChange={next => onChange(oscillators.map((each, at) => at === index ? next : each))}
      onRemove={() => onChange(oscillators.filter((_, at) => at !== index))} />)}
    {oscillators.length < limits.oscillators && <button type="button" className={styles.add} disabled={disabled} onClick={add}>Add oscillator</button>}
  </>;
}

/** Random and sense effects, within the program's limits */
export function EffectsEditor({ effects, limits, onChange, disabled }: {
  effects: JAudioEffect[]; limits: JAudioInstrument["limits"]; onChange(effects: JAudioEffect[]): void; disabled?: boolean;
}) {
  const count = (kind: JAudioEffect["kind"]) => effects.filter(each => each.kind === kind).length;
  const room = (kind: JAudioEffect["kind"]) => { const limit = kind === "random" ? limits.random : limits.sense; return limit === null || count(kind) < limit; };
  const set = (index: number, effect: JAudioEffect) => onChange(effects.map((each, at) => at === index ? effect : each));
  return <>
    {effects.map((effect, index) => <div key={index} className={styles.card}>
      <div className={styles.cardHead}>
        <strong>{effect.kind === "random" ? "Random" : "Sense"}</strong>
        <span className={styles.muted}>{TARGETS[effect.target] ?? `Target ${effect.target}`}</span>
        <button type="button" className={styles.remove} aria-label={`Remove effect ${index + 1}`} title="Remove effect" disabled={disabled}
          onClick={() => onChange(effects.filter((_, at) => at !== index))}>×</button>
      </div>
      <Choice label="Target" value={effect.target} options={targetOptions.slice(0, 5)} disabled={disabled} onChange={target => set(index, { ...effect, target })} />
      {effect.kind === "random" ? <>
        <NumberField label="Base" value={effect.base} show={plain} read={floatOf} disabled={disabled} onChange={base => set(index, { ...effect, base })}
          hint="The middle of the values a note picks from" />
        <NumberField label="Range" value={effect.range} show={plain} read={floatOf} disabled={disabled} onChange={range => set(index, { ...effect, range })}
          hint="How far a note's value may be from the base, each way" />
        <p className={styles.readout}>{randomSpan(effect.target, effect.base, effect.range)}</p>
      </> : <>
        <Choice label="Follows" value={effect.source} options={SOURCES.map((name, at) => [at, name] as const)} disabled={disabled}
          onChange={source => set(index, { ...effect, source })} />
        <NumberField label="Pivot" value={effect.pivot} show={String} disabled={disabled} onChange={pivot => set(index, { ...effect, pivot })}
          read={text => { const value = parsed(text); return value !== null && Number.isInteger(value) && value >= 0 && value <= 127 ? value : null; }}
          hint="Where the effect is 1. At 0 or 127 it goes straight from the start to the end." />
        <NumberField label="At 0" value={effect.start} show={plain} read={floatOf} disabled={disabled} onChange={start => set(index, { ...effect, start })}
          hint="The factor at velocity or key 0" />
        <NumberField label="At 127" value={effect.end} show={plain} read={floatOf} disabled={disabled} onChange={end => set(index, { ...effect, end })}
          hint="The factor at velocity or key 127" />
      </>}
    </div>)}
    <div className={styles.split}>
      {room("random") && <button type="button" className={styles.add} disabled={disabled}
        onClick={() => onChange([...effects, { kind: "random", target: VOLUME, base: 1, range: Math.fround(0.1) }])}>Add random effect</button>}
      {room("sense") && <button type="button" className={styles.add} disabled={disabled}
        onClick={() => onChange([...effects, { kind: "sense", target: VOLUME, source: 1, pivot: 0, start: 0, end: 1 }])}>Add sense effect</button>}
    </div>
  </>;
}

/** The envelope a draft's entry fields make, with defaults for empty or bad ones */
export function draftEnvelope(draft: Draft, defaults: BankEnvelope): BankEnvelope {
  const envelope = { ...defaults };
  for (const part of PARTS) {
    const value = numberOf(draft, `entry.${part}`);
    if (value !== null) envelope[part] = clamp(Math.round(value), 0, 127);
  }
  return envelope;
}

/** Asks what the draft's envelope reads back as once stored and puts that in the draft.

    Returns the snapped draft, or null when the host couldn't say. A draft changed while the
    host answers keeps the change. */
export function useEnvelopeSnap(archive: ArchiveDocument, details: BankDetails, program: BankProgram, regions: number[] | null,
  setDraft: (change: (draft: Draft) => Draft) => void) {
  const mounted = useMounted();
  const asked = useRef(0);
  return async (draft: Draft, defaults: BankEnvelope): Promise<Draft | null> => {
    const ask = ++asked.current;
    const wanted = draftEnvelope(draft, defaults);
    let envelope: BankEnvelope;
    try {
      envelope = (await window.desktop.snapBankEnvelope(archive.id, details.index, program.number, regions, wanted)).envelope;
    } catch {
      return null;
    }
    const snapped = { ...draft };
    for (const part of PARTS) if (snapped[`entry.${part}`] !== "" || envelope[part] !== defaults[part]) snapped[`entry.${part}`] = String(envelope[part]);
    if (mounted.current && ask === asked.current) {
      setDraft(current => {
        const next = { ...current };
        for (const part of PARTS) if (current[`entry.${part}`] === draft[`entry.${part}`]) next[`entry.${part}`] = snapped[`entry.${part}`]!;
        return next;
      });
    }
    return snapped;
  };
}

/** The envelope, oscillators and effects of a JAudio instrument, applied to all its regions as one edit */
export function JAudioProgramForm({ archive, details, program, specs }: {
  archive: ArchiveDocument; details: BankDetails; program: BankProgram; specs: FieldSpec[];
}) {
  const jaudio = program.jaudio!;
  const first = program.regions[0]!;
  const id = useId();
  const locked = details.editProblem !== null;
  const baseline = useMemo(() => {
    const draft: Draft = {};
    for (const part of PARTS) draft[`entry.${part}`] = String(first.envelope[part]);
    return draft;
  }, [first]);
  const baselineKey = JSON.stringify([baseline, jaudio.oscillators, jaudio.effects]);
  const [draft, setDraft] = useState<Draft>(baseline);
  const [oscillators, setOscillators] = useState(jaudio.oscillators);
  const [effects, setEffects] = useState(jaudio.effects);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const mounted = useMounted();
  const pending = useRef(false);
  const snap = useEnvelopeSnap(archive, details, program, null, setDraft);
  useEffect(() => { setDraft(baseline); setOscillators(jaudio.oscillators); setEffects(jaudio.effects); }, [baselineKey]);
  const envelopeChanged = PARTS.some(part => draft[`entry.${part}`] !== baseline[`entry.${part}`]);
  const oscillatorsChanged = JSON.stringify(oscillators) !== JSON.stringify(jaudio.oscillators);
  const effectsChanged = JSON.stringify(effects) !== JSON.stringify(jaudio.effects);
  const changed = envelopeChanged || oscillatorsChanged || effectsChanged;
  const clear = () => { setError(""); setMessage(""); };
  const set = (key: string, value: string | boolean) => { setDraft(current => ({ ...current, [key]: value })); clear(); };
  const reset = () => { setDraft(baseline); setOscillators(jaudio.oscillators); setEffects(jaudio.effects); clear(); };

  async function apply() {
    if (pending.current || !changed || locked) return;
    pending.current = true;
    setBusy(true);
    clear();
    try {
      const change: JAudioInstrumentEdit = {};
      if (envelopeChanged) {
        const snapped = await snap(draft, first.envelope);
        if (!snapped) throw new Error("Couldn't read back the envelope.");
        change.envelope = draftEnvelope(snapped, first.envelope);
      }
      if (oscillatorsChanged) change.oscillators = oscillators;
      if (effectsChanged) change.effects = effects;
      const result = await window.desktop.editJAudioInstrument(archive.id, details.index, program.number, details.editRevision, change);
      if (!mounted.current) return;
      if ("error" in result) setError(result.error);
      else setMessage(result.changed ? "Changes applied. Save the archive." : "No changes to apply.");
    } catch (reason) {
      if (mounted.current) setError(errorMessage(reason));
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const still = busy || locked;
  return <form id={id} className={view.settings} aria-label="Edit instrument" noValidate onSubmit={event => { event.preventDefault(); void apply(); }}>
    <section className={view.section}>
      <h4 className={view.heading}>Envelope<span>All regions</span></h4>
      <div onBlur={() => { if (envelopeChanged) void snap(draft, first.envelope); }} onPointerUp={() => { if (envelopeChanged) void snap(draft, first.envelope); }}>
        <EnvelopeRows specs={specs} draft={draft} baseline={baseline} set={set} busy={still} defaults={first.envelope} platform={details.platform} end={null} />
      </div>
      {first.envelopeTable && <p className={view.note}>Stored as a table, shown as the closest ADSR. Changes other than the release replace it.</p>}
      <p className={view.note}>{jaudio.hint}</p>
    </section>
    <section className={view.section}>
      <h4 className={view.heading}>Oscillators</h4>
      <OscillatorsEditor oscillators={oscillators} limits={jaudio.limits} disabled={still} onChange={next => { setOscillators(next); clear(); }} />
      {envelopeChanged && oscillatorsChanged && oscillators[0]?.target === VOLUME && <p className={view.note}>The envelope replaces the first oscillator's tables.</p>}
    </section>
    <section className={view.section}>
      <h4 className={view.heading}>Effects</h4>
      <EffectsEditor effects={effects} limits={jaudio.limits} disabled={still} onChange={next => { setEffects(next); clear(); }} />
    </section>
    <FormActions form={{ id, changed, busy, error, message, reset }} kind="bank" />
  </form>;
}
