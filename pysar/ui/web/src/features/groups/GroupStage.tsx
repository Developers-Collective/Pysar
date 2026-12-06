import { type ReactElement, useState } from "react";
import type { GroupDetails, GroupRow } from "../../../shared/groups";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import buttons from "../../ui/Button.module.css";
import { useItemEdit } from "../../ui/itemViews/ItemsView";
import { placesIn, shiftedOrder } from "../../ui/itemViews/rowSelection";
import { StageTitle } from "../../ui/itemViews/StageTitle";
import { GroupBreakdown } from "./GroupBreakdown";
import { GroupFilePicker } from "./GroupFilePicker";
import { GroupMoveSheet, type GroupTransfer } from "./GroupMoveSheet";
import { GroupSoundPicker } from "./GroupSoundPicker";
import styles from "./GroupStage.module.css";
import { GroupStageTables } from "./GroupStageTables";
import { GroupToolbar } from "./GroupToolbar";
import { changeGroup } from "./groupEdits";
import type { GroupChange, GroupTab } from "./groupsModel";
import { ADD_FILES_HINT, ADD_SOUND_HINT, entryCount } from "./groupsWords";
import type { PickedGroup } from "./groupToolsModel";
import type { EntrySelection } from "./useEntrySelection";

// The host refuses every edit of a read-only archive. The stage offers none.
const NO_EDITS: GroupDetails["can"] = { rename: false, removeFiles: false, removeLoads: false, addSounds: false };

const SMALL_BUTTON = `${buttons.button} ${buttons.sm}`;

type Edit = (change: GroupChange, quiet?: boolean, revision?: number) => Promise<string | null>;

/** The picked group and the table the stage shows for it. */
export interface GroupStageProps {
  archive: ArchiveTab;
  details: GroupDetails;
  groups: readonly GroupRow[];

  /** Whether details are the last group's while the picked group's load. */
  waiting: boolean;
  tab: GroupTab;
  onTab(tab: GroupTab): void;

  /** Whether the group's name is being edited, like right after New group. */
  renaming: boolean;
  onRenaming(renaming: boolean): void;

  /** Show the details that the host sends back after an edit. */
  onEdited(details: GroupDetails): void;

  /** The files and load entries selected in the stage's tables. */
  selection: EntrySelection;

  /**
   * The group picked in the list, for the toolbar's buttons. While the
   * picked group's details load, it isn't the group that details describe.
   */
  picked: PickedGroup;

  /** Move the picked group to the place of the group with this ID. */
  onMoveGroup(to: number): void;
  onDeleteGroup(): void;
}

/**
 * Show the selected group's files, load entries and storage breakdown. Each
 * rename, addition, removal or move is one edit with an Undo action.
 *
 * The files and load entries selected in the tables can also be moved and
 * removed with the stage's buttons in the toolbar. After a pick in the group
 * list, those buttons move and delete the picked group instead.
 */
