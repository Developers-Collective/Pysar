// Players view (views/players_view.py): the players that cap how many of their
// sounds play at once and give each sound a heap. DS players also hold the
// hardware channels. JAudio stores no players, so its sound table's categories
// take their place. The list sits on the left and the picked player's stage
// beside it. Details in the right sidebar shows the player's facts and sounds.
// Nothing in the view plays, so it has no player of its own.

import { useMemo, useRef, useState } from "react";
import type { PlayerDetails, PlayerList as PlayerListData } from "../../../shared/players";
import { type HostAnswer, SETTLE_MS, useHostFetch } from "../../core/useHostFetch";
import { viewName } from "../../core/workspace/sidebarState";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { useViewStatus } from "../../core/workspace/viewStatus";
import { PlusIcon, ViewIcon } from "../../ui/icons";
import { itemCounts, listHints } from "../../ui/itemViews/itemStatusWords";
import { shownIndex } from "../../ui/itemViews/listDetailModel";
import { NO_LIST_EDITS, type RowActions } from "../../ui/itemViews/listRowActions";
import {
  deleteTitle,
  filterLabel,
  listFailed,
  type Noun,
  newItemLabel,
  noMatches,
  noneOf,
  showFailed,
  shownOf,
  unavailable,
} from "../../ui/itemViews/listWords";
import { ReplacementSheet } from "../../ui/itemViews/ReplacementSheet";
import { useListEdits } from "../../ui/itemViews/useListEdits";
import { EmptyState, ViewHeader } from "../../ui/panel/PanelParts";
import panel from "../../ui/panel/panel.module.css";
import { ViewFilter } from "../../ui/panel/ViewFilter";
import { SidebarTakeover, useOpenSidebarOnce } from "../../ui/sidebar/Sidebar";
import { PlayerInspector } from "./PlayerInspector";
import { PlayerList } from "./PlayerList";
import { PlayerStage } from "./PlayerStage";
import styles from "./PlayersView.module.css";
import { getPlayer, getPlayers, playerListHost } from "./playersHost";
import { filterPlayers, knowPlayer, NO_KNOWN_PLAYERS, sortPlayers } from "./playersModel";
import { noPlayerTakes, soundsNeedPlayer } from "./playersWords";
import { usePlayerView } from "./usePlayerView";

const PLAYER_NOUN: Noun = ["player", "players"];
const CATEGORY_NOUN: Noun = ["category", "categories"];

interface PlayersViewProps {
  archive: ArchiveTab;
}

/**
 * The archive's players beside the picked player's stage, or the categories
 * of a JAudio archive. Details shows the picked player's facts and sounds
 * while the view is in front.
 */
