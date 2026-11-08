import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from "react";
import type { ArchiveDocument } from "../../shared/archives";
import type { BankDetails, BankProgram, BankRegion, BankRegionEdit, BankStores, BankUsage, BankWave, BankWaveChoice, BankWavePick, JAudioEffect } from "../../shared/banks";
import type { WavePreview } from "../../shared/waves";
import { errorMessage } from "../common";
import { SmallPlayIcon } from "../icons";
import { archiveCache } from "../shell/archiveCaches";
import { FormActions, type Draft, type FieldSpec } from "../sounds/SoundSettingsFields";
import { EnvelopeRows, Row, inRange, numberOf, type RowProps } from "../sounds/WaveFields";
import { parseKey, splitTune } from "../sounds/numberEntry";
import { useMounted } from "../sounds/useMounted";
import view from "../sounds/StreamView.module.css";
import panel from "../sidebar/panel.module.css";
import { TypePill, useShowSound } from "../sidebar/PanelParts";
import { useViewActions } from "./viewActions";
import { auditionKey, auditionVelocity, bankSoundsQuery, bankSummary, formatPan, keepsRelease, keySpan, noteName, programKeys, programKind, programUsage,
  regionUnused, releaseKept, shared, sharedFileText, soundsShown, uncertainText, tuneOf, tuneParts, velocitySpan, waveArchivesText, waveDetail,
  waveLabel } from "./banksModel";
import type { BankAudition } from "./BankKeys";
import { removeRegions, splitAtKey, splitAtVelocity } from "./bankEdits";
import { playedSpan, programUse } from "./bankUsage";
import { WaveOverview } from "./WaveDetails";
import { EffectsEditor, JAudioProgramForm, useEnvelopeSnap } from "./JAudioInstrument";
import styles from "./BankInspector.module.css";

// The Banks view's inspector, in the right sidebar (SidebarTakeover in BanksView.tsx). With
// regions picked it changes their settings, as one edit on Apply (desktop.editBankRegions).
// Several picked regions show what they share and an edit sets it on all of them. With only a
// program picked it lists the program's regions. The bank's wave archives and the sounds that
// play it come last. The region head draws the region's wave. It and the program's summary say
// what the bank's sequences play (bankUsage.ts).
//
// Structure changes (a region's wave, splits, deleting regions or the program, copying or
// moving the program) go through commands, which send them as one edit each. Absent while the
// bank can't be changed.

const FULL = 127;
const MIDDLE = 64;
// Tune slider range each way, in semitones
const OCTAVE = 12;

// Wait in ms before drawing a picked region's wave. Arrowing through regions shouldn't ask for each.
const PREVIEW_SETTLE_MS = 150;
// Waves drawn per archive kept for the next pick
const PREVIEWS_KEPT = 48;
// Sounds of a program listed before Show all
const PLAYERS_SHOWN = 12;
// The highest program number the host takes (pysar_core's bank_edits.PROGRAMS)
const LAST_PROGRAM = 0xFFFF;

const SETTINGS: FieldSpec[] = [
  { key: "rootKey", label: "Root key", kind: "int", hint: "The key that plays the wave at its own pitch, as a number or a note like C4 or F#3." },
  { key: "semitones", label: "Tune", kind: "float", step: 1, min: -48, max: 48, hint: "Shifts the region's pitch by semitones, on top of the root key. Decimals move into the cents." },
  { key: "cents", label: "Fine tune", kind: "float", min: -100, max: 100, step: 1, hint: "Shifts the region's pitch by cents, a hundredth of a semitone." },
  { key: "volume", label: "Volume", kind: "int", max: 255, hint: "The region's volume: 127 plays the wave as it is." },
  { key: "pan", label: "Pan", kind: "int", hint: "Where the region is heard: 0 is full left, 64 the middle, 127 full right." },
  { key: "surroundPan", label: "Surround pan", kind: "int", hint: "How far back the region is heard with surround sound: 0 is the front, 127 the back." },
  { key: "alternateAssign", label: "Key group", kind: "int", hint: "Notes of the same group cut each other off, like an open and a closed hi-hat. 0 is no group." },
];
const ENVELOPE: FieldSpec[] = [
  { key: "entry.attack", label: "Attack", kind: "int", hint: "How fast the note rises to full volume: 127 at once, lower values take longer." },
  { key: "entry.hold", label: "Hold", kind: "int", hint: "How long the note stays at full volume before it decays." },
  { key: "entry.decay", label: "Decay", kind: "int", hint: "How fast the note falls from full volume to the sustain: 127 at once." },
  { key: "entry.sustain", label: "Sustain", kind: "int", hint: "The level the note holds while its key is down: 127 is full volume." },
  { key: "entry.release", label: "Release", kind: "int", hint: "How fast the note fades out once its key is let go: 127 at once." },
];
const PARTS = ["attack", "hold", "decay", "sustain", "release"] as const;
const ROOT_KEY_HINT = "JAudio waves keep their own root key. Change the tune instead.";
// What 3DS, Wii U and Switch banks store
const INTERPOLATIONS = ["Polyphase", "Linear"];

/** The region settings a program keeps: its own for JAudio, else the platform's */
const storesOf = (details: BankDetails, program: BankProgram): BankStores => program.stores ?? details.stores;

/** A program's regions after a structure change, and the ones to pick, or why it can't be made (bankEdits.ts) */
export type Structured = { regions: BankRegion[]; picked: number[] } | { error: string };

