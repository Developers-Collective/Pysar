import type { PlayerDetails, PlayerLack, PlayerShortfall } from "../../../shared/players";
import { plural } from "../../core/wording/words";
import { moreThan } from "../../ui/itemViews/listDetailModel";
import { moreLine } from "../../ui/itemViews/listWords";
import { SectionHeading, TypePill } from "../../ui/panel/PanelParts";
import { formatBytes } from "../details/useSoundDetails";
import { PlayerSoundLink } from "./PlayerSoundLink";
import styles from "./PlayerStage.module.css";
import {
  lacksChannels,
  NEEDS_UNKNOWN,
  noChannels,
  UNLOADED_HINT,
  UNLOADED_NOTE,
  UNPLAYABLE_HINT,
} from "./playersWords";

// The channel hardware that a sound's instruments can lack, by name.
const LACKS: Record<Extract<PlayerLack, "psg" | "noise">, string> = { psg: "PSG", noise: "noise" };

const isHardware = (lack: PlayerLack): lack is keyof typeof LACKS => lack in LACKS;

/** The picked player and whether its details are still loading. */
export interface PlayerChecksProps {
  archiveId: string;
  details: PlayerDetails;
  waiting: boolean;
}

/** List sounds with too few channels or files that do not fit the heap. */
export function PlayerChecks({ archiveId, details, waiting }: PlayerChecksProps) {
  if (!details.sounds.count) {
    return null;
  }

  const needs = details.needs;
  if (!needs) {
    return (
      <p className={styles.checked} role="status">
        {waiting ? "Loading…" : NEEDS_UNKNOWN}
      </p>
    );
  }

  if (!needs.unplayableCount && !needs.unloadedCount) {
    return null;
  }

  return (
    <>
      {needs.unplayableCount > 0 && (
        <section className={styles.section} aria-label="Too few channels">
          <SectionHeading title="Too few channels" count={needs.unplayableCount} hint={UNPLAYABLE_HINT} />
          <ShortfallTable archiveId={archiveId} rows={needs.unplayable} total={needs.unplayableCount} need="channels" />
        </section>
      )}
      {needs.unloadedCount > 0 && (
        <section className={styles.section} aria-label="Not loaded by groups">
          <SectionHeading title="Not loaded by groups" count={needs.unloadedCount} hint={UNLOADED_HINT} />
          <p className={styles.tableNote}>{UNLOADED_NOTE}</p>
          <ShortfallTable archiveId={archiveId} rows={needs.unloaded} total={needs.unloadedCount} need="heap" />
        </section>
      )}
    </>
  );
}

interface ShortfallTableProps {
  archiveId: string;
  rows: readonly PlayerShortfall[];

  /** The number of all such sounds. rows may hold only the first of them. */
  total: number;
  need: "channels" | "heap";
}

// The sounds that need more than their player gives, with what each needs.
// A row's tooltip explains its shortfall. When the host sent only the first
// of them, a line under the table says how many more there are.
function ShortfallTable({ archiveId, rows, total, need }: ShortfallTableProps) {
  const more = moreThan(total, rows.length);

  return (
    <>
      <div
        className={styles.table}
        role="table"
        aria-label={need === "channels" ? "Too few channels" : "Not loaded by groups"}
      >
        <div className={styles.tableHead} role="row">
          <span role="columnheader" data-align="end" aria-label="ID">
            #
          </span>
          <span role="columnheader">Type</span>
          <span role="columnheader">Sound</span>
          <span role="columnheader" data-align="end">
            Needs
          </span>
        </div>
        {rows.map(lack => (
          <div key={lack.sound.soundId} className={styles.tableRow} role="row" title={lack.messages.join("\n")}>
            <span role="cell" data-align="end" className={styles.tableId}>
              #{lack.sound.soundId}
            </span>
            <span role="cell">
              <TypePill type={lack.sound.type} />
            </span>
            <span role="cell">
              <PlayerSoundLink archiveId={archiveId} sound={lack.sound} nameOnly />
              {need === "channels" &&
                lack.lacks.filter(isHardware).map(kind => (
                  <span key={kind} className={styles.lack} title={lacksChannels(LACKS[kind])}>
                    {noChannels(LACKS[kind])}
                  </span>
                ))}
            </span>
            <span
              role="cell"
              data-align="end"
              data-short={(need === "channels" && lack.lacks.includes("channels")) || undefined}
            >
              {need === "heap" ? formatBytes(lack.heap) : lack.channels ? plural(lack.channels, "channel") : "–"}
            </span>
          </div>
        ))}
      </div>
      {more && <p className={styles.more}>{moreLine(more, false)}</p>}
    </>
  );
}
