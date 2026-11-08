import { useContext } from "react";
import { PlatformIcon } from "../icons";
import { InspectedSoundContext, placeReveal, reasonOf, SoundStateIcon, stateHint, stateLabel, statesOf } from "./soundStates";
import { STATE_LABELS } from "./soundSearch";
import styles from "./SoundIdentity.module.css";

// The identity line under an inspector's title. Shared by the stream, wave and sequence
// inspectors.

const KINDS = { stream: "Stream", wave: "Wave", sequence: "Seq" } as const;

/** Kind badge followed by platform and format (STREAM  Wii | BRSTM | v1.0). The hint spells it
    out. Then the sound's state icons as the list shows them (soundStates.tsx).

    empty overrides the list's empty state. The details can know it before the list does. */
export function SoundIdentity({ kind, platform, extension, version, empty }: {
  kind: "stream" | "wave" | "sequence"; platform: string; extension?: string; version?: string; empty?: string | null;
}) {
  const inspected = useContext(InspectedSoundContext);
  const format = extension ? extension.replace(/^\./, "").toUpperCase() : null;
  const hint = [platform, format && `${format} files${version ? `, version ${version}` : ""}`].filter(Boolean).join(" · ");
  const own = { ...inspected?.states };
  const emptyReason = empty !== undefined ? empty : inspected?.empty ?? null;
  if (emptyReason) own.empty = emptyReason;
  else delete own.empty;
  const row = { states: own, empty: emptyReason };
  const states = statesOf(row);
  return <span className={styles.identity} data-kind={kind}>
    <span className={styles.kind}>{KINDS[kind]}</span>
    <span className={styles.facts} title={hint}>
      <span className={styles.platform} data-platform={platform}><PlatformIcon platform={platform} />{platform}</span>
      {format && <span className={styles.file}>
        <span className={styles.format}>{format}</span>
        {version && <span className={styles.version}>v{version}</span>}
      </span>}
    </span>
    {/* Narrow, only the icons show and the word slides out on hover */}
    {states.map(state => <span key={state} className={styles.state} data-state={state} data-side="end" role="img"
      title={stateHint(state, reasonOf(row, state))} aria-label={stateLabel(state, reasonOf(row, state))}
      onPointerEnter={event => placeReveal(event.currentTarget)}>
      <span className={styles.stateFace}>
        <SoundStateIcon state={state} size={12} />
        <span className={styles.stateWord}><span data-reveal-word="">{STATE_LABELS[state]}</span></span>
      </span>
    </span>)}
  </span>;
}
