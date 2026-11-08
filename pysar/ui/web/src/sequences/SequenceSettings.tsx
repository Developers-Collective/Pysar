import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { ArchiveDocument } from "../../shared/archives";
import { errorMessage, plural } from "../common";
import { CodeIcon, LockIcon, OpenIcon } from "../icons";
import type { SequenceDetails, SequenceEntryPatch, SequenceOverview } from "../../shared/sequences";
import { breakable } from "../sounds/InspectorParts";
import type { SoundPlayer } from "../sounds/SoundPlayer";
import { FormActions, GAME_SWITCHES, buildPatch, type Draft, type FieldSpec } from "../sounds/SoundSettingsFields";
import { Row, numberOf, type RowProps } from "../sounds/WaveFields";
import { revealStart } from "./editorReveal";
import { keyName } from "./score/scoreModel";
import type { OverviewState } from "./SequenceTimeline";
import { NO_INSTRUMENT, TRACKS, byNumber, reservedOf, sequenceFileName, trackHint, trackStyle, tracksOf } from "./sequenceFacts";
import styles from "../sounds/StreamInspector.module.css";
import view from "../sounds/StreamView.module.css";
import wave from "../sounds/WaveView.module.css";
import seq from "./SequenceView.module.css";

// The sequence inspector's settings form. Apply sends all changed fields as one edit.

const hex = (value: number) => `0x${value.toString(16).toUpperCase()}`;
const hexOf = (value: number | null) => value === null ? "" : hex(value);

const FULL = 127;
// The sound library's default priority.
const DEFAULT_PRIORITY = 64;
// Settings that don't change how a preview sounds. Changing them doesn't restart the player.
const SILENT = new Set(["playerId", "priority", "channelPriority", "releasePriorityFix", "gameSwitches"]);
const LOCKED = "Safe mode keeps this for the game, which reads it. Turn safe mode off to change it.";
// Other sounds of a shared file: shown at first, and at most.
const FEW = 8;
const MOST = 200;

const SPECS: FieldSpec[] = [
  { key: "volume", label: "Volume", kind: "int", max: 255, hint: "127 is full volume; above it, up to about twice as loud." },
  { key: "priority", label: "Priority", kind: "int", hint: "Which sound plays when its player is full: the higher, the likelier." },
  { key: "playerId", label: "Player", kind: "int", min: -1, max: 0xFFFFFFFF },
  { key: "channelPriority", label: "Channel priority", kind: "int",
    hint: "Which notes keep playing when the console runs out of voices: the higher, the likelier. 64 is the default." },
  { key: "releasePriorityFix", label: "Keep priority while fading out", kind: "bool",
    hint: "Its notes keep their channel priority during their release, rather than dropping to the lowest, so other notes don't cut them off." },
  { key: "gameSwitches", label: "Game switches", kind: "int", max: 0xFFFFFFFF, hex: true, hint: GAME_SWITCHES },
];

/** The form's initial values. Banks are keyed by slot ("bank.0"), with "" for none. */
function baselineOf(details: SequenceDetails): Draft {
  const draft: Draft = {
    volume: String(details.volume), priority: String(details.priority), playerId: String(details.playerId),
    channelPriority: String(details.channelPriority), entryLabel: details.entryLabel ?? "",
  };
  if (details.releasePriorityFix !== null) draft.releasePriorityFix = details.releasePriorityFix;
  if (details.gameSwitches !== null && details.gameSwitches !== undefined) draft.gameSwitches = String(details.gameSwitches);
  for (let slot = 0; slot < details.bankSlots; slot++) draft[`bank.${slot}`] = String(details.bankIds[slot] ?? "");
  return draft;
}