/** What the inspector changes through the Banks view */
export interface BankCommands {
  /** Sends a structure change of the picked program as one edit described by action */
  change(result: Structured, action: string): void;
  removeProgram(): Promise<void>;
  moveProgram(to: number, copy: boolean): Promise<void>;
  /** Makes the picked regions play a wave of the bank's wave archives */
  setWave(pick: BankWavePick): void;
  /** Asks for a WAV file and makes the picked regions play it */
  importWave(): void;
  /** Replaces a wave's audio in its wave archive, for every region and sound that plays it */
  replaceAudio(wave: BankWave): void;
  /** Copies the picked program to the app-wide program clipboard */
  copyProgram(): void;
  /** Asks for WAV files and adds a key per file to the picked program from startKey on */
  importKit(startKey: number): void;
}

export interface BankInspectorProps {
  archive: ArchiveDocument;
  details: BankDetails;
  program: BankProgram | null;
  picked: number[];
  waves: ReadonlyMap<number, BankWave>;
  audition: BankAudition;
  velocity: number;
  onPick(indexes: number[]): void;
  commands: BankCommands | null;
  /** Every wave the bank can play, null until the host lists them */
  choices: BankWaveChoice[] | null;
  /** The programs picked together, when the view picks several. Export saves them all. */
  pickedPrograms?: number[];
  /** What the bank's sequences play (desktop.getBankUsage), null while unknown or from a host without it */
  usage?: BankUsage | null;
}

export function BankInspector({ archive, details, program, picked, waves, audition, velocity, onPick, commands, choices, pickedPrograms,
  usage = null }: BankInspectorProps) {
  const regions = program ? picked.map(index => program.regions[index]).filter((each): each is BankRegion => Boolean(each)) : [];
  const key = program ? `${details.index}/${program.number}/${picked.join(",")}` : "";
  return <div className={`${view.inspector} ${styles.inspector}`}>
    {program && regions.length > 0 ? <>
      <RegionHead archive={archive} program={program} regions={regions} waves={waves} audition={audition} velocity={velocity} usage={usage} />
      {commands && <RegionTools key={`tools/${key}`} details={details} program={program} picked={picked} regions={regions} commands={commands}
        choices={choices} waves={waves} />}
      <RegionForm key={key} archive={archive} details={details} program={program} picked={picked} regions={regions} waves={waves}
        onPick={onPick} />
    </> : program && <ProgramSummary key={program.number} archive={archive} details={details} program={program} waves={waves} onPick={onPick}
      commands={commands} usage={usage} programs={pickedPrograms?.length ? pickedPrograms : [program.number]} />}
    <BankSummary archive={archive} details={details} />
  </div>;
}

/** The wave picker's value for a choice: its bank number, or its place in a wave archive */
const choiceValue = (choice: BankWaveChoice) => choice.number !== null ? `n${choice.number}` : `a${choice.waveArchive?.index ?? "own"}/${choice.index}`;
const choicePick = (value: string, choices: readonly BankWaveChoice[]): BankWavePick | null => {
  const choice = choices.find(each => choiceValue(each) === value);
  if (!choice) return null;
  return choice.number !== null ? { number: choice.number } : { waveArchive: choice.waveArchive?.own ? null : choice.waveArchive?.index ?? null, index: choice.index ?? 0 };
};

/** Changes what the picked regions are: their wave, a split or their removal */
function RegionTools({ details, program, picked, regions, commands, choices, waves }: {
  details: BankDetails; program: BankProgram; picked: number[]; regions: BankRegion[]; commands: BankCommands;
  choices: BankWaveChoice[] | null; waves: ReadonlyMap<number, BankWave>;
}) {
  const first = regions[0]!;
  const one = regions.length === 1;
  const [key, setKey] = useState(String(Math.min(first.keys[1], Math.round((first.keys[0] + first.keys[1] + 1) / 2))));
  const [velocity, setVelocity] = useState(String(Math.min(first.velocities[1], Math.round((first.velocities[0] + first.velocities[1] + 1) / 2))));
  const wave = shared(regions.map(region => region.wave));
  const splitKey = Number(key), splitVelocity = Number(velocity);
  const keys = first.keys[1] > first.keys[0];
  const velocities = storesOf(details, program).velocities && first.velocities[1] > first.velocities[0];
  return <section className={view.section}>
    <h4 className={view.heading}>{one ? "Region" : `${regions.length} regions`}
      <span>{one ? `${keySpan(first.keys)}${velocitySpan(first.velocities) ? ` · velocity ${velocitySpan(first.velocities)}` : ""}` : ""}</span></h4>
    <label className={styles.choice}>
      <span>Wave</span>
      <select value={wave === undefined ? "" : `n${wave}`} disabled={!choices}
        onChange={event => { const pick = choicePick(event.target.value, choices ?? []); if (pick) commands.setWave(pick); }}>
        {wave === undefined && <option value="">Mixed</option>}
        {!choices && wave !== undefined && <option value={`n${wave}`}>{waveLabel(waves.get(wave), wave)}</option>}
        {groupChoices(choices ?? []).map(([name, group]) => <optgroup key={name} label={name}>
          {group.map(each => <option key={choiceValue(each)} value={choiceValue(each)}>{choiceLabel(each)}</option>)}
        </optgroup>)}
      </select>
    </label>
    <div className={styles.split}>
      <button type="button" className={styles.toolButton} onClick={commands.importWave}>Add WAV…</button>
      {wave !== undefined && waves.get(wave)?.kind === "wave" && waves.get(wave)?.waveArchive && <button type="button" className={styles.toolButton}
        onClick={() => commands.replaceAudio(waves.get(wave)!)}
        title="Replace this wave's audio with a file. Every region and sound that plays it changes">Replace audio…</button>}
    </div>
    {one && keys && <div className={styles.split}>
      <label title="The key the upper half starts at. Both halves keep the region's settings.">
        <span>Split at key</span>
        <input type="number" min={first.keys[0] + 1} max={first.keys[1]} value={key} onChange={event => setKey(event.target.value)} />
        <span className={styles.muted}>{Number.isInteger(splitKey) ? noteName(splitKey) : ""}</span>
      </label>
      <button type="button" className={styles.toolButton} onClick={() => commands.change(splitAtKey(program, picked[0]!, splitKey, details.platform), "Split a region")}>Split</button>
    </div>}
    {one && velocities && <div className={styles.split}>
      <label title="The velocity the upper half starts at, played by harder notes">
        <span>Split at velocity</span>
        <input type="number" min={first.velocities[0] + 1} max={first.velocities[1]} value={velocity} onChange={event => setVelocity(event.target.value)} />
      </label>
      <button type="button" className={styles.toolButton}
        onClick={() => commands.change(splitAtVelocity(program, picked[0]!, splitVelocity, storesOf(details, program)), "Split a region by velocity")}>Split</button>
    </div>}
    <button type="button" className={styles.danger} onClick={() => commands.change(removeRegions(program, picked), one ? "Delete a region" : "Delete regions")}
      title="The keys it played play nothing. Undo brings it back">{one ? "Delete region" : `Delete ${regions.length} regions`}</button>
  </section>;
}

