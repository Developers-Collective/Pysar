import { useState } from "react";
import type { ArchiveDocument } from "../../../../shared/archives";
import type { SequenceDetails } from "../../../../shared/sequences";
import { plural } from "../../../core/wording/words";
import view from "../../../ui/details/Details.module.css";
import { breakable } from "../../../ui/details/InspectorParts";
import type { SoundPlayer } from "../../player/SoundPlayer";
import { unreservedText, unreservedTitle } from "../../sequenceEditor/editorWords";
import { numberRanges } from "../../sequenceEditor/sequenceFacts";
import { FormActions } from "../SoundSettingsFields";
import styles from "../stream/StreamInspector.module.css";
import { numberOf, Row, type RowProps } from "../wave/WaveFields";
import wave from "../wave/WaveView.module.css";
import {
  absentPlayer,
  andMore,
  HINTS,
  SSAR_SHARED,
  sharedFile,
  sharerTitle,
  showAll,
  startOffset,
  UNREADABLE,
} from "./inspectorWords";
import { SequenceBanks } from "./SequenceBanks";
import { Choice } from "./SequenceChoice";
import type { OverviewState } from "./SequenceTimeline";
import seq from "./SequenceView.module.css";
import { DEFAULT_PRIORITY, FULL, hex, hexOf, useSequenceForm } from "./useSequenceForm";

// How many of the other sounds that share the sequence file show at first
// (FEW) and at most (MOST).
const FEW = 8;
const MOST = 200;

/**
 * A sequence's settings in Details: the start label and the sound's
 * parameters with its bank. The voice settings sit in a fold below.
 *
 * After an edit the sound keeps playing from where it was with the new
 * settings. Its length is recomputed because a start or bank change can affect
 * it.
 */
