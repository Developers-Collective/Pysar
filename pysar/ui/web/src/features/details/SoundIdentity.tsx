// The identity line under an inspector's title. Shared by the stream, wave and
// sequence inspectors.

import { createContext, useContext } from "react";
import type { SoundStateName } from "../../../shared/archives";
import { commandSpec, currentPlatform, titleOf } from "../../core/commands/commandTable";
import { STATE_LABELS } from "../../core/search/soundSearch";
import { PlatformIcon, SmallChevronDownIcon } from "../../ui/icons";
import {
  InspectedSoundContext,
  placeReveal,
  reasonOf,
  SoundStateIcon,
  stateHint,
  stateLabel,
  statesOf,
} from "../soundList/soundStates";
import styles from "./SoundIdentity.module.css";

const KINDS = { stream: "Stream", wave: "Wave", sequence: "Seq" } as const;

/**
 * A function that opens Convert below the badge it's called with.
 * InspectorHeader.tsx provides it where the sound can change its type. The
 * kind badge is then a button. Without a provider the badge is plain text.
 */
export const ChangeKindContext = createContext<((badge: HTMLElement) => void) | null>(null);

const stateClass = (state: SoundStateName): string =>
  `${styles.state}${state === "edited" ? "" : ` ${styles.iconOnly}`}`;

/**
 * The kind badge, the platform and format and then the sound's state icons
 * as the list shows them. The line reads like STREAM  Wii | BRSTM | v1.0. Its
 * tooltip puts the platform and the format on separate lines, like "Wii" and
 * "BRSTM files, version 1.0".
 *
 * The kind badge opens Convert where ChangeKindContext provides it.
 *
 * Pass empty to override the list's empty state. Details can know that a
 * sound is empty before the list does.
 */
export function SoundIdentity({
  kind,
  platform,
  extension,
  version,
  empty,
}: {
  kind: "stream" | "wave" | "sequence";
  platform: string;
  extension?: string;
  version?: string;
  empty?: string | null;
}) {
  const inspected = useContext(InspectedSoundContext);
  const changeKind = useContext(ChangeKindContext);
  const format = extension ? extension.replace(/^\./, "").toUpperCase() : null;
  const hint = [platform, format && `${format} files${version ? `, version ${version}` : ""}`]
    .filter(Boolean)
    .join("\n");
  const own = { ...inspected?.states };
  const emptyReason = empty !== undefined ? empty : (inspected?.empty ?? null);
  if (emptyReason) {
    own.empty = emptyReason;
  } else {
    delete own.empty;
  }
  const row = { states: own, empty: emptyReason };
  const states = statesOf(row);
  return (
    <span className={styles.identity} data-kind={kind}>
      {changeKind ? (
        <button
          type="button"
          className={`${styles.kind} ${styles.kindButton}`}
          aria-haspopup="menu"
          title={titleOf(commandSpec("sound.changeKind"), currentPlatform())}
          onClick={event => changeKind(event.currentTarget)}
        >
          {KINDS[kind]}
          <SmallChevronDownIcon />
        </button>
      ) : (
        <span className={styles.kind}>{KINDS[kind]}</span>
      )}
      <span className={styles.facts} title={hint}>
        {platform && (
          <span className={styles.platform} data-platform={platform}>
            <PlatformIcon platform={platform} />
            {platform}
          </span>
        )}
        {format && (
          <span className={styles.file}>
            <span className={styles.format}>{format}</span>
            {version && <span className={styles.version}>v{version}</span>}
          </span>
        )}
      </span>
      {/* Only Edited keeps its word. The others slide theirs out on hover. */}
      {states.map(state => (
        <span
          key={state}
          className={stateClass(state)}
          data-state={state}
          data-side="end"
          role="img"
          title={stateHint(state, reasonOf(row, state))}
          aria-label={stateLabel(state, reasonOf(row, state))}
          onPointerEnter={event => placeReveal(event.currentTarget)}
        >
          <span className={styles.stateFace}>
            <SoundStateIcon state={state} size={12} />
            <span className={styles.stateWord}>
              <span data-reveal-word="">{STATE_LABELS[state]}</span>
            </span>
          </span>
        </span>
      ))}
    </span>
  );
}
