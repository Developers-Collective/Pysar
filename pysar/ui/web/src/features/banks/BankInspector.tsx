// The Banks view's Details: the picked region, program and bank in tabs over
// one scrolling panel.

import { type KeyboardEvent, useId } from "react";
import type { BankProgram, BankRegion } from "../../../shared/banks";
import view from "../../ui/details/Details.module.css";
import styles from "./BankInspector.module.css";
import { BankTab } from "./BankTab";
import type { BankFileActions, BankInspectorProps } from "./bankInspectorModel";
import { type InspectorTab, shownTab } from "./banksModel";
import { ProgramTab } from "./ProgramTab";
import { RegionForm } from "./RegionForm";
import { RegionHead } from "./RegionHead";
import { RegionTools } from "./RegionTools";

const TABS: readonly { tab: InspectorTab; label: string }[] = [
  { tab: "region", label: "Region" },
  { tab: "program", label: "Program" },
  { tab: "bank", label: "Bank" },
];

/**
 * The picked region, program and bank in tabs.
 *
 * tab is the tab the user picked. Without a program only the Bank tab shows,
 * and a program without regions shows its Program tab in place of the Region
 * tab. stale dims the panel and makes it inert while the next bank loads.
 */
export function BankInspector({
  tab,
  onTab,
  stale,
  files,
  ...props
}: BankInspectorProps & {
  tab: InspectorTab;
  onTab(tab: InspectorTab): void;
  stale: boolean;
  files: BankFileActions;
}) {
  const { archive, details, program, picked, waves, commands, choices, usage = null } = props;
  const id = useId();
  const shown = shownTab(tab, program);
  const regions = program
    ? picked.map(index => program.regions[index]).filter((each): each is BankRegion => Boolean(each))
    : [];
  const key = program ? `${details.index}/${program.number}/${picked.join(",")}` : "";

  return (
    <div className={`${view.inspector} ${styles.inspector}`} data-stale={stale || undefined} inert={stale || undefined}>
      <InspectorTabs id={id} shown={shown} program={program} onTab={onTab} />
      <div className={styles.panel} role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${shown}`}>
        {shown === "region" && program && regions.length > 0 && (
          <>
            <RegionHead
              program={program}
              picked={picked}
              regions={regions}
              waves={waves}
              usage={usage}
              commands={commands}
            />
            {commands && (
              <RegionTools key={`tools/${key}`} regions={regions} commands={commands} choices={choices} waves={waves} />
            )}
            <RegionForm
              key={key}
              archive={archive}
              details={details}
              program={program}
              picked={picked}
              regions={regions}
              waves={waves}
              onProgramEnvelope={() => onTab("program")}
            />
          </>
        )}
        {shown === "program" && program && (
          <ProgramTab
            key={program.number}
            archive={archive}
            details={details}
            program={program}
            waves={waves}
            commands={commands}
            usage={usage}
          />
        )}
        {shown === "bank" && <BankTab archive={archive} details={details} files={files} />}
      </div>
    </div>
  );
}

// The tabs as a segmented control. Left and Right move to the tab beside the
// shown one and skip the tabs that have nothing to show.
function InspectorTabs({
  id,
  shown,
  program,
  onTab,
}: {
  id: string;
  shown: InspectorTab;
  program: BankProgram | null;
  onTab(tab: InspectorTab): void;
}) {
  const enabled = (tab: InspectorTab) =>
    tab === "bank" || (program !== null && (tab === "program" || program.regions.length > 0));

  function move(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
      return;
    }

    event.preventDefault();
    const order = TABS.filter(each => enabled(each.tab));
    const at = order.findIndex(each => each.tab === shown);
    const next = order[(at + (event.key === "ArrowLeft" ? -1 : 1) + order.length) % order.length]!;
    onTab(next.tab);
    document.getElementById(`${id}-${next.tab}`)?.focus();
  }

  return (
    <div className={styles.tabs} role="tablist" aria-label="Details" onKeyDown={move}>
      {TABS.map(({ tab, label }) => (
        <button
          key={tab}
          type="button"
          role="tab"
          id={`${id}-${tab}`}
          className={styles.tab}
          aria-selected={tab === shown}
          aria-controls={tab === shown ? `${id}-panel` : undefined}
          tabIndex={tab === shown ? 0 : -1}
          disabled={!enabled(tab)}
          onClick={() => onTab(tab)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