export function SequenceSettings({
  archive,
  details,
  overview,
  player,
  onEdited,
}: {
  archive: ArchiveDocument;
  details: SequenceDetails;
  overview: OverviewState;
  player: SoundPlayer;
  onEdited(details: SequenceDetails): void;
}) {
  const form = useSequenceForm({ archive, details, player, onEdited });
  const { draft, baseline, set, busy } = form;
  const spec = (name: string) => form.specs.find(each => each.key === name);
  const row = (name: string, props: Omit<RowProps, "spec" | "draft" | "baseline" | "set" | "busy"> = {}) => {
    const found = spec(name);
    return found && <Row key={name} spec={found} draft={draft} baseline={baseline} set={set} busy={busy} {...props} />;
  };
  const volume = numberOf(draft, "volume");
  const others = details.file?.sounds.filter(each => each.soundId !== details.soundId) ?? [];

  // The host sends at most MOST sounds. The file's count is the real total.
  const otherCount = Math.max(others.length, (details.file?.soundCount ?? 0) - 1);
  const fix = spec("releasePriorityFix");
  const current = String(draft.playerId);
  const unreserved = details.unreservedTracks ?? [];
  const voicesChanged = ["channelPriority", "releasePriorityFix"].some(key => draft[key] !== baseline[key]);

  // Show FEW at first, up to MOST when expanded.
  const [all, setAll] = useState(false);

  return (
    <form
      id={form.id}
      className={view.settings}
      aria-label="Edit sequence sound"
      noValidate
      onSubmit={event => {
        event.preventDefault();
        void form.apply();
      }}
    >
      <section className={view.section}>
        <h4 className={view.heading}>
          <span className={`${seq.title} ${draft.entryLabel !== baseline.entryLabel ? wave.changed : ""}`}>Start</span>
        </h4>
        {/* Read-only sequences cannot change their start label. */}
        <Choice
          aria="Start label"
          value={String(draft.entryLabel)}
          changed={draft.entryLabel !== baseline.entryLabel}
          busy={busy || !details.labels.length || Boolean(details.readOnly)}
          hint={startOffset(hex(details.entryOffset))}
          onChange={value => set("entryLabel", value)}
        >
          {!details.entryLabel && (
            <option value="" disabled>
              {hex(details.entryOffset)} (no label)
            </option>
          )}
          {(details.readOnly ? details.labels.filter(label => label === details.entryLabel) : details.labels).map(
            label => (
              <option key={label} value={label}>
                {label}
              </option>
            ),
          )}
        </Choice>
        {details.status !== "ready" && (
          <p
            className={seq.problem}
            role={details.status === "unsupported" ? "status" : "alert"}
            data-calm={details.status === "unsupported" || undefined}
          >
            {details.error ?? UNREADABLE}
          </p>
        )}
        {/* Track reservations are edited in the sequence editor. */}
        {unreserved.length > 0 && (
          <p className={seq.problem} title={unreservedTitle(numberRanges(unreserved))}>
            {unreservedText(unreserved.length)}
          </p>
        )}
        {others.length > 0 && (
          <details className={seq.shared}>
            {/* SSAR edits change shared code. Other formats copy on edit. */}
            {details.file?.kind === "SSAR" ? (
              <summary title={SSAR_SHARED}>
                Sequence archive <span>{plural(otherCount, "other sound")}</span>
              </summary>
            ) : (
              <summary title={sharedFile(Boolean(details.readOnly))}>
                Shared file <span>{plural(otherCount, "other sound")}</span>
              </summary>
            )}
            <ul className={seq.sharers}>
              {others.slice(0, all ? MOST : FEW).map(each => (
                <li key={each.soundId} title={sharerTitle(each.soundId, each.name)}>
                  <span className={seq.sharer}>{breakable(each.name)}</span>
                  <span className={seq.label}>{each.label ? breakable(each.label) : "No label"}</span>
                </li>
              ))}
            </ul>
            {!all && otherCount > FEW && (
              <button type="button" className={seq.all} onClick={() => setAll(true)}>
                {showAll(otherCount)}
              </button>
            )}
            {all && otherCount > MOST && <p>{andMore(otherCount - MOST)}</p>}
          </details>
        )}
      </section>

      <section className={view.section}>
        <h4 className={view.heading}>Sound</h4>
        {row("volume", {
          readout: volume === null ? "" : volume === 0 ? "Silent" : `${Math.round((volume / FULL) * 100)}%`,
          warn: volume !== null && volume > FULL,
          slider: {
            min: 0,
            max: 255,
            at: number => number,
            value: place => String(Math.round(place)),
            mark: FULL,
            fill: 0,
          },
        })}
        {row("priority", { idle: numberOf(draft, "priority") === DEFAULT_PRIORITY })}
        <Choice
          label="Player"
          value={current}
          changed={current !== baseline.playerId}
          busy={busy || !details.players.length}
          hint={HINTS.player}
          onChange={value => set("playerId", value)}
        >
          {!details.players.some(each => String(each.id) === current) && (
            <option value={current} disabled>
              {absentPlayer(current)}
            </option>
          )}
          {details.players.map(each => (
            <option key={each.id} value={each.id}>
              {each.name}
            </option>
          ))}
        </Choice>
        <SequenceBanks details={details} draft={draft} baseline={baseline} set={set} busy={busy} overview={overview} />
        {row("gameSwitches", {
          readout: hexOf(numberOf(draft, "gameSwitches")),
          idle: numberOf(draft, "gameSwitches") === 0,
        })}
      </section>

      {/* Voice settings are rarely changed, so start them folded. */}
      <section className={`${view.section} ${wave.more}`}>
        <details className={styles.advanced}>
          <summary className={voicesChanged ? wave.changed : undefined}>Voices</summary>
          {row("channelPriority", { idle: numberOf(draft, "channelPriority") === DEFAULT_PRIORITY })}
          {fix && (
            <div className={wave.check}>
              <label
                className={`${styles.checkField} ${seq.checkLabel}`}
                title={fix.hint}
                data-changed={draft[fix.key] !== baseline[fix.key] || undefined}
              >
                <input
                  type="checkbox"
                  checked={Boolean(draft[fix.key])}
                  disabled={busy}
                  onChange={event => set(fix.key, event.target.checked)}
                />{" "}
                {fix.label}
              </label>
            </div>
          )}
        </details>
      </section>

      <FormActions
        kind="sequence"
        form={form}
        discard={{
          archive,
          soundId: details.soundId,
          name: details.name,
          player,
        }}
      />
    </form>
  );
}
