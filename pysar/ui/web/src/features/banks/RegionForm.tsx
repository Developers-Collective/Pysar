import type { ArchiveDocument } from "../../../shared/archives";
import type { BankDetails, BankProgram, BankRegion, BankWave } from "../../../shared/banks";
import { count } from "../../core/wording/words";
import view from "../../ui/details/Details.module.css";
import { parseKey } from "../details/numberEntry";
import { FormActions } from "../details/SoundSettingsFields";
import { EnvelopeRows } from "../details/wave/EnvelopeRows";
import { Row, type RowProps } from "../details/wave/WaveFields";
import styles from "./BankInspector.module.css";
import { regionFormView } from "./bankInspectorModel";
import { ENVELOPE, FULL, MIDDLE, OCTAVE, SETTINGS } from "./bankRegionFields";
import { formatPan } from "./bankRegionWords";
import { keySpan, noteName } from "./banksModel";
import {
  EFFECTS_DIFFER,
  ENVELOPE_TABLE_NOTE,
  PLAYS_TO_END_TITLE,
  RELEASE_SOME,
  ROOT_KEY_HINT,
  rootOutsideNote,
  SET_FOR_PROGRAM,
} from "./banksWords";
import { InterpolationRow } from "./InterpolationRow";
import { EffectsEditor } from "./JAudioEffects";
import { rootOffset } from "./regionPlayerModel";
import { SettingsGroup } from "./SettingsGroup";
import { useRegionForm } from "./useRegionForm";

/**
 * The picked regions' settings as a form in sections. The envelope comes
 * first so its graph shows without scrolling. Pitch and level follow, then
 * how the regions play. A setting that the regions share shows its value,
 * and one that differs starts empty. Reset and Apply sit in the sidebar's
 * header.
 *
 * onProgramEnvelope opens the program's own envelope. A JAudio program keeps
 * one envelope for all its keys.
 */