/** Draft state and apply for the settings form. A safe-mode refusal offers to turn safe mode off. */
function useSequenceForm({ archive, details, player, onEdited }: {
  archive: ArchiveDocument; details: SequenceDetails; player: SoundPlayer; onEdited(details: SequenceDetails): void;
}) {
  // FormActions' Apply button in the sidebar header submits the form by this id.
  const id = useId();
  const specs = useMemo(() => SPECS
    .filter(spec => spec.key !== "releasePriorityFix" || details.releasePriorityFix !== null)
    // Only JAudio sound tables have game switches. The host says how many bits.
    .filter(spec => spec.key !== "gameSwitches" || (details.gameSwitches !== null && details.gameSwitches !== undefined))
    .map(spec => spec.key === "gameSwitches" ? { ...spec, max: details.maxGameSwitches ?? 0xFFFFFFFF } : spec)
    // JAudio sound tables store priority in a byte.
    .map(spec => spec.key === "priority" ? { ...spec, max: details.maxPriority ?? 127 } : spec), [details]);
  const baseline = useMemo(() => baselineOf(details), [details]);
  const [draft, setDraft] = useState<Draft>(baseline);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [refused, setRefused] = useState(false);
  const mounted = useRef(false);
  const pending = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { if (!archive.dirty) setMessage(""); }, [archive.dirty]);
  // Reset the fields whenever the baseline changes (an edit or an undo).
  const key = JSON.stringify(baseline);
  useEffect(() => { setDraft(baseline); }, [key]);
  const changed = Object.keys(baseline).some(name => draft[name] !== baseline[name]);
  const banks = (from: Draft) => Array.from({ length: details.bankSlots }, (_, slot) => String(from[`bank.${slot}`] ?? ""));

  function set(name: string, value: string | boolean) {
    setDraft(current => ({ ...current, [name]: value }));
    setError(""); setMessage(""); setRefused(false);
  }
  function reset() { setDraft(baseline); setError(""); setMessage(""); setRefused(false); }

  async function apply() {
    if (pending.current || !changed) return;
    const built = buildPatch(specs, draft, baseline);
    if ("error" in built) { setError(built.error); return; }
    const patch = built.patch as SequenceEntryPatch;
    const chosen = banks(draft);
    if (chosen.some((bank, slot) => bank !== baseline[`bank.${slot}`])) patch.bankIds = chosen.map(bank => bank === "" ? null : Number(bank));
    if (draft.entryLabel !== baseline.entryLabel && draft.entryLabel) patch.entryLabel = String(draft.entryLabel);
    pending.current = true;
    setBusy(true); setError(""); setRefused(false);
    try {
      const result = await window.desktop.editSequenceEntry(archive.id, details.soundId, patch);
      if (!result || "error" in result) {
        if (mounted.current) {
          setError(result && "error" in result ? result.error : "Archive unavailable. Reopen it.");
          setRefused(Boolean(result && "error" in result && result.protected));
        }
        return;
      }
      if (result.changed && Object.keys(patch).some(name => !SILENT.has(name))) player.replay(archive.id, details.soundId);
      if (mounted.current) {
        onEdited(result.details);
        setMessage(result.changed ? "Changes applied. Save the archive." : "No changes to apply.");
      }
    } catch (reason) {
      if (mounted.current) setError(errorMessage(reason));
    } finally { pending.current = false; if (mounted.current) setBusy(false); }
  }

  /** Asks the host to turn safe mode off. The host confirms with the user first. */
  function allow() {
    void window.desktop.setSafeMode(archive.id, false).then(off => { if (off && mounted.current) { setRefused(false); setError(""); } });
  }
  return { id, specs, draft, baseline, set, reset, changed, busy, error, message, refused, apply, allow };
}

/** The sequence inspector's settings: start label, instruments, reserved tracks and sound parameters.

    After an edit the sound keeps playing from where it was with the new settings. Its length
    is recomputed because a start or bank change can affect it. */
