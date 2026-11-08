import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { ArchiveDocument } from "../../shared/archives";
import type { EditResult, PlayerChoice, SettingLimits, SoundSettings } from "../../shared/details";
import { errorMessage, isMac } from "../common";
import { ResetIcon } from "../icons";
import { SidebarHeader } from "../shell/Sidebar";
import { useDiscardChanges, type DiscardTarget } from "./DiscardChanges";
import type { SoundPlayer } from "./SoundPlayer";
import { useMounted } from "./useMounted";
import styles from "./StreamInspector.module.css";

// Shared by the stream and wave entry editors. Settings live in a flat draft keyed by path
// ("volume", "sound3d.flags", "tracks.0.pan", "entry.pitch"). Also has patch building, the
// common fields and FormActions.

export type Draft = Record<string, string | boolean>;

export interface FieldSpec {
  key: string;
  label: string;
  kind: "int" | "float" | "bool";
  min?: number;
  max?: number;
  step?: number;
  hint?: string;
  /** Message for an out-of-range value, when the range alone doesn't explain it */
  invalid?: string;
  /** Adds a slider, for values tried by ear like volume */
  slider?: boolean;
  /** Also show hex, for values that are often bit flags */
  hex?: boolean;
}

const PAN_MODES = ["Dual", "Balance"];
export const PAN_CURVES = ["Square root", "Square root, 0 dB", "Square root, 0 dB clamped", "Sine/cosine", "Sine/cosine, 0 dB",
  "Sine/cosine, 0 dB clamped", "Linear", "Linear, 0 dB", "Linear, 0 dB clamped"];
const DECAY_CURVES: Record<number, string> = { 1: "Logarithmic", 2: "Linear" };
const SOUND_3D_FLAGS = [[1, "No 3D volume"], [2, "No 3D pan"], [4, "No 3D surround pan"], [8, "No 3D priority"], [16, "3D filter"]] as const;
const U32_MAX = 0xFFFFFFFF;
// Settings that don't change how a preview sounds. The player isn't restarted for them.
const SILENT = new Set(["playerId", "playerPriority", "remoteFilter", "actorPlayerId", "userParams", "frontBypass", "sound3d",
  "channelPriority", "releasePriorityFix", "gameSwitches"]);

/** Flattens settings into input strings keyed by path. Track channels are skipped. */
export function flatten(value: object, prefix = "", draft: Draft = {}): Draft {
  for (const [key, item] of Object.entries(value)) {
    const path = prefix + key;
    if (key === "channels" || item === null || item === undefined) continue;
    if (typeof item === "boolean") draft[path] = item;
    else if (typeof item === "number") draft[path] = String(item);
    else if (typeof item === "object") flatten(item as object, `${path}.`, draft);
  }
  return draft;
}

/** The patch of changed fields, or the first validation error */
export function buildPatch(specs: FieldSpec[], draft: Draft, baseline: Draft): { patch: Record<string, unknown> } | { error: string } {
  const patch: Record<string, unknown> = {};
  const values = new Map<string, number | boolean>();
  for (const spec of specs) {
    const value = parse(spec, draft[spec.key]);
    if (draft[spec.key] !== baseline[spec.key] && typeof value === "string") return { error: value };
    if (typeof value !== "string") values.set(spec.key, value);
  }
  for (const spec of specs) {
    if (draft[spec.key] === baseline[spec.key]) continue;
    const [first, second, third] = spec.key.split(".");
    if (first === "userParams" || first === "fxSends") {
      // Lists are sent whole, built from all their fields.
      const items = specs.filter(other => other.key.startsWith(`${first}.`)).map(other => values.get(other.key));
      if (items.some(item => typeof item !== "number")) return { error: `Enter whole numbers for ${spec.label.toLowerCase()}.` };
      patch[first] = items;
    } else if (first === "tracks") {
      const tracks = (patch.tracks ??= []) as Record<string, unknown>[];
      let track = tracks.find(each => each.index === Number(second));
      if (!track) tracks.push(track = { index: Number(second) });
      track[third!] = values.get(spec.key);
    } else if (second !== undefined) {
      ((patch[first!] ??= {}) as Record<string, unknown>)[second] = values.get(spec.key);
    } else patch[first!] = values.get(spec.key);
  }
  return { patch };
}

/** Parses a field. Returns an error message string when invalid. */
function parse(spec: FieldSpec, raw: string | boolean | undefined): number | boolean | string {
  if (spec.kind === "bool") return Boolean(raw);
  const text = String(raw ?? "").trim();
  const value = Number(text);
  const { min = 0, max = 127 } = spec;
  if (spec.kind === "int" && (!text || !Number.isInteger(value) || value < min || value > max))
    return spec.invalid ?? `Enter a whole number from ${min} to ${max} for ${spec.label}.`;
  if (spec.kind === "float" && (!text || !Number.isFinite(value) || value < min || value > max))
    return spec.invalid ?? `Enter a number from ${min} to ${max} for ${spec.label}.`;
  return value;
}

