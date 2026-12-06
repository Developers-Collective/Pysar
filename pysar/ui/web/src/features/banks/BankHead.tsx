import type { BankDetails, BankRow } from "../../../shared/banks";
import { StageTitle } from "../../ui/itemViews/StageTitle";
import styles from "./BanksView.module.css";
import { bankSummary } from "./bankRegionWords";
import { sharedWaveArchives, waveArchivesTitle } from "./banksModel";

/** The rename of the picked bank's name in the bank's header. */
export interface BankRename {
  /** Whether the archive takes another name for the bank. */
  can: boolean;

  /** Whether the name is being edited, like right after New bank. */
  active: boolean;
  onActive(active: boolean): void;

  /** Rename the bank. Resolves with the refusal, or with null once renamed. */
  apply(name: string): Promise<string | null>;
}

/**
 * The bank workspace's header. It shows the bank's name and ID with a summary
 * of what the bank holds. The pencil after the ID renames the bank in place.
 * The bank's Export and Import buttons are in the toolbar, beside the region
 * player.
 *
 * ready is the bank's details, or null while they load. The summary needs
 * them. busy is set while an export or an import of the bank's file runs.
 */
export function BankHead({
  titleId,
  row,
  ready,
  busy,
  rename,
}: {
  /** The id of the heading, for the workspace's aria-labelledby. */
  titleId: string;
  row: BankRow;
  ready: BankDetails | null;
  busy: boolean;
  rename: BankRename;
}) {
  // A bank that carries its own waves says nothing about where they are.
  const summary = [...(ready && !ready.error ? bankSummary(ready) : []), sharedWaveArchives(row.waveArchives)].filter(
    Boolean,
  );

  return (
    <header className={styles.head}>
      <div className={styles.title}>
        <StageTitle
          name={row.named ? row.name : null}
          label={row.name}
          index={row.index}
          busy={busy}
          canRename={rename.can}
          renaming={rename.active}
          onRenaming={rename.onActive}
          onRename={rename.apply}
          headingId={titleId}
        />
        <span className={styles.summary} title={waveArchivesTitle(row.waveArchives)}>
          {summary.map(fact => (
            <span key={fact}>{fact}</span>
          ))}
        </span>
      </div>
    </header>
  );
}
