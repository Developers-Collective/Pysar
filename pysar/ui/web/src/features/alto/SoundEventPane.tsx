import { useContext, useState, useSyncExternalStore } from "react";
import type { SoundEventDetails, SoundEventLayer, SoundEventStep } from "../../../shared/altoStructure";
import { SETTLE_MS, useHostFetch } from "../../core/useHostFetch";
import { count } from "../../core/wording/words";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import styles from "../../ui/itemViews/ListDetail.module.css";
import { DetailsPane, DetailsTitle, Fact, Facts, SoundLink } from "../../ui/itemViews/ListDetailParts";
import { ErrorDetails, useInlineError } from "../../ui/notify/ErrorDetails";
import { SectionHeading, useShowSound } from "../../ui/panel/PanelParts";
import panel from "../../ui/panel/panel.module.css";
import { SoundPlayerContext } from "../player/playerContext";
import { formatPlaybackTime } from "../player/playerTime";
import { noSnapshot, noSubscribe } from "./altoEventModel";
import { getSoundEvent, prepareSoundEventPreview } from "./altoHost";
import { decibels, stepKind, triggerText, weightShares } from "./altoStructureModel";
import { EVENT_PANE_HINTS, eventFailed, eventPaneLabel, missingCount, PLAYS_NO_RECORDING, showMore } from "./altoWords";
import tree from "./SoundEventPane.module.css";

/** Load and show the sound event at index in an Alto collection's events. */
export function SoundEventPane({ archive, index }: { archive: ArchiveTab; index: number }) {
  const answer = useHostFetch(`${archive.id}/${index}`, "", () => getSoundEvent(archive.id, index), {
    settle: SETTLE_MS,
  });
  const value = answer.value;
  if (!value || "error" in value || "pending" in value || "available" in value) {
    const problem = answer.error ?? (value && "error" in value ? value.error : null);
    return (
      <DetailsPane label="Event" busy={!problem}>
        {problem ? (
          <p className={styles.status} data-error="" role="alert">
            {eventFailed(problem)}
          </p>
        ) : (
          <p className={styles.aside} role="status">
            Loading…
          </p>
        )}
      </DetailsPane>
    );
  }
  return <EventDetails archive={archive} details={value} />;
}

interface PickedEventPreview {
  token: string;
  path: number[];
  layers: SoundEventLayer[];
  duration: number | null;
}

function EventDetails({ archive, details }: { archive: ArchiveTab; details: SoundEventDetails }) {
  const player = useContext(SoundPlayerContext);
  const state = useSyncExternalStore(player?.subscribe ?? noSubscribe, player?.getSnapshot ?? noSnapshot);
  const [seed, setSeed] = useState(0);
  const [picked, setPicked] = useState<PickedEventPreview | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useInlineError();
  const mine = Boolean(picked && state?.documentId === archive.id && state.selection.eventPreview === picked.token);
  const playable = details.recordings.some(recording => recording.soundId !== null);

  async function play(next: number) {
    if (!player || preparing) {
      return;
    }

    setPreparing(true);
    setError("");
    try {
      const preview = await prepareSoundEventPreview(archive.id, details.index, next);
      if (preview.error !== undefined) {
        setError(preview);
        return;
      }
      setSeed(next);
      setPicked({ token: preview.token, path: preview.path, layers: preview.layers, duration: preview.duration });
      await player.play(
        archive.id,
        {
          sound_id: -1,
          name: details.key,
          sound_type: "STRM",
          group_name: null,
          player_index: 0,
        },
        0,
        false,
        null,
        { eventPreview: preview.token },
      );
    } catch (reason) {
      setError(reason);
    } finally {
      setPreparing(false);
    }
  }

  const path = new Set(picked?.path ?? []);
  const missing = details.missing.length;
  return (
    <DetailsPane label={eventPaneLabel(details.key)}>
      <DetailsTitle name={details.key} label={details.key} index={details.index} />
      <Facts label="Event">
        <Fact label="User" hint={EVENT_PANE_HINTS.user}>
          {details.user}
          {!details.userNamed && <span className={styles.aside}>name hash</span>}
        </Fact>
        {details.triggers.length > 0 && (
          <Fact label="Starts on">
            {details.triggers.map((trigger, at) => (
              <span key={at} className={styles.tag}>
                {triggerText(trigger)}
              </span>
            ))}
          </Fact>
        )}
        {details.group && (
          <Fact label="Group" hint={EVENT_PANE_HINTS.group}>
            {details.group}
          </Fact>
        )}
        {details.distance && (
          <Fact label="Attenuation" hint="Its distance setting">
            {details.distance}
          </Fact>
        )}
        <Fact label="Recordings">
          {count(details.recordings.length)}
          {missing > 0 && <span data-tone="warning">{missingCount(missing)}</span>}
        </Fact>
      </Facts>

      <div className={tree.transport}>
        <button
          type="button"
          className={panel.button}
          data-primary=""
          disabled={!player || !playable || preparing}
          onClick={() => {
            void play(picked ? seed + 1 : seed);
          }}
        >
          {preparing ? "Preparing…" : picked ? "Play another" : "Play"}
        </button>
        {mine && (
          <button type="button" className={panel.button} onClick={() => player?.stop()}>
            Stop
          </button>
        )}
        {picked?.duration !== null && picked?.duration !== undefined && (
          <span className={styles.aside}>{formatPlaybackTime(picked.duration)}</span>
        )}
      </div>
      {error && (
        <div className={styles.status} data-error="" role="alert">
          <p>{error.message}</p>
          <ErrorDetails details={error.details} />
        </div>
      )}
      {picked && <PickedLayers archive={archive} layers={picked.layers} />}

      <section className={styles.section} aria-label="Structure">
        <SectionHeading title="Structure" hint={EVENT_PANE_HINTS.structure} />
        <ul className={tree.tree}>
          <Step archive={archive} step={details.tree} weight={null} path={path} />
        </ul>
      </section>
      <Recordings archive={archive} details={details} />
    </DetailsPane>
  );
}

