// Groups view (views/groups_view.py): the sets of files the game loads
// together. The group list sits on the left and the picked group's stage
// beside it, with what the group's bytes hold and a table of its files or
// load entries. Details in the right sidebar shows the group's facts and
// sounds. Nothing in the view plays, so it has no player of its own.

import { type ReactElement, useMemo, useRef, useState } from "react";
import type { GroupDetails, GroupList as GroupListData } from "../../../shared/groups";
import { type HostAnswer, SETTLE_MS, useHostFetch } from "../../core/useHostFetch";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { useViewStatus } from "../../core/workspace/viewStatus";
import { PlusIcon, ViewIcon } from "../../ui/icons";
import { itemCounts, listHints } from "../../ui/itemViews/itemStatusWords";
import { shownIndex } from "../../ui/itemViews/listDetailModel";
import { NO_LIST_EDITS, type RowActions } from "../../ui/itemViews/listRowActions";
import {
  filterLabel,
  listFailed,
  newItemLabel,
  noMatches,
  noneOf,
  showFailed,
  shownOf,
  unavailable,
} from "../../ui/itemViews/listWords";
import { useListEdits } from "../../ui/itemViews/useListEdits";
import { errorToast, showToast } from "../../ui/notify/Toasts";
import { EmptyState, ViewHeader } from "../../ui/panel/PanelParts";
import panel from "../../ui/panel/panel.module.css";
import { ViewFilter } from "../../ui/panel/ViewFilter";
import { SidebarTakeover, useOpenSidebarOnce } from "../../ui/sidebar/Sidebar";
import { GroupInspector } from "./GroupInspector";
import { GroupList } from "./GroupList";
import { GroupStage } from "./GroupStage";
import styles from "./GroupsView.module.css";
import { changeGroup } from "./groupEdits";
import type { GroupFileDrag } from "./groupFileDrag";
import { getGroup, getGroups, groupListHost } from "./groupsHost";
import { filterGroups, type GroupWarning, knowWarnings, NO_WARNINGS, sortGroups } from "./groupsModel";
import { useEntrySelection } from "./useEntrySelection";
import { useGroupView } from "./useGroupView";

const NOUN: [string, string] = ["group", "groups"];

interface GroupsViewProps {
  archive: ArchiveTab;
}

/**
 * The archive's groups beside the picked group's stage. Details shows the
 * picked group's facts and sounds while the view is in front.
 */
