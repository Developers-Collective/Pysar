import { type RefObject, useMemo, useState } from "react";
import type { BankDetails } from "../../../shared/banks";
import { detectPlatform } from "../../core/common";
import { ContextMenu } from "../../ui/menus/ContextMenu";
import { selectsAll } from "../soundList/selectionModel";
import { BankKeys } from "./BankKeys";
import { BankMap } from "./BankMap";
import { BankRegionList } from "./BankRegionList";
import styles from "./BanksView.module.css";
import { allFine, regionChecks } from "./bankChecksModel";
import { storesOf } from "./bankInspectorModel";
import { type MapTarget, mapMenuItems } from "./bankMapMenu";
import type { MapEditing, Picking } from "./bankMapModel";
import { nextKey, regionKeys } from "./banksModel";
import { checksText, programLabel } from "./banksWords";
import { programUsage } from "./bankUsageModel";
import { type RegionTool, regionTools } from "./regionToolsModel";
import type { BankActions } from "./useBankActions";
import type { BankKeyboard, ShownBank } from "./useBankWorkspace";
import type { ProgramSelection } from "./useProgramSelection";

export function BankEditor({
  details,
  bank,
  selection,
  keyboard,
  editing,
  actions,
  editorRef,
  stale,
  onPickRegion,
}: {
  details: BankDetails;
  bank: ShownBank;
  selection: ProgramSelection;
  keyboard: BankKeyboard;

  /** Absent while the bank can't be changed. */
  editing: MapEditing | undefined;
  actions: BankActions;

  /** Receives the stage's element. */
  editorRef: RefObject<HTMLElement | null>;
  stale: true | undefined;

  /** Pick a region the way a click or the keys on the map or the table did. */
  onPickRegion(index: number, how: Picking): void;
}) {
  const { waves, usage, ready } = bank;
  const { shown, picked } = selection;
  const [mapMenu, setMapMenu] = useState<MapTarget | null>(null);

  const programUse = useMemo(() => (bank.current ? programUsage(usage, shown) : null), [bank.current, usage, shown]);
  const checks = useMemo(() => (shown ? regionChecks(shown, waves) : null), [shown, waves]);
  const pickedKeys = useMemo(() => regionKeys(shown, picked), [shown, picked]);

  if (!shown) {
    return null;
  }

  const commands = actions.commands;
  const singleRegionIndex = picked.length === 1 ? picked[0]! : null;
  const rootRegion = singleRegionIndex === null ? undefined : shown.regions[singleRegionIndex];
  const rootDrag =
    commands && ready && !ready.error && rootRegion && singleRegionIndex !== null
      ? {
          key: rootRegion.rootKey,
          onDrop: (key: number) => actions.editRootKey(shown.number, singleRegionIndex, key),
        }
      : undefined;

  // The menu acts on the picked regions. A right-click on a region that isn't
  // picked picks it alone first, without playing it.
  const openMenu = (target: MapTarget): void => {
    if (target.region !== null && !picked.includes(target.region)) {
      selection.selectRegions([target.region]);
    }

    setMapMenu(target);
  };

  // The Regions bar's buttons, while the bank can be changed.
  const tools =
    commands && ready && !ready.error
      ? {
          list: regionTools(ready, shown, picked),
          onRun: (tool: RegionTool) => tool.change && commands.change(tool.change(), tool.action),
          onAddKeys: () => commands.importKit(nextKey(shown)),
        }
      : undefined;

  return (
    <>
      <section
        ref={editorRef}
        className={styles.editor}
        aria-label={programLabel(shown.number)}
        data-stale={stale}
        inert={stale}
        data-bank-editor=""
        onKeyDown={event => {
          if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) {
            return;
          }

          if (selectsAll(event, detectPlatform())) {
            event.preventDefault();
            selection.pickAll();
          } else if (event.key === "Escape" && !event.defaultPrevented && picked.length) {
            selection.selectRegions([]);
          }
        }}
      >
        <BankKeys
          program={shown}
          view={`${details.index}/${shown.number}`}
          waves={waves}
          audition={keyboard.audition}
          velocity={keyboard.velocity}
          onVelocity={keyboard.setVelocity}
          error={keyboard.error}
          selected={pickedKeys}
          picked={picked}
          held={keyboard.held}
          usage={programUse}
          onDropWaves={commands ? actions.dropWaves : undefined}
          rootDrag={rootDrag}
          label={
            <span className={styles.editorTitle}>
              <strong>{programLabel(shown.number)}</strong>
              {checks && !allFine(checks) && <span className={styles.checks}>{checksText(checks)}</span>}
            </span>
          }
          above={({ white, drop }) => (
            <BankMap
              program={shown}
              waves={waves}
              picked={picked}
              onPick={onPickRegion}
              editing={editing}
              white={white}
              drop={drop}
              usage={programUse}
              onPlay={keyboard.playRegion}
              checks={checks}
              onMenu={openMenu}
            />
          )}
        />
        <BankRegionList
          program={shown}
          stores={storesOf(details, shown)}
          waves={waves}
          picked={picked}
          onPick={onPickRegion}
          onRemove={editing?.onRemove}
          usage={programUse}
          onPlay={keyboard.playRegion}
          onDropWaves={commands ? actions.dropWaves : undefined}
          onMenu={openMenu}
          tools={tools}
        />
      </section>

      {mapMenu && ready && !ready.error && (
        <ContextMenu
          x={mapMenu.x}
          y={mapMenu.y}
          label="Region"
          items={mapMenuItems({
            target: mapMenu,
            program: shown,
            details: ready,
            picked,
            waves,
            commands,
            onPlay: keyboard.playOnce,
            onAdd: key => editing?.onAdd(key),
          })}
          onClose={() => setMapMenu(null)}
        />
      )}
    </>
  );
}