function PickedLayers({ archive, layers }: { archive: ArchiveTab; layers: SoundEventLayer[] }) {
  return (
    <section className={styles.section} aria-label="Picked">
      <SectionHeading title="Picked" count={layers.length} />
      <table className={styles.table}>
        <colgroup>
          <col />
          <col
            style={{
              width: "18%",
            }}
          />
          <col
            style={{
              width: "14%",
            }}
          />
          <col
            style={{
              width: "14%",
            }}
          />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">Recording</th>
            <th scope="col" data-align="end">
              Volume
            </th>
            <th scope="col" data-align="end">
              Pitch
            </th>
            <th scope="col" data-align="end">
              Delay
            </th>
          </tr>
        </thead>
        <tbody>
          {layers.map((layer, at) => (
            <tr key={at}>
              <td title={layer.recording}>
                <SoundLink
                  archive={archive}
                  sound={{
                    soundId: layer.soundId,
                    name: layer.recording,
                    type: "STRM",
                  }}
                />
              </td>
              <td data-align="end">{decibels(layer.volume)}</td>
              <td data-align="end">{layer.pitch.toFixed(3)}</td>
              <td data-align="end">{layer.delay ? `${layer.delay.toFixed(2)} s` : "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/**
 * One step of the event tree, with its children nested below it.
 *
 * weight is the step's share of its parent's weights in percent, or null
 * when the step has no weight. path holds the calls of the steps that the
 * last Play picked. Those steps are highlighted.
 */
function Step({
  archive,
  step,
  weight,
  path,
}: {
  archive: ArchiveTab;
  step: SoundEventStep;
  weight: number | null;
  path: ReadonlySet<number>;
}) {
  const showSound = useShowSound(archive.id);
  const shares = weightShares(step.children);
  const name =
    step.kind === "recording" && step.recording ? (
      step.soundId !== null && showSound ? (
        <button type="button" className={styles.link} onClick={() => showSound(step.soundId!)}>
          {step.recording}
        </button>
      ) : (
        <span className={styles.unnamed} title="Not in this collection">
          {step.recording}
        </span>
      )
    ) : (
      <span>{step.key}</span>
    );
  return (
    <li>
      <div className={tree.step} data-picked={path.has(step.call) || undefined}>
        <span className={tree.kind}>{stepKind(step.kind)}</span>
        {name}
        {step.kind === "recording" && step.key !== step.recording && <span className={styles.aside}>{step.key}</span>}
        {step.property && <span className={styles.aside}>on {step.property}</span>}
        {step.target && <span className={styles.aside}>to {step.target}</span>}
        {weight !== null && <span className={styles.tag}>{weight}%</span>}
        {step.condition && <span className={styles.tag}>{step.condition}</span>}
        {step.settings.map(([label, value]) => (
          <span key={label} className={tree.setting}>
            {label} {value}
          </span>
        ))}
      </div>
      {step.children.length > 0 && (
        <ul>
          {step.children.map((child, at) => (
            <Step key={`${child.call}/${at}`} archive={archive} step={child} weight={shares[at] ?? null} path={path} />
          ))}
        </ul>
      )}
    </li>
  );
}

// How many recordings the section lists before its "Show 12 more" button.
const FIRST_RECORDINGS = 24;

function Recordings({ archive, details }: { archive: ArchiveTab; details: SoundEventDetails }) {
  const [all, setAll] = useState(false);
  const shown = all ? details.recordings : details.recordings.slice(0, FIRST_RECORDINGS);
  const more = details.recordings.length - shown.length;
  return (
    <section className={styles.section} aria-label="Recordings">
      <SectionHeading title="Recordings" count={details.recordings.length} hint={EVENT_PANE_HINTS.recordings} />
      {details.recordings.length === 0 ? (
        <p className={styles.aside}>{PLAYS_NO_RECORDING}</p>
      ) : (
        <ul className={tree.recordings}>
          {shown.map(recording => (
            <li key={recording.name}>
              {recording.soundId !== null ? (
                <SoundLink
                  archive={archive}
                  sound={{ soundId: recording.soundId, name: recording.name, type: "STRM" }}
                />
              ) : (
                <span className={styles.unnamed} title="Not in this collection">
                  {recording.name}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {more > 0 && (
        <button type="button" className={styles.link} onClick={() => setAll(true)}>
          {showMore(more)}
        </button>
      )}
      {details.missing.length > 0 && (
        <p className={styles.note} title={details.missing.join("\n")}>
          Missing: {details.missing.slice(0, 6).join(", ")}
          {details.missing.length > 6 ? ` and ${details.missing.length - 6} more` : ""}
        </p>
      )}
    </section>
  );
}