export function SequenceSettings({ archive, details, overview, player, onEdited, onOpen, focus, onFocus }: {
  archive: ArchiveDocument; details: SequenceDetails; overview: OverviewState; player: SoundPlayer; onEdited(details: SequenceDetails): void;
  onOpen(): void; focus: number | null; onFocus(track: number | null): void;
}) {
  const form = useSequenceForm({ archive, details, player, onEdited });
  const { draft, baseline, set, busy } = form;
  const locked = (name: string) => details.protected?.includes(name) ?? false;
  const spec = (name: string) => form.specs.find(each => each.key === name);
  const row = (name: string, props: Omit<RowProps, "spec" | "draft" | "baseline" | "set" | "busy"> = {}) => {
    const found = spec(name);
    return found && <Row key={name} spec={found} draft={draft} baseline={baseline} set={set} busy={busy} locked={locked(name)} {...props} />;
  };
  const volume = numberOf(draft, "volume");
  const others = details.file?.sounds.filter(each => each.soundId !== details.soundId) ?? [];
  // The host sends at most MOST sounds. The file's count is the real total.
  const otherCount = Math.max(others.length, (details.file?.soundCount ?? 0) - 1);
  const fix = spec("releasePriorityFix");
  const current = String(draft.playerId);
  // Show FEW at first, up to MOST when expanded.
  const [all, setAll] = useState(false);

  // Reserved tracks are changed in the editor, opened at the start label's alloc_track.
  const change = details.status === "ready" ? () => { revealStart(archive.id, details.soundId); onOpen(); } : null;

  return <form id={form.id} className={view.settings} aria-label="Edit sequence sound" noValidate
    onSubmit={event => { event.preventDefault(); void form.apply(); }}>
    <section className={view.section}>
      <h4 className={view.heading}>
        <span className={`${seq.title} ${draft.entryLabel !== baseline.entryLabel ? wave.changed : ""}`}>Start{locked("entryLabel") && <LockIcon className={seq.lock} aria-label="Locked by safe mode" />}</span>
        <span>{plural(details.labels.length, "label")}{details.file ? ` in ${sequenceFileName(details)}` : ""}</span>
      </h4>
      {/* A read-only sequence can't move its start */}
      <Choice aria="Start label" value={String(draft.entryLabel)} changed={draft.entryLabel !== baseline.entryLabel} locked={locked("entryLabel")}
        busy={busy || !details.labels.length || Boolean(details.readOnly)} hint={`It starts at ${hex(details.entryOffset)} in its file`} onChange={value => set("entryLabel", value)}>
        {!details.entryLabel && <option value="" disabled>{hex(details.entryOffset)} · no label</option>}
        {(details.readOnly ? details.labels.filter(label => label === details.entryLabel) : details.labels)
          .map(label => <option key={label} value={label}>{label}</option>)}
      </Choice>
      {details.status === "ready"
        ? <button type="button" className={seq.open} onClick={onOpen}
          title={details.readOnly ? `Show its code, read-only. ${details.readOnly}` : `Edit its notes, timing and control flow as ${details.dialect ?? `${details.platform} MML`}`}>
          <CodeIcon /><span>Open in editor</span><span className={seq.dialect}>{details.readOnly ? "Listing" : details.dialect ?? `${details.platform} MML`}</span><OpenIcon className={seq.arrow} />
        </button>
        : <p className={seq.problem} role={details.status === "unsupported" ? "status" : "alert"}
          data-calm={details.status === "unsupported" || undefined}>{details.error ?? "Couldn't read sequence."}</p>}
      {others.length > 0 && <details className={seq.shared}>
        {/* DS sounds of an SSAR share its code and an edit rewrites it for all of them.
            Elsewhere an edited sound gets its own file. */}
        {details.file?.kind === "SSAR"
          ? <summary title={"Sounds that play this sequence archive (SSAR) from labels of their own.\nIn the editor its MML is the whole archive: applying an edit rewrites the archive for every sound of it, and each keeps starting at its label (their open drafts then load the new version). An edit that drops a label another sound starts at gives this sound a sequence of its own in the archive instead."}>
            Sequence archive <span>{plural(otherCount, "other sound")}</span>
          </summary>
          : <summary title={`Sounds that play the same file from labels of their own.${details.readOnly ? "" : "\nEditing the sequence gives this sound a file of its own; the others keep playing theirs."}`}>
            Shared file <span>{plural(otherCount, "other sound")}</span>
          </summary>}
        <ul className={seq.sharers}>
          {others.slice(0, all ? MOST : FEW).map(each => <li key={each.soundId} title={`Sound ${each.soundId}`}>
            <span className={seq.sharer}>{breakable(each.name)}</span><span className={seq.label}>{each.label ? breakable(each.label) : "No label"}</span>
          </li>)}
        </ul>
        {!all && otherCount > FEW && <button type="button" className={seq.all} onClick={() => setAll(true)}>Show all {otherCount.toLocaleString("en-US")}</button>}
        {all && otherCount > MOST && <p>And {(otherCount - MOST).toLocaleString("en-US")} more.</p>}
      </details>}
    </section>

    <section className={view.section}>
      <h4 className={view.heading}>Sound</h4>
      {row("volume", {
        readout: volume === null ? "" : volume === 0 ? "Silent" : `${Math.round(volume / FULL * 100)}%`,
        warn: volume !== null && volume > FULL,
        slider: { min: 0, max: 255, at: number => number, value: place => String(Math.round(place)), mark: FULL, fill: 0 },
      })}
      {row("priority", { idle: numberOf(draft, "priority") === DEFAULT_PRIORITY })}
      <Choice label="Player" value={current} changed={current !== baseline.playerId} locked={locked("playerId")} busy={busy || !details.players.length}
        hint="The player the game plays the sound on, which limits how many of its sounds play at once" onChange={value => set("playerId", value)}>
        {!details.players.some(each => String(each.id) === current) && <option value={current} disabled>{current === "-1" ? "None" : `Unknown player ${current}`}</option>}
        {details.players.map(each => <option key={each.id} value={each.id}>{each.name}</option>)}
      </Choice>
      {row("gameSwitches", { readout: hexOf(numberOf(draft, "gameSwitches")), idle: numberOf(draft, "gameSwitches") === 0 })}
    </section>

    <Instruments details={details} draft={draft} baseline={baseline} set={set} busy={busy} locked={locked("bankIds")} overview={overview}
      focus={focus} onFocus={onFocus} />

    <section className={view.section}>
      <h4 className={view.heading}>Voices</h4>
      {row("channelPriority", { idle: numberOf(draft, "channelPriority") === DEFAULT_PRIORITY })}
      {fix && <div className={wave.check}>
        <label className={`${styles.checkField} ${seq.checkLabel}`} title={locked(fix.key) ? `${fix.hint}\n\n${LOCKED}` : fix.hint} data-changed={draft[fix.key] !== baseline[fix.key] || undefined}>
          <input type="checkbox" checked={Boolean(draft[fix.key])} disabled={busy || locked(fix.key)} onChange={event => set(fix.key, event.target.checked)} /> {fix.label}
        </label>
      </div>}
      <ReservedTracks details={details} overview={overview.value} start={String(draft.entryLabel)} onChange={change} />
    </section>

    <FormActions kind="sequence" form={form} discard={{ archive, soundId: details.soundId, name: details.name, player }}>
      {form.refused && <button type="button" onClick={form.allow}>Turn off safe mode</button>}
    </FormActions>
  </form>;
}

