import { useMemo } from "react";
import type { ArchiveDocument } from "../../../../shared/archives";
import type { StreamDetails } from "../../../../shared/details";
import type { SoundPlayer } from "../../player/SoundPlayer";
import { editStreamEntry } from "../detailsHost";
import {
  channelCountHint,
  channelsTitle,
  effectSendLabel,
  LOW_PASS_HINT,
  MAIN_SEND_HINT,
  NO_TRACK,
  PAN_HINT,
  PREVIEW_TRACKS,
  START_HINT,
  STREAM_PITCH_HINT,
  SURROUND_HINT,
} from "../fieldWords";
import { FormActions, MainSoundFields, MoreSoundFields, NumberField } from "../SoundSettingsFields";
import { type FieldSpec, flatten, has, soundSpecs } from "../soundSettingsModel";
import { useSettingsForm } from "../useSettingsForm";
import styles from "./StreamInspector.module.css";

// Effect bus letters as the official tools name them.
const BUSES = ["A", "B", "C", "D"];

/** Fields for the stream settings this platform stores. */
function streamSpecs(details: StreamDetails): FieldSpec[] {
  const { settings, limits } = details;
  const specs: FieldSpec[] = [
    { key: "trackFlags", label: "Tracks", kind: "int", min: 1, max: 2 ** limits.streamTracks - 1, invalid: NO_TRACK },
    {
      key: "channelCount",
      label: "Stream channels",
      kind: "int",
      max: limits.streamChannels,
      hint: channelCountHint(limits.streamChannels),
    },
    { key: "startPosition", label: "Start position", kind: "int", max: 0xffffffff, hint: START_HINT },
    { key: "pitch", label: "Pitch", kind: "float", min: 0.001, max: 16, hint: STREAM_PITCH_HINT },
    { key: "mainSend", label: "Main send", kind: "int", hint: MAIN_SEND_HINT },
    ...(settings.fxSends ?? []).map(
      (_, index): FieldSpec => ({
        key: `fxSends.${index}`,
        label: effectSendLabel(BUSES[index] ?? String(index + 1)),
        kind: "int",
      }),
    ),
    ...(settings.tracks ?? []).flatMap((track, index) =>
      (
        [
          { key: `tracks.${index}.volume`, label: "Volume", kind: "int", max: 255, slider: true },
          { key: `tracks.${index}.pan`, label: "Pan", kind: "int", slider: true, hint: PAN_HINT },
          { key: `tracks.${index}.surroundPan`, label: "Surround pan", kind: "int", hint: SURROUND_HINT },
          { key: `tracks.${index}.mainSend`, label: "Main send", kind: "int" },
          { key: `tracks.${index}.lpfFreq`, label: "Low pass filter", kind: "int", max: 64, hint: LOW_PASS_HINT },
        ] satisfies FieldSpec[]
      ).filter(spec => has(track, spec.key.split(".")[2]!)),
    ),
  ];
  return [
    ...soundSpecs(settings, limits),
    ...specs.filter(spec => spec.key.startsWith("tracks.") || has(settings, spec.key)),
  ];
}

/**
 * The form in Details that edits a stream sound's settings, like which tracks
 * play and how they're mixed. The audio of the stream file stays as it is.
 */
export function StreamEntryEditor({
  archive,
  details,
  player,
  onEdited,
}: {
  archive: ArchiveDocument;
  details: StreamDetails;
  player: SoundPlayer;
  onEdited(details: StreamDetails): void;
}) {
  const specs = useMemo(() => streamSpecs(details), [details]);
  const baseline = useMemo(() => flatten(details.settings), [details]);
  const form = useSettingsForm({
    archive,
    details,
    specs,
    baseline,
    player,
    onEdited,
    send: patch => editStreamEntry(archive.id, details.soundId, patch),
  });
  const { draft, set, busy } = form;
  const spec = (key: string) => specs.find(each => each.key === key);
  const field = (each: FieldSpec | undefined) =>
    each && <NumberField key={each.key} spec={each} draft={draft} set={set} busy={busy} />;
  const tracks = details.settings.tracks ?? [];
  const sends = specs.filter(each => each.key === "mainSend" || each.key.startsWith("fxSends."));
  const mask = Number(draft.trackFlags);

  // Offer the stream's tracks plus any others the mask turns on, up to the
  // platform's limit.
  const known = details.audio?.tracks ?? tracks;
  const choices = Math.min(
    details.limits.streamTracks,
    Math.max(known.length, 32 - Math.clz32(mask)) || details.limits.streamTracks,
  );

  return (
    <form
      id={form.id}
      aria-label="Edit stream sound"
      noValidate
      onSubmit={event => {
        event.preventDefault();
        void form.apply();
      }}
    >
      <MainSoundFields specs={specs} draft={draft} set={set} busy={busy} players={details.players} />
      {spec("trackFlags") && choices > 1 && (
        <div className={styles.maskSummary}>
          <div>
            <span>Tracks that play</span>
            <code>0x{mask.toString(16).toUpperCase()}</code>
          </div>
          <fieldset disabled={busy} className={styles.trackChoices}>
            <legend className={styles.hiddenLegend}>Tracks that play</legend>
            {Array.from({ length: choices }, (_, index) => (
              <label key={index} title={known[index] ? channelsTitle(known[index]!.channels) : "Not in the stream"}>
                <input
                  type="checkbox"
                  checked={Boolean(mask & (1 << index))}
                  onChange={() => set("trackFlags", String(mask ^ (1 << index)))}
                />{" "}
                Track
                {index + 1}
              </label>
            ))}
          </fieldset>
          <p>{PREVIEW_TRACKS}</p>
        </div>
      )}
      {(spec("channelCount") || spec("startPosition") || spec("pitch") || sends.length > 0) && (
        <details className={styles.advanced}>
          <summary>Stream</summary>
          {field(spec("channelCount"))}
          {field(spec("startPosition"))}
          {field(spec("pitch"))}
          {sends.map(field)}
        </details>
      )}
      {tracks.length > 0 && (
        <details className={styles.advanced}>
          <summary>Track mix</summary>
          {tracks.map((track, index) => (
            <fieldset key={index} className={styles.fieldGroup} disabled={busy}>
              <legend>
                Track {index + 1} <span>Channels {track.channels.map(channel => channel + 1).join(", ")}</span>
              </legend>
              {specs.filter(each => each.key.startsWith(`tracks.${index}.`)).map(field)}
            </fieldset>
          ))}
        </details>
      )}
      <MoreSoundFields specs={specs} draft={draft} set={set} busy={busy} />
      <FormActions
        form={form}
        kind="stream"
        discard={{ archive, soundId: details.soundId, name: details.name, player }}
      />
    </form>
  );
}
