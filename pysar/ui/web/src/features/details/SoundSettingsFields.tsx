import { type CSSProperties, type ReactNode, useEffect, useId } from "react";
import type { PlayerChoice } from "../../../shared/details";
import { isMac } from "../../core/common";
import { ResetIcon } from "../../ui/icons";
import { ErrorDetails } from "../../ui/notify/ErrorDetails";
import { SidebarHeader } from "../../ui/sidebar/Sidebar";
import { type DiscardTarget, useDiscardChanges } from "./DiscardChanges";
import { applyTitle, PAN_CURVES, sliderLabel, unknownValue } from "./fieldWords";
import { absentPlayer } from "./sequence/inspectorWords";
import {
  applies3D,
  DECAY_CURVES,
  type Draft,
  type FieldSpec,
  type FormState,
  PAN_MODES,
  SOUND_3D_EFFECTS,
} from "./soundSettingsModel";
import styles from "./stream/StreamInspector.module.css";

interface FieldProps {
  spec: FieldSpec;
  draft: Draft;
  set(key: string, value: string | boolean): void;
  busy: boolean;
}

/**
 * A number field for one setting, with a slider when the spec asks for one.
 * The draft keeps the text as typed until Apply checks it.
 */
export function NumberField({ spec, draft, set, busy }: FieldProps) {
  const { min = 0, max = 127 } = spec;
  const value = String(draft[spec.key] ?? "");
  const number = Number.isFinite(Number(value)) && value !== "" ? Math.min(max, Math.max(min, Number(value))) : min;

  // WebKit sliders don't draw a filled track, so CSS does it from --fill.
  const fill = { "--fill": `${max > min ? ((number - min) / (max - min)) * 100 : 0}%` } as CSSProperties;

  // Flag bits are easier to read in hex (4096 is 0x1000).
  const hex =
    spec.hex && /^\d+$/.test(value) && Number(value) > 9 ? `0x${Number(value).toString(16).toUpperCase()}` : null;
  return (
    <label className={styles.field} title={spec.hint}>
      <span>
        {spec.label}
        {hex && <small> {hex}</small>}
      </span>
      <input
        aria-label={spec.label}
        type="number"
        min={min}
        max={max}
        step={spec.step ?? (spec.kind === "float" ? 0.01 : 1)}
        value={value}
        disabled={busy}
        onChange={event => set(spec.key, event.target.value)}
      />
      {spec.slider && (
        <input
          aria-label={sliderLabel(spec.label)}
          type="range"
          min={min}
          max={max}
          step={spec.step ?? 1}
          tabIndex={-1}
          value={number}
          style={fill}
          disabled={busy}
          onChange={event => set(spec.key, event.target.value)}
        />
      )}
    </label>
  );
}