/** Specs for the common sound settings this platform stores */
export function soundSpecs(settings: SoundSettings, limits: SettingLimits): FieldSpec[] {
  const specs: FieldSpec[] = [
    { key: "volume", label: "Volume", kind: "int", max: 255, slider: true, hint: "127 is full volume; above it, up to about twice as loud." },
    { key: "playerPriority", label: "Priority", kind: "int", max: limits.maxPriority ?? 127, slider: true,
      hint: "Which sound plays when its player is full: the higher, the likelier." },
    { key: "playerId", label: "Player", kind: "int", max: U32_MAX },
    { key: "remoteFilter", label: "Remote filter", kind: "int", hint: "A low pass filter for the Wii Remote's speaker, 0 for off." },
    { key: "panMode", label: "Pan mode", kind: "int", max: PAN_MODES.length - 1 },
    { key: "panCurve", label: "Pan curve", kind: "int", max: PAN_CURVES.length - 1 },
    { key: "frontBypass", label: "Front speakers", kind: "bool", hint: "Plays on the front speakers directly, past the surround processing." },
    { key: "actorPlayerId", label: "Actor player", kind: "int", max: 3,
      hint: "Which of its four players (0 to 3) a character or object plays the sound on, when the game plays it for one. "
        + "Each player can be limited to a number of sounds at once, like one voice line per character." },
    { key: "sound3d.flags", label: "3D flags", kind: "int", max: U32_MAX },
    { key: "sound3d.decayCurve", label: "Decay curve", kind: "int", min: 1, max: 2 },
    { key: "sound3d.decayRatio", label: "Decay ratio", kind: "float", min: 0, max: 1, step: limits.decayRatioSteps ? 1 / limits.decayRatioSteps : 0.01,
      hint: "The volume left after each unit of distance: 0.5 halves it." },
    { key: "sound3d.dopplerFactor", label: "Doppler factor", kind: "int", max: 255, hint: "How much the pitch shifts as the sound moves, 32 is natural." },
    ...(settings.userParams ?? []).map((_, index): FieldSpec => ({ key: `userParams.${index}`, label: `User value ${index + 1}`, kind: "int", max: U32_MAX,
      hex: true, hint: USER_VALUE })),
    { key: "gameSwitches", label: "Game switches", kind: "int", max: limits.gameSwitches ?? U32_MAX, hex: true, hint: GAME_SWITCHES },
  ];
  return specs.filter(spec => has(settings, spec.key));
}

export function has(settings: object, key: string): boolean {
  let value: unknown = settings;
  for (const part of key.split(".")) {
    if (value === null || typeof value !== "object") return false;
    value = (value as Record<string, unknown>)[part];
  }
  return value !== undefined && value !== null;
}

/** Draft state for an entry's settings, applied as one edit */
export function useSettingsForm<T extends { soundId: number }>({ archive, details, specs, baseline, player, send, onEdited }: {
  archive: ArchiveDocument; details: T; specs: FieldSpec[]; baseline: Draft; player: SoundPlayer;
  send(patch: Record<string, unknown>): Promise<EditResult<T> | null>; onEdited(details: T): void;
}) {
  // The form's id. FormActions' Apply in the sidebar header submits it.
  const id = useId();
  const [draft, setDraft] = useState<Draft>(baseline);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const mounted = useMounted();
  const pending = useRef(false);
  useEffect(() => { if (!archive.dirty) setMessage(""); }, [archive.dirty]);
  const changed = specs.some(spec => draft[spec.key] !== baseline[spec.key]);
  function set(key: string, value: string | boolean) { setDraft(current => ({ ...current, [key]: value })); setError(""); setMessage(""); }
  function reset() { setDraft(baseline); setError(""); setMessage(""); }

  async function apply() {
    if (pending.current || !changed) return;
    const built = buildPatch(specs, draft, baseline);
    if ("error" in built) { setError(built.error); return; }
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await send(built.patch);
      if (!result || "error" in result) {
        if (mounted.current) setError(result && "error" in result ? result.error : "This archive is no longer available.");
        return;
      }
      if (result.changed && Object.keys(built.patch).some(key => !SILENT.has(key))) player.replay(archive.id, details.soundId);
      if (mounted.current) {
        onEdited(result.details);
        setMessage(result.changed ? "Changes applied. Save the archive." : "No changes to apply.");
      }
    } catch (reason) {
      if (mounted.current) setError(errorMessage(reason));
    } finally { pending.current = false; if (mounted.current) setBusy(false); }
  }
  // Reset the draft when the baseline changes after an edit or undo.
  const key = JSON.stringify(baseline);
  useEffect(() => { setDraft(baseline); }, [key]);
  return { id, draft, set, reset, changed, busy, error, message, apply };
}