export function PlayersView({ archive }: PlayersViewProps) {
  const heading = viewName("players", archive.family);
  const categories = heading === "Categories";
  const noun = categories ? CATEGORY_NOUN : PLAYER_NOUN;
  const headingId = `players-${archive.id}`;
  const version = `${archive.editRevision}/${archive.dirty}`;
  const view = usePlayerView(archive.id);
  const listRef = useRef<HTMLDivElement>(null);

  // The ID of the player whose name is being edited, like a new player's.
  const [renaming, setRenaming] = useState<number | null>(null);
  const list = useHostFetch<PlayerListData | null>(archive.id, version, () => getPlayers(archive.id), {
    settle: SETTLE_MS,
  });

  const players = list.value?.players;
  const { query, sort } = view;
  const rows = useMemo(() => (players ? sortPlayers(filterPlayers(players, query), sort) : []), [players, query, sort]);
  const filtering = Boolean(query.trim());

  // A filter that hides the selected player shows the first match instead.
  // The selection comes back once the filter lets it through again.
  const picked = shownIndex(view.selected, rows);
  const pickedRow = rows.find(row => row.index === picked) ?? null;

  // The last player's details stay on screen while the picked player's load.
  const details = useHostFetch<PlayerDetails | null>(
    picked === null ? null : `${archive.id}/${picked}`,
    version,
    () => (picked === null ? Promise.resolve(null) : getPlayer(archive.id, picked)),
    { settle: SETTLE_MS, keep: true },
  );
  const shown = picked === null ? null : (details.value ?? null);
  const waiting = details.stale || details.loading;
  const known = useKnownPlayers(shown);
  const message = emptyMessage(list, details, picked, noun, heading);

  // A pick by the user ends a rename. Naming a player picks it first.
  const pick = (index: number) => {
    setRenaming(null);
    view.select(index);
  };
  const rename = (index: number) => {
    view.select(index);
    setRenaming(index);
  };

  const total = players?.length ?? 0;
  const can = (!archive.readOnly && list.value?.can) || NO_LIST_EDITS;
  const edits = useListEdits({
    archiveId: archive.id,
    names: noun,
    revision: list.value?.editRevision ?? null,
    total,
    host: playerListHost(archive.id),
    onSelect: pick,
    onAdded: rename,
  });

  // A row moves only while the list shows every player in ID order. A place
  // in the list is then the ID a moved player gets.
  const ordered = sort.key === "index" && sort.direction === "asc" && !filtering;
  const rowActions = (index: number): RowActions => ({
    can,
    one: noun[0],
    index,
    total,
    ordered,
    onAdd: edits.add,
    onRename: () => rename(index),
    onMove: to => edits.move(index, to),
    onDelete: () => edits.remove(index),
  });

  useOpenSidebarOnce("right");
  useViewStatus(archive.id, {
    selection: pickedRow ? { id: pickedRow.index, name: pickedRow.label } : null,
    counts: players ? itemCounts(players.length, filtering ? rows.length : null, noun) : [],
    ...listHints(can),
  });

  const add = can.add && (
    <button
      type="button"
      className={panel.iconButton}
      aria-label={newItemLabel(noun[0])}
      title={newItemLabel(noun[0])}
      disabled={edits.busy}
      onClick={edits.add}
    >
      <PlusIcon />
    </button>
  );

  // The player whose delete waits for the player that takes its sounds. On
  // the DS only a player of the same kind can.
  const leaving = edits.pending && players?.find(row => row.index === edits.pending?.index);
  const heirs = leaving
    ? (players ?? []).filter(row => row.index !== leaving.index && row.plays === leaving.plays)
    : [];
  const sheet = edits.pending && leaving && (
    <ReplacementSheet
      title={deleteTitle(leaving.label)}
      message={heirs.length ? soundsNeedPlayer(edits.pending.users) : noPlayerTakes(edits.pending.users)}
      choiceLabel="Move them to"
      choices={heirs}
      onDelete={edits.confirm}
      onClose={edits.cancel}
    />
  );

  const filter = players && players.length > 0 && (
    <ViewFilter
      value={query}
      placeholder={filterLabel(noun[1])}
      label={filterLabel(noun[1])}
      onChange={view.setQuery}
      onDown={() => listRef.current?.querySelector<HTMLElement>("[data-row][tabindex='0']")?.focus()}
    />
  );

  const count = players && filtering ? shownOf(rows.length, players.length) : players?.length;
  const actions = (filter || add) && (
    <>
      {filter}
      {add}
    </>
  );
  const header = (
    <ViewHeader id={headingId} title={heading} count={count ?? null} archive={archive} actions={actions || undefined} />
  );

  // Details stays mounted while the view is in front, so the sidebar never
  // falls back to Archive info between two players.
  const inspector = (
    <SidebarTakeover side="right" label="Details" title="Details">
      <PlayerInspector
        archive={archive}
        details={shown}
        waiting={waiting}
        categories={categories}
        message={message.text}
        failed={message.failed}
      />
    </SidebarTakeover>
  );

  if (!players?.length) {
    return (
      <section className={panel.view} aria-labelledby={headingId}>
        {header}
        <div className={panel.body}>
          {list.value === null ? (
            <EmptyState icon={<ViewIcon view="players" />} title={unavailable(heading)} />
          ) : players ? (
            <EmptyState icon={<ViewIcon view="players" />} title={noneOf(noun[1])}>
              {can.add && (
                <button type="button" className={panel.button} data-small="" onClick={edits.add}>
                  New player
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
        <PlayerList
          archiveId={archive.id}
          listRef={listRef}
          rows={rows}
          categories={categories}
          picked={picked}
          sort={sort}
          onSort={view.sortBy}
          onPick={pick}
          known={known}
          actions={rowActions}
          empty={noMatches(noun[1])}
        />
        {shown ? (
          <PlayerStage
            key={shown.index}
            archive={archive}
            details={shown}
            waiting={waiting}
            renaming={renaming === shown.index}
            onRenaming={on => setRenaming(on ? shown.index : null)}
            onEdited={details.set}
          />
        ) : (
          <p className={styles.placeholder} data-error={message.failed || undefined}>
            {picked === null ? null : message.text}
          </p>
        )}
      </div>
      {inspector}
      {sheet}
    </section>
  );
}

/**
 * What the stage and Details say while they have no player's details to
 * show: why the list or the details didn't load, that they are loading or
 * that no player is picked.
 */
function emptyMessage(
  list: HostAnswer<PlayerListData | null>,
  details: HostAnswer<PlayerDetails | null>,
  picked: number | null,
  noun: Noun,
  heading: string,
): { text: string; failed: boolean } {
  const [one, many] = noun;
  if (list.error && !list.value) {
    return { text: listFailed(many, list.error), failed: true };
  }

  if (list.value === null) {
    return { text: unavailable(heading), failed: false };
  }

  if (!list.value) {
    return { text: "Loading…", failed: false };
  }

  if (picked === null) {
    return { text: list.value.players.length ? noMatches(many) : noneOf(many), failed: false };
  }

  if (details.error) {
    return { text: showFailed(one, details.error), failed: true };
  }

  return { text: details.value === null ? unavailable(heading) : "Loading…", failed: false };
}

// The details of the players that loaded, for the list's warnings. Each new
// details object is added during render, the way React adjusts state to a
// changed prop, so the mark shows in the same frame as the details.
function useKnownPlayers(details: PlayerDetails | null): ReadonlyMap<number, PlayerDetails> {
  const [known, setKnown] = useState(NO_KNOWN_PLAYERS);
  const [added, setAdded] = useState<PlayerDetails | null>(null);
  if (details && details !== added) {
    setAdded(details);
    setKnown(knowPlayer(known, details));
  }

  return known.byPlayer;
}
