import type { AltoEventSummary, AltoProperty } from "../../../shared/altoEvents";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { formatPlaybackTime } from "../player/playerTime";
import { inputKind } from "./altoEventModel";
import {
  eventLabel,
  LIVE_NOTE,
  NO_ACTIVE_RECORDINGS,
  NO_MATCHING_RECORDINGS,
  propertyTitle,
  SNAPSHOT_NOTE,
  START_LIVE,
} from "./altoWords";
import styles from "./EventsView.module.css";
import { useEventPane } from "./useEventPane";

/**
 * Audition an Alto BGM event in either Live mode (applying property changes in
 * real time) or Initial selection mode (inspecting startup layer picks).
 */
export function EventPane({
  archive,
  event,
  globals,
}: {
  archive: ArchiveTab;
  event: AltoEventSummary;
  globals: AltoProperty[];
}) {
  const pane = useEventPane({ archive, event, globals });
  const { mode, liveState, detail } = pane;

  return (
    <article className={styles.detail} aria-label={eventLabel(event.name)}>
      <header>
        <small>{event.nodes} nodes</small>
        <h2>{event.name}</h2>
        <p>{mode === "live" ? LIVE_NOTE : SNAPSHOT_NOTE}</p>
      </header>

      <label className={styles.property}>
        <span>Playback mode</span>
        <select
          aria-label="Event playback mode"
          value={mode}
          onChange={e => {
            pane.stop();
            pane.setMode(e.target.value as "live" | "snapshot");
          }}
        >
          <option value="live">Live</option>
          <option value="snapshot">Initial selection</option>
        </select>
      </label>

      <fieldset className={styles.controls} disabled={pane.preparing}>
        <legend>{pane.liveActive ? "Live properties" : "Starting conditions"}</legend>
        {event.properties.map(property => (
          <PropertyInput
            key={property.id}
            property={property}
            value={pane.inputs[property.id]!}
            current={liveState?.properties[property.id]}
            onChange={pane.change}
            onFocus={pane.focus}
          />
        ))}
        <label className={styles.property}>
          <span>
            {"Random seed "}
            {pane.liveActive ? "(next start)" : ""}
          </span>
          <input
            type="number"
            min={0}
            max={0xffffffff}
            step={1}
            value={pane.seed}
            onChange={e => pane.setSeed(e.target.value)}
          />
        </label>
        <button type="button" onClick={pane.reset}>
          Reset properties
        </button>
        {globals.length > 0 && (
          <details className={styles.globals}>
            <summary>Global properties ({globals.length})</summary>
            <div className={styles.controls}>
              {globals.map(property => (
                <PropertyInput
                  key={property.id}
                  property={property}
                  value={pane.inputs[property.id]!}
                  current={liveState?.properties[property.id]}
                  onChange={pane.change}
                  onFocus={pane.focus}
                />
              ))}
            </div>
          </details>
        )}
      </fieldset>

      <div className={styles.transport}>
        <button
          type="button"
          disabled={!pane.canPlay}
          onClick={() => {
            void pane.play();
          }}
        >
          {pane.preparing
            ? "Preparing…"
            : mode === "live"
              ? pane.running
                ? "Restart live"
                : "Play live"
              : "Play selection"}
        </button>
        {pane.running && (
          <button type="button" onClick={pane.togglePause}>
            {pane.paused ? "Resume" : "Pause"}
          </button>
        )}
        <button type="button" disabled={!pane.mine && !pane.preparing} onClick={pane.stop}>
          Stop
        </button>
        {mode === "live" && liveState ? (
          <>
            <span role="status">{liveState.ended ? "Ended" : pane.paused ? "Paused" : "Live"}</span>
            <span>{formatPlaybackTime(liveState.elapsed)}</span>
          </>
        ) : (
          mode === "snapshot" &&
          detail?.duration !== null &&
          detail?.duration !== undefined && <span>{formatPlaybackTime(detail.duration)}</span>
        )}
      </div>

      {pane.errorText ? (
        <p className={styles.error} role="alert">
          {pane.errorText}
        </p>
      ) : pane.loadingSnapshot ? (
        <p role="status">Loading…</p>
      ) : null}

      {pane.problems.length > 0 && (
        <section className={styles.problems}>
          <h3>Playback problems</h3>
          <ul>
            {pane.problems.map((problem, i) => (
              <li key={i}>{problem}</li>
            ))}
          </ul>
        </section>
      )}
      {pane.warnings.length > 0 && (
        <section>
          <h3>Playback limits</h3>
          <ul>
            {pane.warnings.map((warning, i) => (
              <li key={i}>{warning}</li>
            ))}
          </ul>
        </section>
      )}

      {mode === "live" && (
        <section>
          <h3>Active recordings ({liveState?.active.length ?? 0})</h3>
          {liveState?.active.length ? (
            <table className={styles.layers}>
              <thead>
                <tr>
                  <th>Recording / node</th>
                  <th>Volume</th>
                </tr>
              </thead>
              <tbody>
                {liveState.active.map((layer, i) => (
                  <tr key={`${layer.nodeId}/${i}`}>
                    <td>
                      <strong>{layer.assetName}</strong>
                      <small>
                        {layer.key} / {layer.nodeId}
                      </small>
                    </td>
                    <td>{layer.volume.toFixed(3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p>{liveState ? NO_ACTIVE_RECORDINGS : START_LIVE}</p>
          )}
        </section>
      )}

      {mode === "snapshot" && detail && (
        <section>
          <h3>Selected recordings ({detail.layers.length})</h3>
          {detail.layers.length ? (
            <table className={styles.layers}>
              <thead>
                <tr>
                  <th>Recording</th>
                  <th>Volume</th>
                  <th>Pitch</th>
                </tr>
              </thead>
              <tbody>
                {detail.layers.map((layer, i) => (
                  <tr key={`${layer.key}/${i}`}>
                    <td title={layer.path ?? "Recording is missing"}>
                      <strong>{layer.assetName}</strong>
                      {layer.key !== layer.assetName && <small>{layer.key}</small>}
                    </td>
                    <td>{layer.volume.toFixed(3)}</td>
                    <td>{layer.pitch.toFixed(3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p>{NO_MATCHING_RECORDINGS}</p>
          )}
        </section>
      )}

      {pane.waiting.length > 0 && (
        <section>
          <h3>Waiting nodes</h3>
          <ul>
            {pane.waiting.map((node, i) => (
              <li key={i}>{node}</li>
            ))}
          </ul>
        </section>
      )}
    </article>
  );
}

/** Input control for one Alto event property (checkbox, text or number). */
export function PropertyInput({
  property,
  value,
  current,
  onChange,
  onFocus,
}: {
  property: AltoProperty;
  value: string;
  current?: boolean | number | string;
  onChange(id: string, value: string): void;
  onFocus(id: string, editing: boolean): void;
}) {
  const kind = inputKind(property);
  const label = `${property.name ?? property.id} (${property.kind})`;

  return (
    <label
      className={styles.property}
      title={propertyTitle(property.id, property.nameHash)}
      onFocus={() => onFocus(property.id, true)}
      onBlur={() => onFocus(property.id, false)}
    >
      <span>{label}</span>
      {kind === "Bool" ? (
        <input
          type="checkbox"
          checked={value === "true"}
          onChange={e => onChange(property.id, String(e.target.checked))}
        />
      ) : (
        <input
          type={kind === "String" ? "text" : "number"}
          step={kind === "Int" ? 1 : "any"}
          value={value}
          onChange={e => onChange(property.id, e.target.value)}
        />
      )}
      {current !== undefined && <small>Current: {String(current)}</small>}
    </label>
  );
}