/** A labeled select. The label sits above or beside it depending on room. Without one the section heading names it. */
function Choice({ label, aria, value, changed, locked, busy, hint, onChange, children }: {
  label?: string; aria?: string; value: string; changed: boolean; locked: boolean; busy: boolean; hint: string;
  onChange(value: string): void; children: ReactNode;
}) {
  return <label className={seq.choice} data-changed={changed || undefined} data-locked={locked || undefined} title={locked ? `${hint}\n\n${LOCKED}` : hint}>
    {label && <span className={seq.choiceLabel}>{label}{locked && <LockIcon className={seq.lock} aria-label="Locked by safe mode" />}</span>}
    <select aria-label={aria ?? label} value={value} disabled={busy || locked} onChange={event => onChange(event.target.value)}>{children}</select>
  </label>;
}

/** Bank slots, then each playing track with its instruments and key range in its score color. */
function Instruments({ details, draft, baseline, set, busy, locked, overview, focus, onFocus }: {
  details: SequenceDetails; draft: Draft; baseline: Draft; set(key: string, value: string): void; busy: boolean; locked: boolean;
  overview: OverviewState; focus: number | null; onFocus(track: number | null): void;
}) {
  const value = overview.value;
  const tracks = value ? byNumber(value) : [];
  const instruments = new Set(tracks.flatMap(track => track.programs.map(each => `${each.bank}/${each.program}`))).size;
  const one = details.bankSlots === 1;
  // Show slots up to the last used one plus one free slot. Most 3DS and Wii U sounds use one bank of four.
  const used = Array.from({ length: details.bankSlots }, (_, slot) => slot)
    .filter(slot => String(draft[`bank.${slot}`] ?? "") !== "" || String(baseline[`bank.${slot}`] ?? "") !== "");
  const shownSlots = Math.min(details.bankSlots, used.length ? Math.max(...used) + 2 : 1);
  return <section className={view.section}>
    <h4 className={view.heading} title={one ? "The bank supplies the instruments its tracks play, by their programs"
      : `Its tracks pick one of up to ${details.bankSlots} banks for their instruments, by their programs`}>
      Instruments {instruments > 0 && <span>{plural(instruments, "program")}</span>}
    </h4>
    <div className={seq.banks} data-slots={details.bankSlots}>
      {Array.from({ length: shownSlots }, (_, slot) => {
        const name = `bank.${slot}`;
        const chosen = String(draft[name] ?? "");
        return <Choice key={slot} label={one ? "Bank" : `Bank ${slot}`} value={chosen} changed={chosen !== baseline[name]} locked={locked} busy={busy}
          hint={one ? "The bank of the instruments" : `The bank of slot ${slot}, which tracks pick with bank_select`} onChange={next => set(name, next)}>
          {(!one || chosen === "") && <option value="" disabled={one}>None</option>}
          {details.banks.map(bank => <option key={bank.id} value={bank.id}>{bank.name}</option>)}
        </Choice>;
      })}
    </div>
    {overview.status === "pending" && !details.empty ? <ol className={seq.tracks} aria-label="Loading…">
      {[0, 1, 2].map(index => <li key={index} className={seq.waiting}><span /></li>)}
    </ol> : tracks.length > 0 && <ol className={seq.tracks} data-stale={overview.stale || undefined} onPointerLeave={() => onFocus(null)}>
      {tracks.map(track => {
        const [first, ...more] = track.programs;
        const range = track.lowKey === null || track.highKey === null ? "" : track.lowKey === track.highKey ? keyName(track.lowKey)
          : `${keyName(track.lowKey)}–${keyName(track.highKey)}`;
        const silent = first ? first.label === NO_INSTRUMENT || first.bank === null : false;
        return <li key={track.track} data-hot={focus === track.track || undefined} style={trackStyle(track.track)} title={trackHint(track)}
          onPointerEnter={() => onFocus(track.track)}>
          <span className={seq.swatch} />
          <span className={seq.number}>{track.track}</span>
          <span className={seq.program} data-silent={silent || undefined}>
            <span className={seq.kind}>{!first ? "No program" : first.bank === null ? "No bank" : first.label ?? "Instrument"}</span>
            {more.length > 0 && <span className={seq.more}>+{more.length}</span>}</span>
          <span className={seq.prg}>{first ? `prg\u00a0${first.program}` : ""}</span>
          <span className={seq.notes}>{plural(track.notes, "note")}</span>
          <span className={seq.range}>{range}</span>
        </li>;
      })}
    </ol>}
  </section>;
}

