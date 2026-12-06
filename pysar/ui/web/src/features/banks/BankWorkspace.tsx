import { createPortal } from "react-dom";
import type { BankRow } from "../../../shared/banks";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { useViewActions } from "../../core/workspace/viewActions";
import { type RowActions, rowMenuItems } from "../../ui/itemViews/listRowActions";
import { ContextMenu } from "../../ui/menus/ContextMenu";
import { ErrorDetails } from "../../ui/notify/ErrorDetails";
import panel from "../../ui/panel/panel.module.css";
import { BankEditor } from "./BankEditor";
import { BankHead, type BankRename } from "./BankHead";
import { BankOutside } from "./BankOutside";
import { BankProgramsPane, EmptyBankPrograms } from "./BankProgramsPane";
import { type MenuPoint, PresetPicker } from "./BankRows";
import styles from "./BanksView.module.css";
import { BankToolbar } from "./BankToolbar";
import { bankRowMenuItems } from "./bankMenus";
import { bankSoundsQuery } from "./banksModel";
import { readFailed } from "./banksWords";
import { useBankWorkspace } from "./useBankWorkspace";

/**
 * Render the active bank's program list, its stage of keys and regions, and
 * what the view shows outside its area: Details, the region player and the
 * bank's buttons beside the player.
 *
 * Pass bankMenu to open the bank's menu at that point, like after a
 * right-click on the bank's row in the bank list. The menu also renames,
 * moves and deletes the bank through rowActions.
 */
export function BankWorkspace({
  archive,
  row,
  programsPlace,
  bankMenu,
  onBankMenuClose,
  rename,
  rowActions,
}: {
  archive: ArchiveTab;
  row: BankRow;
  programsPlace: HTMLElement | null;
  bankMenu: MenuPoint | null;
  onBankMenuClose(): void;
  rename: BankRename;

  /** What the bank's row offers in its menu besides the bank's own actions. */
  rowActions: RowActions;
}) {
  const { bank, selection, keyboard, actions, editing, instrumentDrop, editor, picks } = useBankWorkspace({
    archive,
    row,
  });
  const { details, current, ready, editable, error, waves, usage, choices } = bank;
  const { programs, playing, shown, picked } = selection;
  const { showSounds } = useViewActions();

  const titleId = `bank-${archive.id}-${row.index}`;
  const stale = (!current && details !== null) || undefined;
  const showProgramsPane = Boolean(details && !details.error && programs.length > 0);
  const files = { busy: actions.busy, exportBank: actions.exportBank, importSoundFont: actions.importSoundFont };

  return (
    <div
      ref={instrumentDrop.ref}
      className={styles.workspace}
      aria-labelledby={titleId}
      role="region"
      data-drop={instrumentDrop.over || undefined}
      onKeyDown={picks.onKeyDown}
    >
      {showProgramsPane &&
        programsPlace &&
        createPortal(
          <BankProgramsPane
            archiveId={archive.id}
            programs={programs}
            playing={playing}
            waves={waves}
            usage={usage}
            current={current}
            stale={stale}
            editable={editable}
            ready={ready}
            actions={actions}
            onPick={picks.pickProgram}
            onSelect={selection.selectProgram}
            onPlay={picks.playProgram}
          />,
          programsPlace,
        )}

      <BankHead titleId={titleId} row={row} ready={ready} busy={actions.busy} rename={rename} />
      <BankToolbar row={row} ready={ready} actions={actions} />
      {actions.presets && ready && (
        <PresetPicker file={actions.presets} onClose={actions.closePresets} onImport={actions.importPreset} />
      )}

      {!details && !error && (
        <p className={`${panel.status} ${styles.status}`} role="status">
          Loading…
        </p>
      )}
      {error && (
        <div className={`${panel.status} ${styles.status}`} data-error="" role="alert">
          <p>{readFailed(row.name, error.message)}</p>
          <ErrorDetails details={error.details} />
        </div>
      )}
      {details?.error && (
        <p className={`${panel.status} ${styles.status}`} data-error="" role="alert">
          {readFailed("the instruments", details.error)}
        </p>
      )}

      {details &&
        !details.error &&
        (programs.length ? (
          <BankEditor
            details={details}
            bank={bank}
            selection={selection}
            keyboard={keyboard}
            editing={editing}
            actions={actions}
            editorRef={editor}
            stale={stale}
            onPickRegion={picks.pickRegion}
          />
        ) : (
          <EmptyBankPrograms editable={editable} ready={ready} actions={actions} />
        ))}

      <BankOutside
        archive={archive}
        details={details}
        stale={!current}
        status={error ? readFailed(row.name, error.message) : "Loading…"}
        program={playing}
        shown={shown}
        picked={picked}
        waves={waves}
        onPick={selection.selectRegions}
        commands={actions.commands}
        choices={choices}
        usage={usage}
        picks={picks}
        files={files}
      />

      {bankMenu && (
        <ContextMenu
          x={bankMenu.x}
          y={bankMenu.y}
          label="Bank"
          items={rowMenuItems(
            rowActions,
            bankRowMenuItems(ready, row, actions.busy, {
              exportBank: actions.exportBank,
              importSoundFont: actions.importSoundFont,
              showSounds: () => showSounds(archive.id, bankSoundsQuery(row.name)),
            }),
          )}
          onClose={onBankMenuClose}
        />
      )}
    </div>
  );
}
