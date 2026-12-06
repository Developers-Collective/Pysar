import type { CSSProperties } from "react";
import { plural } from "../../../core/wording/words";
import { FollowIcon, SmallChevronRightIcon, ToCodeIcon } from "../../../ui/icons";
import { storedAs } from "../navigatorModel";
import { trackChannels } from "../trackColors";
import { keysHeight, type Row } from "./drawingModel";
import styles from "./Score.module.css";
import { isBlackKey, keyName } from "./scoreModel";
import {
  CLOSE_ROLL,
  followLabel,
  followTitle,
  keysLabel,
  muteTitle,
  OPEN_ROLL,
  pianoKeyTitle,
  programLine,
  showInCode,
  soloTitle,
  trackLine,
  VELOCITY_TITLE,
} from "./scoreWords";

/**
 * The header of a track's lane: the track's number, its instrument and its
 * mute and solo buttons. An open lane also shows its piano keys.
 */
export function LaneHeader(props: {
  row: Row;
  narrow: boolean;
  muted: boolean;
  soloed: boolean;

  /** Whether the code follows this track. Pass onFollow to show the button. */
  followed: boolean;
  onFollow?(): void;
  onExpand(): void;
  onMute(): void;
  onSolo(): void;
  led(element: HTMLSpanElement | null): void;
  onKey(key: number): void;

  /**
   * Show where the track starts in the code. Only the sequence editor passes
   * this. Without onCode, the header leaves out its code button.
   */
  onCode?(): void;
}) {
  const { row, narrow, muted, soloed, followed, onFollow, onExpand, onMute, onSolo, led, onKey, onCode } = props;
  const { track } = row;

  // Some instruments play as one kind but the bank stores them as another.
  // Their program line says so: "Wave 12 (stored as a key split)".
  const programs = track.programs.map(
    each =>
      programLine(each.program, each.bank, each.label) +
      (each.label && each.stored ? ` (${storedAs(each.stored)})` : ""),
  );
  const hint = [
    trackLine(
      track.track,
      track.notes.length,
      track.notes.length ? { low: keyName(track.low), high: keyName(track.high) } : null,
    ),
    ...programs.slice(0, 8),
    row.expanded ? CLOSE_ROLL : OPEN_ROLL,
  ].join("\n");
  const keys = row.track.high - row.track.low + 1;
  const keyHeight = keysHeight(row) / keys;
  return (
    <div
      className={styles.header}
      data-expanded={row.expanded || undefined}
      data-muted={muted || undefined}
      data-odd={row.index % 2 || undefined}
      style={{ top: row.top, height: row.height, "--track": trackChannels(track.track) } as CSSProperties}
    >
      <button
        type="button"
        className={styles.name}
        data-score-expand={track.track}
        aria-expanded={row.expanded}
        title={hint}
        onClick={onExpand}
      >
        <span className={styles.swatch} />
        <span className={styles.led} ref={led} />
        <span className={styles.number}>{track.track}</span>
        {!narrow && <span className={styles.instrument}>{track.instrument}</span>}
        <SmallChevronRightIcon className={styles.chevron} />
      </button>
      {row.expanded && !narrow && (
        <span className={styles.facts}>
          <span>{plural(track.notes.length, "note")}</span>
          {track.notes.length > 0 && (
            <span>
              {keyName(track.low)}–{keyName(track.high)}
            </span>
          )}
          {track.programs.slice(0, 2).map(each => (
            <span key={`${each.bank}/${each.program}`} title={each.bank ?? "No bank"}>
              {"prg "}
              {each.program}
            </span>
          ))}
        </span>
      )}
      <span className={styles.mixer} data-active={muted || soloed || followed || undefined}>
        {onCode && (
          <button
            type="button"
            className={styles.toCode}
            aria-label={showInCode(track.track)}
            title={showInCode(track.track)}
            onClick={onCode}
          >
            <ToCodeIcon />
          </button>
        )}
        {onFollow && (
          <button
            type="button"
            className={styles.follow}
            aria-pressed={followed}
            aria-label={followLabel(track.track)}
            title={followTitle(track.track, followed)}
            onClick={onFollow}
          >
            <FollowIcon />
          </button>
        )}
        <button type="button" aria-pressed={muted} title={muteTitle(track.track, muted)} onClick={onMute}>
          M
        </button>
        <button type="button" aria-pressed={soloed} title={soloTitle(track.track, soloed)} onClick={onSolo}>
          S
        </button>
      </span>
      {row.expanded && (
        <div
          className={styles.keys}
          aria-label={keysLabel(track.track)}
          style={row.strip ? { bottom: row.strip } : undefined}
        >
          {Array.from({ length: keys }, (_, i) => track.high - i).map(key => (
            <button
              type="button"
              key={key}
              tabIndex={-1}
              className={styles.key}
              data-black={isBlackKey(key) || undefined}
              data-c={key % 12 === 0 || undefined}
              title={pianoKeyTitle(keyName(key))}
              style={{ top: (track.high - key) * keyHeight, height: keyHeight }}
              onPointerDown={event => {
                event.preventDefault();
                onKey(key);
              }}
            >
              {key % 12 === 0 && keyHeight * 12 >= 30 && (track.high - key) * keyHeight > 24 && (
                <span>{keyName(key)}</span>
              )}
            </button>
          ))}
        </div>
      )}
      {row.expanded && row.strip && (
        <span
          className={styles.velocities}
          style={{
            height: row.strip,
          }}
          title={VELOCITY_TITLE}
        >
          Velocity
        </span>
      )}
    </div>
  );
}
