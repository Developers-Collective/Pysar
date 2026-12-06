import { type ReactNode, useState } from "react";
import type { PlayerDetails, PlayerSetting } from "../../../shared/players";
import { count } from "../../core/wording/words";
import buttons from "../../ui/Button.module.css";
import { PencilIcon, WarningIcon } from "../../ui/icons";
import { type Parsed, parseBytes, parseCount } from "../../ui/itemViews/listDetailModel";
import { changeLabel } from "../../ui/itemViews/listWords";
import { SectionHeading } from "../../ui/panel/PanelParts";
import { formatBytes } from "../details/useSoundDetails";
import { PlayerSoundLink } from "./PlayerSoundLink";
import styles from "./PlayerStage.module.css";
import { heapDemandState, type PlayerEdit } from "./playersModel";
import { BLOCKS_PLAYBACK, HEAP_NEED_HINT, needsFor } from "./playersWords";

/** The picked player's limits and what a change of them does. */
export interface PlayerLimitsProps {
  archiveId: string;
  details: PlayerDetails;
  busy: boolean;

  /** Whether the archive takes edits. A setting may still be display-only. */
  editable: boolean;
  edit: PlayerEdit;
}

/**
 * The player's Max sounds and Heap size on one label column. A pencil edits a
 * value in place as one undoable edit. Beside the heap, a meter compares it
 * with the largest heap that one of the player's sounds needs.
 */
export function PlayerLimits({ archiveId, details, busy, editable, edit }: PlayerLimitsProps) {
  const max = details.settings.find(setting => setting.key === "playableSoundCount");
  const heap = details.settings.find(setting => setting.key === "heapSize");
  const { playableSoundCount, heapSize } = details;
  if (!(max && playableSoundCount !== null) && !(heap && heapSize !== null)) {
    return null;
  }

  return (
    <section className={styles.section} aria-label="Limits">
      <SectionHeading title="Limits" />
      <div className={styles.limits}>
        {max && playableSoundCount !== null && (
          <LimitRow
            setting={max}
            value={playableSoundCount}
            shown={count(playableSoundCount)}
            busy={busy}
            editable={editable && max.editable}
            parse={text => parseCount(text, max.max, max.label)}
            onApply={value => edit({ playableSoundCount: value }, true)}
            aside={
              playableSoundCount === 0 &&
              details.sounds.count > 0 && (
                <span className={styles.blocked}>
                  <WarningIcon />
                  {BLOCKS_PLAYBACK}
                </span>
              )
            }
          />
        )}
        {heap && heapSize !== null && (
          <LimitRow
            setting={heap}
            value={heapSize}
            shown={heapSize ? formatBytes(heapSize) : "None"}
            busy={busy}
            editable={editable && heap.editable}
            parse={text => parseBytes(text, heap.max, heap.label)}
            onApply={value => edit({ heapSize: value }, true)}
            aside={<HeapDemand archiveId={archiveId} details={details} heapSize={heapSize} />}
          />
        )}
      </div>
    </section>
  );
}

interface LimitRowProps {
  setting: PlayerSetting;
  value: number;

  /** The value as the row shows it, like "20 KB". */
  shown: string;
  busy: boolean;
  editable: boolean;
  parse(text: string): Parsed;

  /** Apply a value. Resolves with the refusal, or with null once applied. */
  onApply(value: number): Promise<string | null>;

  /** What the row shows after the value, like what the sounds need of it. */
  aside?: ReactNode;
}

// One limit on the label column, with the setting's hint on its label. The
// pencil swaps the value for a one-line form. Escape and Cancel leave the
// value as it is.
function LimitRow({ setting, value, shown, busy, editable, parse, onApply, aside }: LimitRowProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const name = setting.label.toLowerCase();

  const close = () => {
    setDraft(null);
    setError("");
  };

  async function apply() {
    const parsed = parse(draft ?? "");
    if ("error" in parsed) {
      setError(parsed.error);
      return;
    }

    if (parsed.value === value) {
      close();
      return;
    }

    const refused = await onApply(parsed.value);
    if (refused) {
      setError(refused);
    } else {
      close();
    }
  }

  return (
    <div className={styles.limit}>
      <span className={styles.limitLabel} title={setting.hint}>
        {setting.label}
      </span>
      {draft === null ? (
        <div className={styles.limitValue}>
          <span className={styles.number}>{shown}</span>
          {editable && (
            <button
              type="button"
              className={styles.pencil}
              disabled={busy}
              aria-label={changeLabel(name)}
              title={changeLabel(name)}
              onClick={() => setDraft(String(value))}
            >
              <PencilIcon />
            </button>
          )}
          {aside}
        </div>
      ) : (
        <form
          className={styles.limitForm}
          onSubmit={event => {
            event.preventDefault();
            void apply();
          }}
        >
          <input
            className={styles.limitField}
            aria-label={setting.label}
            value={draft}
            autoFocus
            spellCheck={false}
            disabled={busy}
            aria-invalid={Boolean(error) || undefined}
            onChange={event => {
              setDraft(event.target.value);
              setError("");
            }}
            onKeyDown={event => {
              if (event.key === "Escape") {
                event.stopPropagation();
                close();
              }
            }}
          />
          <button type="submit" className={`${buttons.primary} ${buttons.sm}`} disabled={busy}>
            Apply
          </button>
          <button type="button" className={`${buttons.button} ${buttons.sm}`} disabled={busy} onClick={close}>
            Cancel
          </button>
          {error && (
            <p className={styles.limitError} role="alert">
              {error}
            </p>
          )}
        </form>
      )}
    </div>
  );
}

interface HeapDemandProps {
  archiveId: string;
  details: PlayerDetails;
  heapSize: number;
}

// The largest heap need and the sound that has it. DS stream players use no
// player heap. No meter is needed when groups load all files.
function HeapDemand({ archiveId, details, heapSize }: HeapDemandProps) {
  const needs = details.needs;
  if (!needs || details.plays === "streams" || !details.sounds.count) {
    return null;
  }

  const demand = heapDemandState(heapSize, needs);
  if (demand.status === "allGrouped") {
    return null;
  }

  // The meter and the need are separate items of the row, so the need moves
  // to the next line as a whole when the row is narrow.
  return (
    <>
      <span
        className={styles.meter}
        data-short={demand.status === "short" || undefined}
        title={HEAP_NEED_HINT}
        aria-hidden="true"
      >
        <span style={{ width: `${demand.ratio * 100}%` }} />
      </span>
      <span className={styles.demand} title={HEAP_NEED_HINT}>
        <span>{needsFor(formatBytes(needs.heap.size))}</span>
        {needs.heap.sound && <PlayerSoundLink archiveId={archiveId} sound={needs.heap.sound} />}
      </span>
    </>
  );
}