/** The player's sixteen tracks with the reserved ones highlighted. Read-only here.

    Filled cells play notes. Dashed cells are opened by the code but not reserved. The foot says
    where the reservation comes from. Changes happen in the editor. */
function ReservedTracks({ details, overview, start, onChange }: {
  details: SequenceDetails; overview: SequenceOverview | null; start: string; onChange: (() => void) | null;
}) {
  // An unapplied start label: show what that label would reserve (labelTracks).
  const other = details.labelTracks !== undefined && start !== "" && start !== (details.entryLabel ?? "");
  const plays = other ? new Set<number>() : new Set(overview?.tracks.map(track => track.track) ?? []);
  const reserved = other ? tracksOf(details.labelTracks![start] ?? 1) : reservedOf(details);
  const from = other ? startFrom(start, start in details.labelTracks!) : reservedFrom(details);
  // The game only plays opened tracks that are also reserved.
  const unreserved = other ? [] : details.unreservedTracks ?? [];
  const silenced = new Set(unreserved);
  const source = other ? null : details.reservedSource;
  const hint = ["The tracks it takes of its player while it plays.", from.hint,
    ...unreserved.length ? [`Its code opens ${unreserved.length === 1 ? `track ${unreserved[0]}` : `tracks ${unreserved.join(", ")}`} too, which stay silent in the game.`] : [],
    "Change them in the editor: by the alloc_track, or by starting at another label."].join("\n");
  return <div className={seq.reserved} title={hint}>
    <div className={seq.reservedHead} data-changed={other || undefined}><span>Reserved tracks</span>
      {onChange && <button type="button" className={seq.change} onClick={onChange}
        title={source?.fromAlloctrack ? `Open the sequence at the alloc_track of ${source.label}`
          : `Open the sequence at ${details.entryLabel ?? "where it starts"}, where an alloc_track can reserve more`}>Change in editor</button>}
    </div>
    <ol className={seq.cells}>
      {Array.from({ length: TRACKS }, (_, track) => {
        const on = reserved.includes(track);
        const state = on ? plays.has(track) ? "reserved, plays notes" : "reserved, plays no notes"
          : silenced.has(track) ? "its code opens it, but it isn't reserved: silent in the game" : "not reserved";
        return <li key={track} data-reserved={on || undefined} data-plays={on && plays.has(track) || undefined}
          data-unreserved={!on && silenced.has(track) || undefined} style={trackStyle(track)} title={`Track ${track}: ${state}`}>
          {track}
        </li>;
      })}
    </ol>
    <div className={seq.reservedFoot}>
      <span className={seq.count}>{reserved.length} of {TRACKS}</span> · {from.caption}
      {source?.custom && <span className={seq.custom} title={`The archive stores other tracks (${hex(details.allocatedTracks)}) than ${source.label} reserves, `
        + "as another tool left them. The game reserves the archive's"}>Custom</span>}
    </div>
  </div>;
}