/** Choices by wave archive, the PSG's last */
function groupChoices(choices: readonly BankWaveChoice[]): [string, BankWaveChoice[]][] {
  const groups = new Map<string, BankWaveChoice[]>();
  for (const choice of choices) {
    const name = choice.kind === "wave" ? choice.waveArchive?.own ? "Its own waves" : choice.waveArchive?.name ?? "Waves" : "DS sound hardware";
    groups.set(name, [...groups.get(name) ?? [], choice]);
  }
  return [...groups];
}

/** Like #12 · 32,000 Hz · 0.4 s, loops */
function choiceLabel(choice: BankWaveChoice): string {
  if (choice.kind !== "wave") return waveLabel({ ...choice, number: choice.number ?? 0 } as BankWave);
  const parts = [`#${choice.index}`];
  if (choice.sampleRate && choice.sampleCount !== null) parts.push(`${(choice.sampleCount / choice.sampleRate).toFixed(2)} s`);
  if (choice.loops) parts.push("loops");
  if (choice.number === null) parts.push("new to the bank");
  return parts.join(" · ");
}

/** The picked program's regions, the sounds that play it and its commands */
function ProgramSummary({ archive, details, program, waves, onPick, commands, usage, programs }: {
  archive: ArchiveDocument; details: BankDetails; program: BankProgram; waves: ReadonlyMap<number, BankWave>; onPick(indexes: number[]): void;
  commands: BankCommands | null; usage: BankUsage | null; programs: number[];
}) {
  const used = new Set(details.programs.map(each => each.number));
  const [low, high] = programRange(details, program);
  let free = program.number + 1;
  while (used.has(free)) free++;
  if (free > high) free = low;
  while (used.has(free) && free < high) free++;
  const [to, setTo] = useState(String(free));
  const target = Number(to);
  const taken = used.has(target);
  const outside = !Number.isInteger(target) || target < low || target > high;
  const kind = programKind(program);
  const keys = programKeys(program);
  const use = programUsage(usage, program);
  const unplayed = new Set(program.regions.flatMap((_, index) => regionUnused(use, index) ? [index] : []));
  return <section className={view.section}>
    <h4 className={view.heading}>Program {program.number}<span>{kind.label}{keys ? ` · ${keySpan(keys)}` : ""}</span></h4>
    <ul className={styles.regions}>
      {program.regions.map((region, index) => <li key={index}>
        <button type="button" className={styles.regionPick} onClick={() => onPick([index])}>
          <span>{keySpan(region.keys)}</span>
          <span className={styles.regionMeta}>
            {unplayed.has(index) && <span className={styles.unplayed}>Unplayed</span>}
            <span className={styles.muted}>{waveLabel(waves.get(region.wave), region.wave)}</span>
          </span>
        </button>
      </li>)}
    </ul>
    {program.regions.length > 1 && <button type="button" className={styles.all} onClick={() => onPick(program.regions.map((_, index) => index))}>
      Pick all {program.regions.length} regions</button>}
    {program.jaudio && storesOf(details, program).envelope === "program" && commands &&
      <JAudioProgramForm archive={archive} details={details} program={program} specs={ENVELOPE} />}
    <ProgramPlayers archive={archive} details={details} program={program} usage={usage} />
    <ExportPrograms archive={archive} details={details} programs={programs} />
    {commands && <>
      <div className={styles.split}>
        <label title={`A program number nothing plays yet, ${low}-${high}. Sequences pick programs by number.`}>
          <span>To program</span>
          <input type="number" min={low} max={high} value={to} aria-invalid={outside || undefined} onChange={event => setTo(event.target.value)} />
          {taken && <span className={styles.warning}>Taken</span>}
          {!taken && outside && to.trim() !== "" && <span className={styles.warning}>{low}-{high}</span>}
        </label>
        <button type="button" className={styles.toolButton} disabled={taken || outside}
          onClick={() => void commands.moveProgram(target, true)}>Copy</button>
        <button type="button" className={styles.toolButton} disabled={taken || outside}
          title="Sequences that play this number play nothing then" onClick={() => void commands.moveProgram(target, false)}>Move</button>
      </div>
      <div className={styles.split}>
        <button type="button" className={styles.toolButton} onClick={commands.copyProgram}
          title="Copy the program with its waves, to paste it into another bank, also of another game (⌘C)">Copy program</button>
        <button type="button" className={styles.toolButton} onClick={() => commands.importKit(nextKey(program))}
          title="Add WAV files as one key each after the program's highest key, like a drum kit">Add WAVs as keys…</button>
      </div>
      <button type="button" className={styles.danger} onClick={() => void commands.removeProgram()}
        title="Sequences that play this number play nothing then. Undo brings it back">Delete program</button>
    </>}
  </section>;
}