interface FieldProps { spec: FieldSpec; draft: Draft; set(key: string, value: string | boolean): void; busy: boolean; locked?: boolean }

const LOCKED = "Safe mode keeps this for the game, which reads it. Turn safe mode off to change it.";
const USER_VALUE = "A number for the game's own code. The sound library stores it with the sound and hands it to the game, "
  + "but does nothing with it itself: each game decides what it means, often a category or flags.";
export const GAME_SWITCHES = "Bits of the sound's record in the sound table that the game reads, like whether a sound effect "
  + "ducks the music or a piece of music follows the rhythm. What each bit does is the game's.";

export function NumberField({ spec, draft, set, busy, locked }: FieldProps) {
  const { min = 0, max = 127 } = spec;
  const value = String(draft[spec.key] ?? "");
  const number = Number.isFinite(Number(value)) && value !== "" ? Math.min(max, Math.max(min, Number(value))) : min;
  // WebKit sliders don't draw a filled track, so CSS does it from --fill.
  const fill = { "--fill": `${max > min ? (number - min) / (max - min) * 100 : 0}%` } as CSSProperties;
  // Flag bits are easier to read in hex (4096 is 0x1000).
  const hex = spec.hex && /^\d+$/.test(value) && Number(value) > 9 ? `0x${Number(value).toString(16).toUpperCase()}` : null;
  return <label className={styles.field} title={locked ? `${spec.hint ? `${spec.hint}\n\n` : ""}${LOCKED}` : spec.hint}>
    <span>{spec.label}{hex && <small> {hex}</small>}</span>
    <input aria-label={spec.label} type="number" min={min} max={max} step={spec.step ?? (spec.kind === "float" ? 0.01 : 1)}
      value={value} disabled={busy || locked} onChange={event => set(spec.key, event.target.value)} />
    {spec.slider && <input aria-label={`${spec.label} slider`} type="range" min={min} max={max} step={spec.step ?? 1} tabIndex={-1}
      value={number} style={fill} disabled={busy || locked} onChange={event => set(spec.key, event.target.value)} />}
  </label>;
}