/** Caption and hint for what an unapplied start label would reserve. */
function startFrom(label: string, alloctrack: boolean): { caption: ReactNode; hint: string } {
  return alloctrack ? { caption: <><code>alloc_track</code> at {breakable(label)}</>, hint: `Starting at ${label}, it reserves the tracks of the alloc_track there, once applied.` }
    : { caption: <>{breakable(label)} has no <code>alloc_track</code></>, hint: `Starting at ${label}, which has no alloc_track, it reserves track 0 alone, once applied.` };
}

/** Caption and hint for where the sound's reserved tracks come from. */
function reservedFrom(details: SequenceDetails): { caption: ReactNode; hint: string } {
  const source = details.reservedSource;
  const stored = hex(details.allocatedTracks);
  if (!source || source.label === null)
    return { caption: `Stored as ${stored}`, hint: `It starts where no label is, with the tracks the archive stores for it (${stored}).` };
  const label = source.label;
  if (!source.fromAlloctrack)
    return { caption: <>{breakable(label)} has no <code>alloc_track</code></>, hint: `${label} has no alloc_track, so it reserves track 0 alone.` };
  return {
    caption: <><code>alloc_track</code> at {breakable(label)}</>,
    hint: source.stored ? `The alloc_track at ${label} reserves them, which the archive stores with track 0 (${stored}) for the game to read.`
      : `The alloc_track at ${label} reserves them as it starts.`,
  };
}
