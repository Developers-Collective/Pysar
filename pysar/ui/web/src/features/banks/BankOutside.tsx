import type { ReactElement } from "react";
import type { BankDetails, BankProgram } from "../../../shared/banks";
import { SidebarTakeover } from "../../ui/sidebar/Sidebar";
import { BankInspector } from "./BankInspector";
import styles from "./BankInspector.module.css";
import type { BankFileActions, BankInspectorProps } from "./bankInspectorModel";
import { RegionPlayer } from "./RegionPlayer";
import type { BankPicks } from "./useBankWorkspace";

/**
 * What the Banks view shows outside its own area.
 *
 * Details in the right sidebar shows the picked region, program and bank in
 * tabs, under the plain title Details. It stays while the view shows a bank.
 * While another bank loads, the previous bank's details stay there dimmed.
 * The toolbar's region player plays the picked region.
 */
export function BankOutside({
  details,
  stale,
  status,
  shown,
  picks,
  files,
  ...inspector
}: Omit<BankInspectorProps, "details"> & {
  /** The bank's details, or null until the first bank loads. */
  details: BankDetails | null;

  /** Whether details are the previous bank's while the picked bank loads. */
  stale: boolean;

  /** What Details says while it has no details, like why they can't load. */
  status: string;

  /** The picked program as the stage draws it, with a resize that drags. */
  shown: BankProgram | null;
  picks: BankPicks;
  files: BankFileActions;
}): ReactElement {
  return (
    <>
      <SidebarTakeover side="right" label="Details" title="Details">
        {details ? (
          <BankInspector
            {...inspector}
            details={details}
            stale={stale}
            tab={picks.tab}
            onTab={picks.setTab}
            files={files}
          />
        ) : (
          <p className={styles.message} role="status">
            {status}
          </p>
        )}
      </SidebarTakeover>

      <RegionPlayer
        program={details && !stale ? shown : null}
        picked={inspector.picked}
        waves={inspector.waves}
        picks={picks}
      />
    </>
  );
}