export function GroupsView({ archive }: GroupsViewProps): ReactElement {
  const headingId = `groups-${archive.id}`;
  const version = `${archive.editRevision}/${archive.dirty}`;
  const view = useGroupView(archive.id);
  const listRef = useRef<HTMLDivElement>(null);

  // The ID of the group whose name is being edited, like a new group's.
  const [renaming, setRenaming] = useState<number | null>(null);
  const list = useHostFetch<GroupListData | null>(archive.id, version, () => getGroups(archive.id), {
    settle: SETTLE_MS,
  });

  const groups = list.value?.groups;
  const { query, sort } = view;
  const rows = useMemo(() => (groups ? sortGroups(filterGroups(groups, query), sort) : []), [groups, query, sort]);
  const filtering = Boolean(query.trim());

  // A filter that hides the selected group shows the first match instead. The
  // selection comes back once the filter lets it through again.
  const picked = shownIndex(view.selected, rows);
  const pickedRow = rows.find(row => row.index === picked) ?? null;

  // The last group's details stay on screen while the picked group's load.
  const details = useHostFetch<GroupDetails | null>(
    picked === null ? null : `${archive.id}/${picked}`,
    version,
    () => (picked === null ? Promise.resolve(null) : getGroup(archive.id, picked)),
    { settle: SETTLE_MS, keep: true },
  );
  const shown = picked === null ? null : (details.value ?? null);
  const waiting = details.stale || details.loading;
  const warnings = useGroupWarnings(shown);
  const message = emptyMessage(list, details, picked);
  const selection = useEntrySelection(shown?.index ?? null, shown?.editRevision ?? null);

  // A pick by the user ends a rename. It also drops the selection in the
  // stage's tables, so the toolbar's buttons act on the picked group. Naming
  // a group picks it first.
  const pick = (index: number) => {
    setRenaming(null);
    selection.clear();
    view.select(index);
  };
  const rename = (index: number) => {
    view.select(index);
    setRenaming(index);
  };

  const total = groups?.length ?? 0;
  const can = (!archive.readOnly && list.value?.can) || NO_LIST_EDITS;
  const edits = useListEdits({
    archiveId: archive.id,
    names: NOUN,
    revision: list.value?.editRevision ?? null,
    total,
    host: groupListHost(archive.id),
    onSelect: pick,
    onAdded: index => {
      view.setQuery("");
      rename(index);
    },
  });

  // A row moves only while the list shows every group in ID order. A place
  // in the list is then the ID a moved group gets.
  const ordered = sort.key === "index" && sort.direction === "asc" && !filtering;
  const rowActions = (index: number): RowActions => ({
    can: edits.busy || list.stale || list.loading ? NO_LIST_EDITS : can,
    one: NOUN[0],
    index,
    total,
    ordered,
    onAdd: edits.add,
    onRename: () => rename(index),
    onMove: to => edits.move(index, to),
    onDelete: () => edits.remove(index),
  });

  async function dropFile(drag: GroupFileDrag, destination: number): Promise<void> {
    try {
      const result = await changeGroup(archive.id, drag.group, {
        revision: drag.revision,
        moveFiles: { entries: drag.entries, group: destination },
      });
      if ("error" in result) {
        showToast(errorToast(result));
      }
    } catch (reason) {
      showToast(errorToast(reason));
    }
  }

  useOpenSidebarOnce("right");
  useViewStatus(archive.id, {
    selection: pickedRow ? { id: pickedRow.index, name: pickedRow.label } : null,
    counts: groups ? itemCounts(groups.length, filtering ? rows.length : null, NOUN) : [],
    ...listHints(can),
  });

  const add = can.add && (
    <button
      type="button"
      className={panel.iconButton}
      aria-label={newItemLabel(NOUN[0])}
      title={newItemLabel(NOUN[0])}
      disabled={edits.busy}
      onClick={edits.add}
    >
      <PlusIcon />
    </button>
  );

  const filter = groups && groups.length > 0 && (
    <ViewFilter
      value={query}
      placeholder="Filter groups"
      label={filterLabel("groups")}
      onChange={view.setQuery}
      onDown={() => listRef.current?.querySelector<HTMLElement>("[data-row][tabindex='0']")?.focus()}
    />
  );

  const count = groups && filtering ? shownOf(rows.length, groups.length) : groups?.length;
  const actions = (filter || add) && (
    <>
      {filter}
      {add}
    </>
  );
  const header = (
    <ViewHeader id={headingId} title="Groups" count={count ?? null} archive={archive} actions={actions || undefined} />
  );

  // Details stays mounted while the view is in front, so the sidebar never
  // falls back to Archive info between two groups.
  const inspector = (
    <SidebarTakeover side="right" label="Details" title="Details">
      <GroupInspector
        archive={archive}
        details={shown}
        waiting={waiting}
        message={message.text}
        failed={message.failed}
      />
    </SidebarTakeover>
  );

  if (!groups?.length) {
    return (
      <section className={panel.view} aria-labelledby={headingId}>
        {header}
        <div className={panel.body}>
          {list.value === null ? (
            <EmptyState icon={<ViewIcon view="groups" />} title={unavailable("Groups")} />
          ) : groups ? (
            <EmptyState icon={<ViewIcon view="groups" />} title="No groups">
              {can.add && (
                <button type="button" className={panel.button} data-small="" onClick={edits.add}>
                  New group
                </button>
              )}
            </EmptyState>
          ) : (
            <p
              className={panel.status}
              data-error={message.failed || undefined}
              role={message.failed ? "alert" : "status"}
            >
              {message.text}
            </p>
          )}
        </div>
        {inspector}
      </section>
    );
  }

  return (
    <section className={panel.view} aria-labelledby={headingId}>
      {header}
      <div className={styles.layout}>
        <GroupList
          archiveId={archive.id}
          listRef={listRef}
          rows={rows}
          picked={picked}
          sort={sort}
          onSort={view.sortBy}
          onPick={pick}
          warnings={warnings}
          actions={rowActions}
          empty={noMatches("groups")}
          acceptsFiles={!archive.readOnly && Boolean(list.value?.stores.files) && !waiting && !edits.busy}
          onFileDrop={(drag, destination) => void dropFile(drag, destination)}
        />
        {shown && pickedRow ? (
          <GroupStage
            key={shown.index}
            archive={archive}
            details={shown}
            groups={groups}
            waiting={waiting}
            tab={view.tab}
            onTab={view.setTab}
            renaming={renaming === shown.index}
            onRenaming={on => setRenaming(on ? shown.index : null)}
            onEdited={details.set}
            selection={selection}
            picked={{ label: pickedRow.label, can, index: pickedRow.index, total, ordered }}
            onMoveGroup={to => edits.move(pickedRow.index, to)}
            onDeleteGroup={() => edits.remove(pickedRow.index)}
          />
        ) : (
          <p className={styles.placeholder} data-error={message.failed || undefined}>
            {picked === null ? null : message.text}
          </p>
        )}
      </div>
      {inspector}
    </section>
  );
}

/**
 * What the stage and Details say while they have no group's details to show:
 * why the list or the details didn't load, that they are loading or that no
 * group is picked.
 */
function emptyMessage(
  list: HostAnswer<GroupListData | null>,
  details: HostAnswer<GroupDetails | null>,
  picked: number | null,
): { text: string; failed: boolean } {
  if (list.error && !list.value) {
    return { text: listFailed("groups", list.error), failed: true };
  }

  if (list.value === null) {
    return { text: unavailable("Groups"), failed: false };
  }

  if (!list.value) {
    return { text: "Loading…", failed: false };
  }

  if (picked === null) {
    return { text: list.value.groups.length ? noMatches("groups") : noneOf("groups"), failed: false };
  }

  if (details.error) {
    return { text: showFailed("group", details.error), failed: true };
  }

  return { text: details.value === null ? unavailable("Groups") : "Loading…", failed: false };
}

// The warnings of the groups whose details loaded, for the list to mark.
// Each new details object is added during render, the way React adjusts state
// to a changed prop, so the mark shows in the same frame as the details.
function useGroupWarnings(details: GroupDetails | null): ReadonlyMap<number, GroupWarning> {
  const [known, setKnown] = useState(NO_WARNINGS);
  const [added, setAdded] = useState<GroupDetails | null>(null);
  if (details && details !== added) {
    setAdded(details);
    setKnown(knowWarnings(known, details));
  }

  return known.byGroup;
}