function ChoiceField({ spec, draft, set, busy, choices }: FieldProps & { choices: { value: number; label: string }[] }) {
  const value = String(draft[spec.key] ?? "");
  return <label className={styles.field} title={spec.hint}>
    <span>{spec.label}</span>
    <select aria-label={spec.label} value={value} disabled={busy} onChange={event => set(spec.key, event.target.value)}>
      {!choices.some(choice => String(choice.value) === value) && <option value={value}>Unknown ({value})</option>}
      {choices.map(choice => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
    </select>
  </label>;
}

export function CheckField({ spec, draft, set, busy }: FieldProps) {
  return <label className={styles.checkField} title={spec.hint}>
    <input type="checkbox" checked={Boolean(draft[spec.key])} disabled={busy} onChange={event => set(spec.key, event.target.checked)} /> {spec.label}
  </label>;
}

/** The top-level fields: volume, player and priority */
export function MainSoundFields({ specs, draft, set, busy, players }: { specs: FieldSpec[]; draft: Draft; set: FieldProps["set"]; busy: boolean; players: PlayerChoice[] }) {
  const spec = (key: string) => specs.find(each => each.key === key);
  const volume = spec("volume"), player = spec("playerId"), priority = spec("playerPriority");
  return <>
    {volume && <NumberField spec={volume} draft={draft} set={set} busy={busy} />}
    {player && <label className={`${styles.field} ${styles.playerField}`}><span>Player</span>
      <select aria-label="Player" value={String(draft.playerId)} disabled={busy || !players.length} onChange={event => set("playerId", event.target.value)}>
        {!players.some(choice => String(choice.id) === draft.playerId) && <option value={String(draft.playerId)}>Unknown player {String(draft.playerId)}</option>}
        {players.map(choice => <option key={choice.id} value={choice.id}>{choice.name} ({choice.id})</option>)}
      </select>
    </label>}
    {priority && <NumberField spec={priority} draft={draft} set={set} busy={busy} />}
  </>;
}

/** Folded sections for panning and output, 3D sound and game values. Safe mode locks the game
    values. */
export function MoreSoundFields({ specs, draft, set, busy, locked }: { specs: FieldSpec[]; draft: Draft; set: FieldProps["set"]; busy: boolean; locked: string[] }) {
  const spec = (key: string) => specs.find(each => each.key === key);
  const output = ["panMode", "panCurve", "remoteFilter", "frontBypass"].map(spec).filter(Boolean) as FieldSpec[];
  const sound3d = specs.filter(each => each.key.startsWith("sound3d."));
  const game = specs.filter(each => each.key === "actorPlayerId" || each.key === "gameSwitches" || each.key.startsWith("userParams."));
  const flags = Number(draft["sound3d.flags"]);
  const field = (each: FieldSpec): ReactNode => {
    if (each.kind === "bool") return <CheckField key={each.key} spec={each} draft={draft} set={set} busy={busy} />;
    if (each.key === "panMode") return <ChoiceField key={each.key} spec={each} draft={draft} set={set} busy={busy} choices={PAN_MODES.map((label, value) => ({ value, label }))} />;
    if (each.key === "panCurve") return <ChoiceField key={each.key} spec={each} draft={draft} set={set} busy={busy} choices={PAN_CURVES.map((label, value) => ({ value, label }))} />;
    if (each.key === "sound3d.decayCurve") return <ChoiceField key={each.key} spec={each} draft={draft} set={set} busy={busy}
      choices={Object.entries(DECAY_CURVES).map(([value, label]) => ({ value: Number(value), label }))} />;
    return <NumberField key={each.key} spec={each} draft={draft} set={set} busy={busy} locked={locked.includes(each.key.split(".")[0]!)} />;
  };
  return <>
    {output.length > 0 && <details className={styles.advanced}><summary>Panning and output</summary>{output.map(field)}</details>}
    {sound3d.length > 0 && <details className={styles.advanced}><summary>3D sound</summary>
      <fieldset disabled={busy} className={styles.trackChoices}>
        <legend>3D processing</legend>
        {SOUND_3D_FLAGS.map(([bit, label]) => <label key={bit}>
          <input type="checkbox" checked={Boolean(flags & bit)} onChange={() => set("sound3d.flags", String(flags ^ bit))} /> {label}
        </label>)}
      </fieldset>
      {sound3d.filter(each => each.key !== "sound3d.flags").map(field)}
    </details>}
    {/* Each field's hint explains it and the safe mode lock */}
    {game.length > 0 && <details className={styles.advanced}><summary>Game values</summary>{game.map(field)}</details>}
  </>;
}

/** What FormActions needs from useSettingsForm */
export interface FormState { id: string; changed: boolean; busy: boolean; error: string; message: string; reset(): void }

/** Apply and Reset in the sidebar header, plus the last edit's result below it.

    They sit in the header so they stay visible while the inspector scrolls. Apply submits the
    form by id, so Enter in a field applies. ⌘Enter (Ctrl+Enter) applies anywhere in the form,
    like on a checkbox or slider. Esc is left to close the sidebar. children render with an
    error, like a workaround. With nothing to apply the header offers Discard changes instead
    (DiscardChanges.tsx). */
export function FormActions({ form, kind, children, discard }: {
  form: FormState; kind: "stream" | "wave" | "sequence" | "bank"; children?: ReactNode; discard?: DiscardTarget;
}) {
  const { id, changed, busy, error, message, reset } = form;
  const mac = isMac();
  const discarding = useDiscardChanges(discard, changed || busy);
  useEffect(() => {
    const element = document.getElementById(id);
    if (!(element instanceof HTMLFormElement)) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const modifier = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (event.key !== "Enter" || !modifier || event.altKey || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      element.requestSubmit();
    };
    element.addEventListener("keydown", onKeyDown);
    return () => element.removeEventListener("keydown", onKeyDown);
  }, [id, mac]);
  return <SidebarHeader
    actions={(changed || busy) && <div className={styles.formActions} data-kind={kind}>
      {/* No Reset while the edit is in flight */}
      {!busy && <button type="button" className={styles.reset} aria-label="Reset" title="Reset settings" onClick={reset}><ResetIcon /></button>}
      <button type="submit" form={id} className={styles.apply} disabled={busy}
        title={`Apply the changes before switching sounds (${mac ? "⌘↩" : "Ctrl+Enter"})`}>{busy ? "Applying…" : "Apply"}</button>
    </div> || discarding.actions}
    notice={(error || message || children || discarding.notice) && <div className={styles.formNotice}>
      {error && <p role="alert">{error}</p>}
      {/* The discard question or its result replaces the last edit's message */}
      {message && !discarding.notice && <p role="status">{message}</p>}
      {children}
      {discarding.notice}
    </div>} />;
}