function ChoiceField({
  spec,
  draft,
  set,
  busy,
  choices,
}: FieldProps & { choices: { value: number; label: string }[] }) {
  const value = String(draft[spec.key] ?? "");
  return (
    <label className={styles.field} title={spec.hint}>
      <span>{spec.label}</span>
      <select
        aria-label={spec.label}
        value={value}
        disabled={busy}
        onChange={event => set(spec.key, event.target.value)}
      >
        {!choices.some(choice => String(choice.value) === value) && (
          <option value={value}>{unknownValue(value)}</option>
        )}
        {choices.map(choice => (
          <option key={choice.value} value={choice.value}>
            {choice.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A checkbox for one setting that is on or off. */
export function CheckField({ spec, draft, set, busy }: FieldProps) {
  return (
    <label className={styles.checkField} title={spec.hint}>
      <input
        type="checkbox"
        checked={Boolean(draft[spec.key])}
        disabled={busy}
        onChange={event => set(spec.key, event.target.checked)}
      />{" "}
      {spec.label}
    </label>
  );
}

/** Edit the sound's volume, player and priority. */
export function MainSoundFields({
  specs,
  draft,
  set,
  busy,
  players,
}: {
  specs: FieldSpec[];
  draft: Draft;
  set: FieldProps["set"];
  busy: boolean;
  players: PlayerChoice[];
}) {
  const spec = (key: string) => specs.find(each => each.key === key);
  const volume = spec("volume");
  const player = spec("playerId");
  const priority = spec("playerPriority");
  return (
    <>
      {volume && <NumberField spec={volume} draft={draft} set={set} busy={busy} />}
      {player && (
        <label className={`${styles.field} ${styles.playerField}`}>
          <span>Player</span>
          <select
            aria-label="Player"
            value={String(draft.playerId)}
            disabled={busy || !players.length}
            onChange={event => set("playerId", event.target.value)}
          >
            {!players.some(choice => String(choice.id) === draft.playerId) && (
              <option value={String(draft.playerId)}>{absentPlayer(String(draft.playerId))}</option>
            )}
            {players.map(choice => (
              <option key={choice.id} value={choice.id}>
                {choice.name} ({choice.id})
              </option>
            ))}
          </select>
        </label>
      )}
      {priority && <NumberField spec={priority} draft={draft} set={set} busy={busy} />}
    </>
  );
}

/**
/** Folded sections for panning and output, 3D sound and game values. */
export function MoreSoundFields({
  specs,
  draft,
  set,
  busy,
}: {
  specs: FieldSpec[];
  draft: Draft;
  set: FieldProps["set"];
  busy: boolean;
}) {
  const spec = (key: string) => specs.find(each => each.key === key);
  const output = ["panMode", "panCurve", "remoteFilter", "frontBypass"].map(spec).filter(Boolean) as FieldSpec[];
  const sound3d = specs.filter(each => each.key.startsWith("sound3d."));
  const game = specs.filter(
    each => each.key === "actorPlayerId" || each.key === "gameSwitches" || each.key.startsWith("userParams."),
  );
  const flags = Number(draft["sound3d.flags"]);
  const id = useId();
  const field = (each: FieldSpec): ReactNode => {
    if (each.kind === "bool") {
      return <CheckField key={each.key} spec={each} draft={draft} set={set} busy={busy} />;
    }

    if (each.key === "panMode") {
      return (
        <ChoiceField
          key={each.key}
          spec={each}
          draft={draft}
          set={set}
          busy={busy}
          choices={PAN_MODES.map((label, value) => ({
            value,
            label,
          }))}
        />
      );
    }
    if (each.key === "panCurve") {
      return (
        <ChoiceField
          key={each.key}
          spec={each}
          draft={draft}
          set={set}
          busy={busy}
          choices={PAN_CURVES.map((label, value) => ({
            value,
            label,
          }))}
        />
      );
    }
    if (each.key === "sound3d.decayCurve") {
      return (
        <ChoiceField
          key={each.key}
          spec={each}
          draft={draft}
          set={set}
          busy={busy}
          choices={Object.entries(DECAY_CURVES).map(([value, label]) => ({ value: Number(value), label }))}
        />
      );
    }
    return <NumberField key={each.key} spec={each} draft={draft} set={set} busy={busy} />;
  };
  return (
    <>
      {output.length > 0 && (
        <details className={styles.advanced}>
          <summary>Panning and output</summary>
          {output.map(field)}
        </details>
      )}
      {sound3d.length > 0 && (
        <details className={styles.advanced}>
          <summary>3D sound</summary>
          <div className={styles.checkGroup} role="group" aria-labelledby={`${id}-3d`}>
            <span id={`${id}-3d`}>3D affects</span>
            <div>
              {SOUND_3D_EFFECTS.map(effect => (
                <label key={effect.bit}>
                  <input
                    type="checkbox"
                    checked={applies3D(flags, effect)}
                    disabled={busy}
                    onChange={() => set("sound3d.flags", String(flags ^ effect.bit))}
                  />{" "}
                  {effect.label}
                </label>
              ))}
            </div>
          </div>
          {sound3d.filter(each => each.key !== "sound3d.flags").map(field)}
        </details>
      )}
      {game.length > 0 && (
        <details className={styles.advanced}>
          <summary>Game values</summary>
          {game.map(field)}
        </details>
      )}
    </>
  );
}

/**
 * Apply and Reset in the sidebar header, plus the last edit's result below it.
 *
 * They sit in the header so they stay visible while Details scrolls.
 * Apply submits the form by id, so Enter in a field applies. Mod+Enter
 * (details.apply) applies anywhere in the form, like on a checkbox or slider.
 * Esc is left to close the sidebar.
 *
 * children show below the error or the message, like the notes on what a
 * bank stores differently.
 *
 * With nothing to apply the header offers Discard changes for the sound in
 * discard. Without discard it offers nothing.
 */
export function FormActions({
  form,
  kind,
  children,
  discard,
}: {
  form: FormState;
  kind: "stream" | "wave" | "sequence" | "bank";
  children?: ReactNode;
  discard?: DiscardTarget;
}) {
  const { id, changed, busy, error, errorDetails, message, reset } = form;
  const mac = isMac();
  const discarding = useDiscardChanges(discard, changed || busy);
  useEffect(() => {
    const element = document.getElementById(id);
    if (!(element instanceof HTMLFormElement)) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      const modifier = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (event.key !== "Enter" || !modifier || event.altKey || event.shiftKey || event.isComposing) {
        return;
      }

      event.preventDefault();
      element.requestSubmit();
    };
    element.addEventListener("keydown", onKeyDown);
    return () => element.removeEventListener("keydown", onKeyDown);
  }, [id, mac]);
  return (
    <SidebarHeader
      actions={
        ((changed || busy) && (
          <div className={styles.formActions} data-kind={kind}>
            {!busy && (
              <button type="button" className={styles.reset} aria-label="Reset" title="Reset settings" onClick={reset}>
                <ResetIcon />
              </button>
            )}
            <button type="submit" form={id} className={styles.apply} disabled={busy} title={applyTitle()}>
              {busy ? "Applying…" : "Apply"}
            </button>
          </div>
        )) ||
        discarding.actions
      }
      notice={
        (error || message || children || discarding.notice) && (
          <div className={styles.formNotice}>
            {error && (
              <div role="alert">
                <p>{error}</p>
                <ErrorDetails details={errorDetails} />
              </div>
            )}
            {message && !discarding.notice && <p role="status">{message}</p>}
            {children}
            {discarding.notice}
          </div>
        )
      }
    />
  );
}