export function GroupStage(props: GroupStageProps): ReactElement {
  const { archive, details, groups, waiting, tab, onTab, renaming, onRenaming, onEdited, selection, picked } = props;
  const { busy, note, edit: send } = useItemEdit(waiting, onEdited);
  const [picking, setPicking] = useState(false);
  const [addingFiles, setAddingFiles] = useState(false);
  const [transfer, setTransfer] = useState<GroupTransfer | null>(null);
  const can = archive.readOnly ? NO_EDITS : details.can;

  // A console without load entries shows the files whatever tab is kept.
  const shown: GroupTab = details.loads === null ? "files" : tab;
  const rows = shown === "files" ? details.files : (details.loads ?? []);
  const selected = selection[shown].rows;

  // Send one undoable edit at the revision the details were read at. The host
  // refuses it if the archive changed since then, because entry indexes may
  // have moved. The promise resolves with the refusal, or with null once the
  // edit is made. Pass quiet when the caller shows the refusal itself.
  const edit: Edit = (change, quiet = false, revision = details.editRevision) =>
    send(() => changeGroup(archive.id, details.index, { ...change, revision }), quiet);

  function remove(from: GroupTab, entries: readonly number[]): void {
    if (entries.length) {
      void edit(from === "files" ? { removeFiles: [...entries] } : { removeLoads: [...entries] });
    }
  }

  // Open the sheet that asks for the group to move to. It names a single
  // entry and counts several, like "3 files".
  function move(from: GroupTab, entries: readonly number[]): void {
    if (busy || !entries.length) {
      return;
    }

    const all = from === "files" ? details.files : (details.loads ?? []);
    const one = entries.length === 1 ? all.find(each => each.entry === entries[0])?.name : undefined;
    const label = one ?? entryCount(from, entries.length);
    setTransfer({ tab: from, entries, label, revision: details.editRevision });
  }

  function shift(entries: readonly number[], by: -1 | 1): void {
    const order = shiftedOrder(details.files.length, entries, by);
    if (!order) {
      return;
    }

    void send(async () => {
      const result = await changeGroup(archive.id, details.index, {
        orderFiles: order,
        revision: details.editRevision,
      });
      if (!("error" in result)) {
        // The selection follows its files to their new places.
        const places = placesIn(order, entries);
        selection.select("files", { rows: places, anchor: places[0] ?? null }, result.details.editRevision);
      }

      return result;
    });
  }

  return (
    <div className={styles.stage} aria-busy={busy || undefined}>
      <div className={styles.head}>
        <StageTitle
          name={details.name}
          label={details.label}
          index={details.index}
          busy={busy}
          canRename={can.rename}
          renaming={renaming}
          onRenaming={onRenaming}
          onRename={name => edit({ rename: name }, true)}
        />
        <div className={styles.actions}>
          {can.removeFiles && (
            <button
              type="button"
              className={SMALL_BUTTON}
              disabled={busy}
              title={ADD_FILES_HINT}
              onClick={() => setAddingFiles(true)}
            >
              Add files…
            </button>
          )}
          {can.addSounds && (
            <button
              type="button"
              className={SMALL_BUTTON}
              disabled={busy}
              title={ADD_SOUND_HINT}
              onClick={() => setPicking(true)}
            >
              Add sounds…
            </button>
          )}
        </div>
      </div>
      <GroupBreakdown files={details.files} />
      {note && (
        <p className={styles.note} data-error={note.error || undefined} role={note.error ? "alert" : "status"}>
          {note.text}
        </p>
      )}
      <GroupStageTables
        archiveId={archive.id}
        details={details}
        busy={busy}
        can={can}
        tab={tab}
        onTab={onTab}
        selection={selection}
        onRemove={remove}
        onMove={move}
        onShift={shift}
      />
      <GroupToolbar
        can={can}
        group={picked}
        onEntries={selection.active}
        tab={shown}
        selected={selected}
        total={rows.length}
        onMove={() => move(shown, selected)}
        onShift={by => (selection.active ? shift(selected, by) : props.onMoveGroup(picked.index + by))}
        onRemove={() => (selection.active ? remove(shown, selected) : props.onDeleteGroup())}
      />
      {picking && (
        <GroupSoundPicker
          archiveId={archive.id}
          group={details.index}
          editRevision={archive.editRevision}
          busy={busy}
          onAdd={soundIds => edit({ addSounds: soundIds }, true)}
          onClose={() => setPicking(false)}
        />
      )}
      {addingFiles && (
        <GroupFilePicker
          archiveId={archive.id}
          group={details.index}
          revision={details.editRevision}
          busy={busy}
          onApply={(change, revision) => edit(change, true, revision)}
          onClose={() => setAddingFiles(false)}
        />
      )}
      {transfer && (
        <GroupMoveSheet
          source={details.index}
          groups={groups}
          transfer={transfer}
          revision={details.editRevision}
          busy={busy}
          onApply={(change, revision) => edit(change, true, revision)}
          onClose={() => setTransfer(null)}
        />
      )}
    </div>
  );
}
