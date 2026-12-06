import type { BankProgram, BankRegion, BankUsage, BankWave } from "../../../shared/banks";
import view from "../../ui/details/Details.module.css";
import { TrashIcon } from "../../ui/icons";
import styles from "./BankInspector.module.css";
import { removeRegions } from "./bankEdits";
import { type BankCommands, regionsPlayed } from "./bankInspectorModel";
import { regionWaves, waveDetail } from "./bankRegionWords";
import { keySpan, shared, velocitySpan } from "./banksModel";
import { DELETE_REGION_TITLE, deleteRegionsLabel, programLabel, regionsLabel } from "./banksWords";

/**
 * The head of the Region tab: the picked regions' keys over their program
 * and whether the bank's sequences play them. A trash button deletes the
 * regions while the program keeps others.
 *
 * commands is null while the bank can't be changed. The head then has no
 * trash button, and it names the regions' wave because the Wave picker
 * under it is gone.
 */
export function RegionHead({
  program,
  picked,
  regions,
  waves,
  usage,
  commands,
}: {
  program: BankProgram;
  picked: number[];
  regions: BankRegion[];
  waves: ReadonlyMap<number, BankWave>;
  usage: BankUsage | null;
  commands: BankCommands | null;
}) {
  const first = regions[0]!;
  const many = regions.length > 1;
  const sameWave = shared(regions.map(region => region.wave)) !== undefined;
  const vel = velocitySpan(first.velocities);
  const played = usage ? regionsPlayed(usage, program, regions) : null;

  return (
    <header className={view.header}>
      <div className={styles.tabHead}>
        <h3 className={view.name}>
          {many ? regionsLabel(regions.length) : keySpan(first.keys)}
          {!many && vel && <span className={styles.after}>vel {vel}</span>}
        </h3>
        {commands && program.regions.length > regions.length && (
          <button
            type="button"
            className={styles.iconButton}
            aria-label={deleteRegionsLabel(regions.length)}
            title={DELETE_REGION_TITLE}
            onClick={() => commands.change(removeRegions(program, picked), many ? "Delete regions" : "Delete a region")}
          >
            <TrashIcon />
          </button>
        )}
      </div>
      <p className={styles.subtitle}>
        <span>{programLabel(program.number)}</span>
        {!commands && (
          <span title={sameWave ? waveDetail(waves.get(first.wave)) : undefined}>{regionWaves(regions, waves)}</span>
        )}
        {played && (
          <span className={styles.usage} data-unplayed={played.unplayed || undefined}>
            {played.text}
          </span>
        )}
      </p>
    </header>
  );
}