const INCOMPLETE = "Some sequences using the bank can't be read fully. They may play more of it.";

/** The sounds whose sequences play the program, and the keys they play */
function ProgramPlayers({ archive, details, program, usage }: {
  archive: ArchiveDocument; details: BankDetails; program: BankProgram; usage: BankUsage | null;
}) {
  const [all, setAll] = useState(false);
  const showSound = useShowSound(archive.id);
  if (!usage) return null;
  const use = programUse(usage, program.number);
  const names = use?.sounds ?? [];
  const byName = new Map(details.sounds.map(sound => [sound.name, sound]));
  const shown = all ? names : names.slice(0, PLAYERS_SHOWN);
  const span = playedSpan(use);
  const notes = use?.keys.reduce((sum, each) => sum + each.notes, 0) ?? 0;
  const complete = programUsage(usage, program)?.complete ?? usage.complete;
  const uncertain = complete ? uncertainText(usage.uncertain ?? []) : null;
  return <div className={styles.players}>
    <div className={styles.usedHead}>
      <span>{names.length ? `Played by ${names.length.toLocaleString("en-US")} ${names.length === 1 ? "sound" : "sounds"}`
        : complete ? "No sequence plays it" : "No sequence known to play it"}</span>
      {span && <span title={`${use!.keys.length} keys`}>{notes.toLocaleString("en-US")} {notes === 1 ? "note" : "notes"} · {keySpan(span)}</span>}
    </div>
    {names.length > 0 && <ul className={styles.users}>
      {shown.map(name => {
        const sound = byName.get(name);
        return <li key={name}>
          <button type="button" className={styles.user} disabled={!showSound || !sound} onClick={() => sound && showSound?.(sound.soundId)}>
            {sound && <span className={panel.id}>{sound.soundId}</span>}
            <span className={styles.userName}>{name}</span>
            {sound && <TypePill type={sound.soundType} />}
          </button>
        </li>;
      })}
    </ul>}
    {shown.length < names.length && <button type="button" className={styles.link} onClick={() => setAll(true)}>
      Show all {names.length.toLocaleString("en-US")}</button>}
    {!complete && <p className={styles.incomplete}>{INCOMPLETE}</p>}
    {uncertain && <p className={styles.incomplete}>{uncertain}</p>}
  </div>;
}