export function RegionForm({
  archive,
  details,
  program,
  picked,
  regions,
  waves,
  onProgramEnvelope,
}: {
  archive: ArchiveDocument;
  details: BankDetails;
  program: BankProgram;
  picked: number[];
  regions: BankRegion[];
  waves: ReadonlyMap<number, BankWave>;
  onProgramEnvelope(): void;
}) {
  const form = useRegionForm({ archive, details, program, picked, regions });
  const shown = regionFormView(details, program, regions, waves, form.draft, form.baseline);
  const error = form.failure?.message ?? "";
  const effects = Boolean(program.jaudio && shown.stores.envelope !== "program" && program.jaudio.limits.random !== 0);

  // One picked region whose root key is none of its keys gets a note on how
  // its keys play the wave.
  const only = regions.length === 1 && shown.stores.rootKey !== false ? regions[0] : undefined;
  const outside = only ? rootOffset(only) : 0;
  const rootNote =
    only && outside !== 0
      ? rootOutsideNote(noteName(only.rootKey), keySpan(only.keys), outside, 2 ** (outside / 12))
      : null;

  const row = (key: string, props: Omit<RowProps, "spec" | "draft" | "baseline" | "set" | "busy"> = {}) => {
    const spec = SETTINGS.find(each => each.key === key)!;

    return (
      <Row
        key={key}
        spec={spec}
        draft={form.draft}
        baseline={form.baseline}
        set={form.set}
        busy={form.busy}
        locked={form.locked}
        lockedHint={details.editProblem ?? undefined}
        {...props}
      />
    );
  };

  return (
    <form
      id={form.id}
      className={view.settings}
      aria-label="Edit regions"
      noValidate
      onSubmit={event => {
        event.preventDefault();
        void form.apply();
      }}
    >
      {form.locked && <p className={view.note}>{details.editProblem}</p>}
      {shown.stores.envelope !== "none" && (
        <SettingsGroup name="Envelope">
          {shown.stores.envelope === "program" ? (
            <div className={styles.programEnvelope}>
              <span className={styles.muted}>{SET_FOR_PROGRAM}</span>
              <button type="button" onClick={onProgramEnvelope}>
                Edit program envelope
              </button>
            </div>
          ) : (
            <>
              {regions.some(region => region.envelopeTable) && <p className={view.note}>{ENVELOPE_TABLE_NOTE}</p>}
              <div onBlur={form.snapRelease} onPointerUp={form.snapRelease}>
                <EnvelopeRows
                  specs={
                    shown.stores.envelope === "release"
                      ? ENVELOPE.filter(spec => spec.key === "entry.release")
                      : shown.envelopeSpecs
                  }
                  draft={form.draft}
                  baseline={form.baseline}
                  set={form.set}
                  busy={form.busy || form.locked}
                  defaults={shown.first.envelope}
                  platform={details.platform}
                  end={shown.end}
                  variants={shown.variants}
                  locks={shown.locks}
                />
              </div>
              {shown.releases === "some" && <p className={view.note}>{RELEASE_SOME}</p>}
            </>
          )}
        </SettingsGroup>
      )}
      <SettingsGroup name="Pitch & level">
        {row("rootKey", {
          readout: shown.mixed("rootKey") ?? (shown.root === null ? "" : noteName(shown.root)),
          parse: parseKey,
          commit: form.tidyKey,
          fallback: shown.first.rootKey,
          ...(shown.stores.rootKey === false ? { locked: true, lockedHint: ROOT_KEY_HINT } : {}),
        })}
        {rootNote && <p className={view.note}>{rootNote}</p>}
        {shown.stores.tune && (
          <>
            {row("semitones", {
              readout:
                shown.mixed("semitones") ??
                (shown.semitones === null || shown.semitones === 0
                  ? "None"
                  : `${shown.semitones > 0 ? "+" : "−"}${Math.abs(shown.semitones)} st`),
              idle: shown.semitones === 0,
              commit: form.tidyTune,
              fallback: shown.own.semitones,
              slider: {
                min: -OCTAVE,
                max: OCTAVE,
                at: number => number,
                value: place => String(Math.round(place)),
                mark: 0,
              },
            })}
            {row("cents", {
              readout:
                shown.mixed("cents") ??
                (shown.cents === null || shown.cents === 0
                  ? "None"
                  : `${shown.cents > 0 ? "+" : "−"}${count(Math.abs(shown.cents))} ¢`),
              idle: shown.cents === 0,
              fallback: shown.own.cents,
              slider: { min: -100, max: 100, at: number => number, value: place => String(Math.round(place)), mark: 0 },
            })}
          </>
        )}
        {shown.stores.volume &&
          row("volume", {
            readout:
              shown.mixed("volume") ??
              (shown.volume === null
                ? ""
                : shown.volume === 0
                  ? "Silent"
                  : `${Math.round((shown.volume / FULL) * 100)}%`),
            warn: shown.volume !== null && shown.volume > FULL,
            idle: shown.volume === FULL,
            fallback: shown.first.volume,
            slider: {
              min: 0,
              max: 255,
              at: number => number,
              value: place => String(Math.round(place)),
              mark: FULL,
              fill: 0,
            },
          })}
        {shown.stores.pan !== false &&
          row("pan", {
            readout: shown.mixed("pan") ?? (shown.pan === null ? "" : (formatPan(Math.round(shown.pan)) ?? "Center")),
            idle: shown.pan === MIDDLE,
            fallback: shown.first.pan,
            slider: { min: 0, max: 127, at: number => number, value: place => String(Math.round(place)), mark: MIDDLE },
          })}
        {shown.stores.surroundPan &&
          row("surroundPan", {
            readout:
              shown.mixed("surroundPan") ??
              (shown.surround === null
                ? ""
                : shown.surround === 0
                  ? "Front"
                  : shown.surround >= 127
                    ? "Back"
                    : `${Math.round((shown.surround / 127) * 100)}% back`),
            idle: shown.surround === 0,
            fallback: shown.first.surroundPan ?? 0,
          })}
      </SettingsGroup>
      {shown.sharedKeys && <p className={view.note}>{program.jaudio?.hint}</p>}
      {shown.hasPlayingGroup && (
        <SettingsGroup name="Playing">
          {shown.stores.playsToEnd !== false && (
            <label className={styles.check} title={PLAYS_TO_END_TITLE}>
              <input
                type="checkbox"
                checked={form.draft.ignoresNoteOff === true}
                ref={element => {
                  if (element) {
                    element.indeterminate = form.draft.ignoresNoteOff === "mixed";
                  }
                }}
                disabled={form.busy || form.locked}
                onChange={event => form.set("ignoresNoteOff", event.target.checked)}
              />
              Plays to the end
            </label>
          )}
          {shown.stores.alternateAssign &&
            row("alternateAssign", {
              readout: shown.mixed("alternateAssign") ?? (shown.group === 0 ? "None" : undefined),
              idle: shown.group === 0,
              fallback: shown.first.alternateAssign,
            })}
          {shown.stores.interpolation && (
            <InterpolationRow
              value={shown.interpolation}
              changed={shown.interpolation !== String(form.baseline.interpolation ?? "")}
              disabled={form.busy || form.locked}
              onPick={value => form.set("interpolation", value)}
            />
          )}
        </SettingsGroup>
      )}
      {effects && program.jaudio && (
        <SettingsGroup name="Effects" note={regions.length > 1 ? "The picked keys" : "The key"}>
          {form.effects ? (
            <EffectsEditor
              effects={form.effects}
              limits={program.jaudio.limits}
              disabled={form.busy || form.locked}
              onChange={next => {
                form.setEffects(next);
                form.clear();
              }}
            />
          ) : (
            <p className={view.note}>{EFFECTS_DIFFER}</p>
          )}
        </SettingsGroup>
      )}
      <FormActions
        form={{
          id: form.id,
          changed: form.changed,
          busy: form.busy,
          error,
          errorDetails: form.failure?.details,
          message: form.message,
          reset: form.reset,
        }}
        kind="bank"
      >
        {form.notes.length > 0 &&
          form.notes.map(note => (
            <p key={note} role="status">
              {note}
            </p>
          ))}
      </FormActions>
    </form>
  );
}