/** Saves programs as DLS, SF2 or the platform's bank file (desktop.exportBankPrograms) */
function ExportPrograms({ archive, details, programs }: { archive: ArchiveDocument; details: BankDetails; programs: number[] }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const mounted = useMounted();
  const many = programs.length > 1;
  const what = many ? `${programs.length} programs` : `program ${programs[0]}`;
  async function save() {
    if (busy) return;
    setBusy(true);
    setNote(null);
    try {
      const result = await window.desktop.exportBankPrograms(archive.id, details.index, programs);
      if (!mounted.current || result === null) return;
      if ("error" in result) setNote({ text: `Couldn't export ${what}: ${result.error}`, error: true });
      else setNote({ text: `Saved ${result.paths.map(path => path.split(/[\\/]/).at(-1)).join(" and ")}.` });
    } catch (reason) {
      if (mounted.current) setNote({ text: `Couldn't export ${what}: ${errorMessage(reason)}`, error: true });
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  return <>
    <div className={styles.split}>
      <button type="button" className={styles.toolButton} disabled={busy} onClick={() => void save()}
        title={`Save as a DLS file (.dls) or a SoundFont (.sf2)${details.fileExtension ? `, or as a ${details.fileExtension} file with its waves` : ""}`}>
        {many ? `Export ${programs.length} programs…` : "Export program…"}</button>
    </div>
    {note && <p className={styles.status} data-error={note.error || undefined} role={note.error ? "alert" : "status"}>{note.text}</p>}
  </>;
}

/** The program numbers a program may move to, inclusive. JAudio banks keep drum sets at numbers of their own. */
function programRange(details: BankDetails, program: BankProgram): [number, number] {
  const numbers = details.programNumbers;
  if (numbers) return program.kind === "drum set" ? numbers.drumSets : numbers.instruments;
  return [0, LAST_PROGRAM];
}

/** The key after the program's highest, or C2 for drums when it fills the keyboard */
function nextKey(program: BankProgram): number {
  const high = Math.max(...program.regions.map(region => region.keys[1]));
  return high < 127 ? high + 1 : 36;
}

/** Draft of the settings the picked regions share. A setting they don't share starts empty and
    stays as each region has it unless typed in. */
function baselineOf(regions: readonly BankRegion[]): Draft {
  const text = (values: readonly number[]) => { const value = shared(values); return value === undefined ? "" : String(value); };
  const tunes = regions.map(region => tuneParts(region.tune));
  const ignores = shared(regions.map(region => region.ignoresNoteOff));
  const draft: Draft = {
    rootKey: text(regions.map(region => region.rootKey)),
    semitones: text(tunes.map(tune => tune.semitones)),
    cents: text(tunes.map(tune => tune.cents)),
    volume: text(regions.map(region => region.volume)),
    pan: text(regions.map(region => region.pan)),
    surroundPan: text(regions.map(region => region.surroundPan ?? 0)),
    alternateAssign: text(regions.map(region => region.alternateAssign)),
    interpolation: text(regions.map(region => region.interpolation)),
    ignoresNoteOff: ignores === undefined ? "mixed" : ignores,
  };
  for (const part of PARTS) draft[`entry.${part}`] = text(regions.map(region => region.envelope[part]));
  return draft;
}

function RegionForm({ archive, details, program, picked, regions, waves, onPick }: {
  archive: ArchiveDocument; details: BankDetails; program: BankProgram; picked: number[]; regions: BankRegion[]; waves: ReadonlyMap<number, BankWave>;
  onPick(indexes: number[]): void;
}) {
  const id = useId();
  const stores = storesOf(details, program);
  const locked = details.editProblem !== null;
  const baseline = useMemo(() => baselineOf(regions), [regions]);
  const [draft, setDraft] = useState<Draft>(baseline);
  // A drum key's effects, when the picked regions share them
  const effectsBaseline = useMemo(() => sharedEffects(regions), [regions]);
  const [effects, setEffects] = useState(effectsBaseline);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [notes, setNotes] = useState<string[]>([]);
  const mounted = useMounted();
  const pending = useRef(false);
  const snap = useEnvelopeSnap(archive, details, program, picked, setDraft);
  const baselineKey = JSON.stringify([baseline, effectsBaseline]);
  useEffect(() => { setDraft(baseline); setEffects(effectsBaseline); }, [baselineKey]);
  const effectsChanged = JSON.stringify(effects) !== JSON.stringify(effectsBaseline);
  const changed = Object.keys(baseline).some(key => draft[key] !== baseline[key]) || effectsChanged;
  const clear = () => { setError(""); setMessage(""); setNotes([]); };
  const set = (key: string, value: string | boolean) => { setDraft(current => ({ ...current, [key]: value })); clear(); };
  const reset = () => { setDraft(baseline); setEffects(effectsBaseline); clear(); };
  const releaseChanged = () => draft["entry.release"] !== baseline["entry.release"];
  // JAudio drum keys keep a release only some can be stored as
  const snapRelease = () => { if (stores.envelope === "release" && releaseChanged()) void snap(draft, regions[0]!.envelope); };

  /** The edits for each picked region, or what's wrong with the draft */
  function edits(draft: Draft): BankRegionEdit[] | string {
    const touched = (key: string) => draft[key] !== baseline[key];
    const number = (key: string, label: string): number | string | undefined => {
      if (!touched(key)) return undefined;
      const value = valueOf(draft, key);
      if (value === null) return key === "rootKey" ? `${label} needs a number from 0 to 127 or a note like C4.` : `${label} needs a number.`;
      const spec = [...SETTINGS, ...ENVELOPE].find(each => each.key === key);
      if (spec && !inRange(value, spec)) return `${label} needs a ${spec.kind === "int" ? "whole " : ""}number from ${spec.min ?? 0} to ${spec.max ?? FULL}.`;
      return value;
    };
    const fields: Partial<BankRegionEdit> = {};
    const envelope: Record<string, number> = {};
    for (const [key, label, field] of [["rootKey", "The root key", "rootKey"], ["volume", "The volume", "volume"], ["pan", "The pan", "pan"], ["surroundPan", "The surround pan", "surroundPan"],
      ["alternateAssign", "The key group", "alternateAssign"], ["interpolation", "The interpolation", "interpolation"]] as const) {
      const value = number(key, label);
      if (typeof value === "string") return value;
      if (value !== undefined) fields[field] = Math.round(value);
    }
    for (const part of PARTS) {
      const value = number(`entry.${part}`, `The ${part}`);
      if (typeof value === "string") return value;
      if (value !== undefined) envelope[part] = Math.round(value);
    }
    if (touched("ignoresNoteOff") && typeof draft.ignoresNoteOff === "boolean") fields.ignoresNoteOff = draft.ignoresNoteOff;
    const semitones = number("semitones", "The tune"), cents = number("cents", "The fine tune");
    if (typeof semitones === "string") return semitones;
    if (typeof cents === "string") return cents;
    return regions.map((region, at) => {
      const edit: BankRegionEdit = { region: picked[at]!, ...fields };
      // A region that keeps no release doesn't get one
      const parts = keepsRelease(stores, region, playsToEnd(draft)) ? envelope
        : Object.fromEntries(Object.entries(envelope).filter(([part]) => part !== "release"));
      if (Object.keys(parts).length) edit.envelope = parts;
      if (effectsChanged && effects) edit.effects = effects;
      if (semitones !== undefined || cents !== undefined) {
        const own = tuneParts(region.tune);
        edit.tune = tuneOf(semitones ?? own.semitones, cents ?? own.cents);
      }
      return edit;
    });
  }

  async function apply() {
    if (pending.current || !changed || locked) return;
    const problem = edits(draft);
    if (typeof problem === "string") { setError(problem); return; }
    pending.current = true;
    setBusy(true);
    clear();
    try {
      const snapped = stores.envelope === "release" && releaseChanged() ? await snap(draft, regions[0]!.envelope) : draft;
      if (!snapped) throw new Error("Couldn't read back the release.");
      const built = edits(snapped);
      if (typeof built === "string") { setError(built); return; }
      const result = await window.desktop.editBankRegions(archive.id, details.index, program.number, details.editRevision, built);
      if (!mounted.current) return;
      if ("error" in result) setError(result.error);
      else {
        setMessage(result.changed ? "Changes applied. Save the archive." : "No changes to apply.");
        setNotes(result.notes ?? []);
      }
    } catch (reason) {
      if (mounted.current) setError(errorMessage(reason));
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const row = (key: string, props: Omit<RowProps, "spec" | "draft" | "baseline" | "set" | "busy"> = {}) => {
    const spec = SETTINGS.find(each => each.key === key)!;
    return <Row key={key} spec={spec} draft={draft} baseline={baseline} set={set} busy={busy} locked={locked}
      lockedHint={details.editProblem ?? undefined} {...props} />;
  };
  const value = (key: string) => valueOf(draft, key);
  const mixed = (key: string) => baseline[key] === "" && draft[key] === "" ? "Mixed" : undefined;
  const surround = value("surroundPan");
  const root = value("rootKey"), volume = value("volume"), pan = value("pan"), semitones = value("semitones"), cents = value("cents");
  const group = value("alternateAssign");
  const envelopeSpecs = ENVELOPE.filter(spec => stores.hold || spec.key !== "entry.hold");
  const first = regions[0]!;
  const own = tuneParts(first.tune);
  const interpolation = String(draft.interpolation ?? "");
  // A typed note becomes its number once the field is left
  const tidyKey = (text: string) => { const key = parseKey(text); if (key !== null && String(key) !== text.trim()) set("rootKey", String(key)); };
  // Semitones with decimals move the fraction into the cents
  const tidyTune = (text: string) => {
    const typed = Number(text);
    if (!text.trim() || !Number.isFinite(typed) || Number.isInteger(typed)) return;
    const split = splitTune(typed, cents ?? own.cents);
    if (split) setDraft(current => ({ ...current, semitones: String(split.semitones), cents: String(split.cents) }));
  };
  const end = waveEnd(regions, waves, tuneOf(semitones ?? own.semitones, cents ?? own.cents));
  const variants = regions.length > 1 ? regions.map(region => region.envelope) : undefined;
  const releases = releaseKept(stores, regions, playsToEnd(draft));
  const locks = releases === "none" ? { release: `${details.platform} regions that play to the end keep no release.` } : undefined;

  const sharedKeys = stores.envelope === "release" && regions.some(region =>
    program.regions.filter(other => other.keys[0] === region.keys[0]).length > 1);
  const playing = stores.playsToEnd !== false || stores.alternateAssign || stores.interpolation;
  return <form id={id} className={view.settings} aria-label="Edit regions" noValidate
    onSubmit={event => { event.preventDefault(); void apply(); }}>
    {locked && <p className={view.note}>{details.editProblem}</p>}
    <section className={view.section}>
      <h4 className={view.heading}>Pitch</h4>
      {row("rootKey", {
        readout: mixed("rootKey") ?? (root === null ? "" : noteName(root)),
        parse: parseKey, commit: tidyKey, fallback: first.rootKey,
        ...stores.rootKey === false ? { locked: true, lockedHint: ROOT_KEY_HINT } : {},
      })}
      {stores.tune && <>
        {row("semitones", {
          readout: mixed("semitones") ?? (semitones === null || semitones === 0 ? "None" : `${semitones > 0 ? "+" : "−"}${Math.abs(semitones)} st`),
          idle: semitones === 0, commit: tidyTune, fallback: own.semitones,
          slider: { min: -OCTAVE, max: OCTAVE, at: number => number, value: place => String(Math.round(place)), mark: 0 },
        })}
        {row("cents", {
          readout: mixed("cents") ?? (cents === null || cents === 0 ? "None" : `${cents > 0 ? "+" : "−"}${Math.abs(cents).toLocaleString("en-US")} ¢`),
          idle: cents === 0, fallback: own.cents,
          slider: { min: -100, max: 100, at: number => number, value: place => String(Math.round(place)), mark: 0 },
        })}
      </>}
    </section>
    <section className={view.section}>
      <h4 className={view.heading}>Level</h4>
      {stores.volume && row("volume", {
        readout: mixed("volume") ?? (volume === null ? "" : volume === 0 ? "Silent" : `${Math.round(volume / FULL * 100)}%`),
        warn: volume !== null && volume > FULL, idle: volume === FULL, fallback: first.volume,
        slider: { min: 0, max: 255, at: number => number, value: place => String(Math.round(place)), mark: FULL, fill: 0 },
      })}
      {stores.pan !== false && row("pan", {
        readout: mixed("pan") ?? (pan === null ? "" : formatPan(Math.round(pan)) ?? "Center"), idle: pan === MIDDLE, fallback: first.pan,
        slider: { min: 0, max: 127, at: number => number, value: place => String(Math.round(place)), mark: MIDDLE },
      })}
      {stores.surroundPan && row("surroundPan", {
        readout: mixed("surroundPan") ?? (surround === null ? "" : surround === 0 ? "Front" : surround >= 127 ? "Back" : `${Math.round(surround / 127 * 100)}% back`),
        idle: surround === 0, fallback: first.surroundPan ?? 0,
      })}
    </section>
    {stores.envelope !== "none" && <section className={view.section}>
      <h4 className={view.heading}>Envelope</h4>
      {stores.envelope === "program" ? <div className={styles.split}>
        <span className={styles.muted}>Set for the whole program</span>
        <button type="button" className={styles.toolButton} onClick={() => onPick([])}>Edit envelope</button>
      </div> : <>
        {regions.some(region => region.envelopeTable) && <p className={view.note}>Approximate ADSR. Editing any value except release replaces the envelope table.</p>}
        <div onBlur={snapRelease} onPointerUp={snapRelease}>
          <EnvelopeRows specs={stores.envelope === "release" ? ENVELOPE.filter(spec => spec.key === "entry.release") : envelopeSpecs} draft={draft}
            baseline={baseline} set={set} busy={busy || locked} defaults={first.envelope} platform={details.platform} end={end} variants={variants}
            locks={locks} />
        </div>
        {releases === "some" && <p className={view.note}>Release changes only for regions that don't play to the end.</p>}
      </>}
    </section>}
    {sharedKeys && <p className={view.note}>{program.jaudio?.hint}</p>}
    {program.jaudio && stores.envelope !== "program" && program.jaudio.limits.random !== 0 && <section className={view.section}>
      <h4 className={view.heading}>Effects<span>{regions.length > 1 ? "The picked keys" : "The key"}</span></h4>
      {effects ? <EffectsEditor effects={effects} limits={program.jaudio.limits} disabled={busy || locked} onChange={next => { setEffects(next); clear(); }} />
        : <p className={view.note}>The picked keys have different effects. Pick one to change them.</p>}
    </section>}
    {playing && <section className={view.section}>
      <h4 className={view.heading}>Playing</h4>
      {stores.playsToEnd !== false && <label className={styles.check} title="The note plays its wave to the end, however short the game holds it, like a drum hit">
        <input type="checkbox" checked={draft.ignoresNoteOff === true} ref={element => { if (element) element.indeterminate = draft.ignoresNoteOff === "mixed"; }}
          disabled={busy || locked} onChange={event => set("ignoresNoteOff", event.target.checked)} />
        Plays to the end
      </label>}
      {stores.alternateAssign && row("alternateAssign", { readout: mixed("alternateAssign") ?? (group === 0 ? "None" : undefined), idle: group === 0,
        fallback: first.alternateAssign })}
      {stores.interpolation && <label className={styles.choice} title="How the console resamples the wave to the note's pitch. Polyphase sounds cleanest.">
        <span>Interpolation</span>
        <select value={interpolation} disabled={busy || locked} onChange={event => set("interpolation", event.target.value)}>
          {interpolation === "" && <option value="">Mixed</option>}
          {INTERPOLATIONS.map((label, index) => <option key={index} value={String(index)}>{label}</option>)}
        </select>
      </label>}
    </section>}
    <FormActions form={{ id, changed, busy, error, message, reset }} kind="bank">
      {notes.length > 0 && notes.map(note => <p key={note} role="status">{note}</p>)}
    </FormActions>
  </form>;
}

/** The effects the regions share, null when they differ */
function sharedEffects(regions: readonly BankRegion[]): JAudioEffect[] | null {
  const first = regions[0]?.effects ?? [];
  return regions.every(region => JSON.stringify(region.effects ?? []) === JSON.stringify(first)) ? first : null;
}

/** The draft's "Plays to the end", "mixed" while the picked regions keep their own */
const playsToEnd = (draft: Draft): boolean | "mixed" => typeof draft.ignoresNoteOff === "boolean" ? draft.ignoresNoteOff : "mixed";

/** A field's number. The root key also takes note names. */
const valueOf = (draft: Draft, key: string) => key === "rootKey" ? parseKey(String(draft[key] ?? "")) : numberOf(draft, key);

/** When the regions' wave ends in ms, played at pitch. null when it loops or its length isn't
    known. Also null when they play different waves. */
function waveEnd(regions: readonly BankRegion[], waves: ReadonlyMap<number, BankWave>, pitch: number): number | null {
  const number = shared(regions.map(region => region.wave));
  const wave = number === undefined ? undefined : waves.get(number);
  if (!wave || wave.kind !== "wave" || wave.loops !== false || !wave.sampleRate || !wave.sampleCount || !(pitch > 0)) return null;
  return wave.sampleCount / wave.sampleRate * 1000 / pitch;
}

/** What the picked regions play and whether the sequences play them. The play button and the
    wave's drawing play the first at its root key while held. */
function RegionHead({ archive, program, regions, waves, audition, velocity, usage }: {
  archive: ArchiveDocument; program: BankProgram; regions: BankRegion[]; waves: ReadonlyMap<number, BankWave>; audition: BankAudition; velocity: number;
  usage: BankUsage | null;
}) {
  const first = regions[0]!;
  const wave = waves.get(first.wave);
  const many = regions.length > 1;
  const sameWave = shared(regions.map(region => region.wave)) !== undefined;
  const drawn = useWavePreview(archive.id, sameWave ? wave : undefined);
  const voice = `inspector-${program.number}`;
  const held = useRef(false);
  const press = () => {
    if (held.current) return;
    held.current = true;
    audition.press(voice, program.number, auditionKey(first), auditionVelocity(first, velocity));
  };
  const release = () => { if (held.current) { held.current = false; audition.release(voice); } };
  const pointerDown = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    press();
  };
  const vel = velocitySpan(first.velocities);
  const played = usage ? regionsPlayed(usage, program, regions) : null;
  return <header className={styles.head}>
    <div className={styles.headRow}>
      <button type="button" className={styles.play} aria-label={`Play ${keySpan([auditionKey(first), auditionKey(first)])}`}
        title="Hold to play the region at its root key"
        onPointerDown={pointerDown} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}
        onKeyDown={event => { if ((event.key === " " || event.key === "Enter") && !event.repeat) { event.preventDefault(); press(); } }}
        onKeyUp={event => { if (event.key === " " || event.key === "Enter") release(); }} onBlur={release}>
        <SmallPlayIcon />
      </button>
      <div className={styles.headText}>
        <strong>{many ? `${regions.length} regions` : keySpan(first.keys)}{!many && vel ? <span className={styles.muted}> · velocity {vel}</span> : null}</strong>
        <span className={styles.muted} title={sameWave ? waveDetail(wave) : undefined}>
          Program {program.number} · {sameWave ? waveLabel(wave, first.wave) : `${new Set(regions.map(region => region.wave)).size} waves`}
        </span>
        {played && <span className={styles.usage} data-unplayed={played.unplayed || undefined}>{played.text}</span>}
      </div>
    </div>
    {/* Pointer only: the play button is the keyboard's way */}
    {drawn && <div className={styles.preview} aria-hidden="true"
      onPointerDown={pointerDown} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}>
      <WaveOverview wave={drawn} position={null} />
    </div>}
  </header>;
}

/** The region head's usage line, like "Played on 3 keys · 120 notes" or "Nothing plays 2 of them".
    null while nothing is known to play them. */
function regionsPlayed(usage: BankUsage, program: BankProgram, regions: readonly BankRegion[]): { text: string; unplayed: boolean } | null {
  const use = programUsage(usage, program);
  const indexes = regions.map(region => program.regions.indexOf(region));
  const silent = indexes.filter(index => regionUnused(use, index)).length;
  if (silent === regions.length) return { text: regions.length > 1 ? "Unused" : "Unused", unplayed: true };
  if (silent) return { text: `Nothing plays ${silent} of them`, unplayed: true };
  const keys = indexes.reduce((sum, index) => sum + (use?.regionKeys[index] ?? 0), 0);
  const notes = indexes.reduce((sum, index) => sum + (use?.regionNotes[index] ?? 0), 0);
  if (!keys) return null;
  // A velocity layer shares its keys' note counts with the other layers
  const layered = regions.some(region => velocitySpan(region.velocities) !== null);
  return { text: `Played on ${keys} ${keys === 1 ? "key" : "keys"}${layered ? "" : ` · ${notes.toLocaleString("en-US")} ${notes === 1 ? "note" : "notes"}`}`,
    unplayed: false };
}

// Drawn waves by archive id and then by the wave's place and shape. The shape stands in for the
// revision. Region edits don't change a wave and replacing its audio almost always changes its length.
const previews = archiveCache<Map<string, Promise<WavePreview | null>>>();

/** The wave's details with its peaks once the pick settles. null while it loads. Also null for
    PSG and noise and for a wave outside the wave archives. */
function useWavePreview(id: string, wave: BankWave | undefined): WavePreview | null {
  const archiveIndex = wave?.kind === "wave" ? wave.waveArchive?.index ?? null : null;
  const index = wave?.index ?? null;
  const key = archiveIndex === null || index === null ? null : `${archiveIndex}/${index}/${wave!.sampleCount}/${wave!.sampleRate}/${wave!.loops}`;
  const [shown, setShown] = useState<{ key: string; wave: WavePreview | null } | null>(null);
  useEffect(() => {
    if (key === null) return;
    let live = true;
    let kept = previews.get(id);
    if (!kept) { kept = new Map(); previews.set(id, kept); }
    const known = kept.get(key);
    const show = (answer: Promise<WavePreview | null>) => answer.then(found => { if (live) setShown({ key, wave: found }); }, () => {});
    if (known) { void show(known); return () => { live = false; }; }
    const timer = window.setTimeout(() => {
      const answer = window.desktop.getWavePreview(id, archiveIndex!, index!);
      kept.set(key, answer);
      while (kept.size > PREVIEWS_KEPT) kept.delete(kept.keys().next().value!);
      // A failed answer is asked again next time
      answer.catch(() => { if (kept.get(key) === answer) kept.delete(key); });
      void show(answer);
    }, PREVIEW_SETTLE_MS);
    return () => { live = false; window.clearTimeout(timer); };
  }, [id, key, archiveIndex, index]);
  return shown && shown.key === key ? shown.wave : null;
}

/** The bank's waves and the sounds that play it */
function BankSummary({ archive, details }: { archive: ArchiveDocument; details: BankDetails }) {
  const [more, setMore] = useState(0);
  const showSound = useShowSound(archive.id);
  const { showSounds } = useViewActions();
  const users = details.sounds;
  const usersShown = soundsShown(users.length, more);
  const archives = waveArchivesText(details.waveArchives);
  const sharing = sharedFileText(details);
  return <section className={view.section}>
    <h4 className={view.heading}>{details.name}<span>{details.error ? "" : bankSummary(details)}</span></h4>
    {archives && <p className={styles.line}><span className={styles.muted}>Waves from </span>{archives === "Its own" ? "its own file" : archives}</p>}
    {sharing && <p className={styles.line}>{sharing}</p>}
    <div className={styles.usedHead}>
      <span>Used by {details.soundCount.toLocaleString("en-US")} {details.soundCount === 1 ? "sound" : "sounds"}</span>
      {details.soundCount > 0 && details.named && <button type="button" className={styles.link}
        onClick={() => showSounds(archive.id, bankSoundsQuery(details.name))}>Show in list</button>}
    </div>
    {users.length > 0 && <ul className={styles.users}>
      {users.slice(0, usersShown).map(sound => <li key={sound.soundId}>
        <button type="button" className={styles.user} disabled={!showSound} onClick={() => showSound?.(sound.soundId)}>
          <span className={panel.id}>{sound.soundId}</span>
          <span className={styles.userName}>{sound.name}</span>
          {sound.slot > 0 && <span className={styles.muted}>bank {sound.slot}</span>}
          <TypePill type={sound.soundType} />
        </button>
      </li>)}
    </ul>}
    {usersShown < users.length && <button type="button" className={styles.link} onClick={() => setMore(value => value + 1)}>
      Show more</button>}
  </section>;
}
