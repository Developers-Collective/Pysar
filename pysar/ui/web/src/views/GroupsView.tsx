import { useEffect, useState } from "react";
import type { GroupDetails, GroupEdit, GroupFileRow, GroupLoadRow, GroupRow } from "../../shared/groups";
import type { SoundRow } from "../../shared/archives";
import { MemoryIcon, WarningIcon } from "../icons";
import { SectionHeading, TypePill } from "../sidebar/PanelParts";
import panel from "../sidebar/panel.module.css";
import type { ArchiveTab } from "../shell/useArchiveTabs";
import { formatBytes } from "../sounds/useSoundDetails";
import { errorMessage } from "../common";
import { DetailsPane, DetailsTitle, EditStatus, Fact, Facts, ItemName, ItemSounds, RemoveButton, SoundLink, type Column } from "./ListDetailParts";
import { ItemPane, ItemsView, useItemEdit } from "./ItemsView";
import { FILE_KINDS, loadKind } from "./listDetailModel";
import styles from "./ListDetail.module.css";

// Groups view (views/groups_view.py): sets of files the game loads together. The picked group's
// pane lists its files and sounds. It also shows what the group loads where the format stores
// that (3DS and Wii U load flags or DS entries) and its DS memory use. Renaming, removing a file or load and adding a
// sound's files are each one undoable edit. Safe mode keeps the game's groups as they are. The
// host says so when it refuses an edit.
export interface GroupsViewProps { archive: ArchiveTab }

const COLUMNS: Column<GroupRow>[] = [
  { key: "id", title: "ID", width: "56px", end: true, cell: row => <span className={styles.muted}>{row.index}</span> },
  { key: "name", title: "Name", width: "minmax(120px, 1fr)", cell: row => <ItemName name={row.name} label={row.label} /> },
  { key: "files", title: "Files", width: "64px", end: true, optional: true, hint: "The files it has the game load", cell: row => row.fileCount.toLocaleString("en-US") },
  { key: "size", title: "Size", width: "86px", end: true, hint: "What those files take, with the waves a Wii file is stored with", cell: row => formatBytes(row.size) },
  { key: "sounds", title: "Sounds", width: "72px", end: true, hint: "The sounds that load from it", cell: row => row.soundCount.toLocaleString("en-US") },
];
// The host refuses every edit of a read-only archive
const NO_EDITS: GroupDetails["can"] = { rename: false, removeFiles: false, removeLoads: false, addSounds: false };
const NOUN: [string, string] = ["group", "groups"];

export function GroupsView({ archive }: GroupsViewProps) {
  return <ItemsView archive={archive} view="groups" noun={NOUN} load={() => window.desktop.getGroups(archive.id)} rows={list => list.groups}
    columns={() => COLUMNS} pickHint="Select a group."
    none={() => null}
    pane={(index, version) => <GroupPane archive={archive} index={index} version={version} />} />;
}

/** Details of the picked group. The previous group's stay while these load. */
function GroupPane({ archive, index, version }: { archive: ArchiveTab; index: number; version: string }) {
  return <ItemPane<GroupDetails> identity={`${archive.id}/${index}`} version={version} load={() => window.desktop.getGroup(archive.id, index)}
    noun={NOUN} looking="Loading…">
    {(value, waiting, onEdited) => {
      const details = archive.readOnly ? { ...value, can: NO_EDITS } : value;
      return <GroupDetailsPane key={details.index} archive={archive} details={details} waiting={waiting} onEdited={onEdited} />;
    }}
  </ItemPane>;
}

function GroupDetailsPane({ archive, details, waiting, onEdited }: {
  archive: ArchiveTab; details: GroupDetails; waiting: boolean; onEdited(details: GroupDetails): void;
}) {
  const { busy, note, edit: send } = useItemEdit(waiting, onEdited);

  /** Applies one undoable edit. Resolves with the error, or null. With quiet the caller shows
      the error, e.g. the heading for a rename. */
  const edit = (change: DistributiveOmit<GroupEdit, "revision">, quiet = false): Promise<string | null> =>
    send(() => window.desktop.editGroup(archive.id, details.index, { ...change, revision: details.editRevision } as GroupEdit), quiet);

  const { memory, platform } = details;
  const rename = (name: string) => edit({ rename: name }, true);
  return <DetailsPane label={`Group ${details.label}`} busy={busy}>
    <DetailsTitle name={details.name} label={details.label} index={details.index} busy={busy} onRename={details.can.rename ? rename : undefined} />
    <Facts label="Group">
      <Fact label="Files" hint="The files it has the game load">{details.fileCount.toLocaleString("en-US")}</Fact>
      <Fact label="Size" hint="What those files take">{formatBytes(details.size)}<span className={styles.aside}>{details.size.toLocaleString("en-US")} bytes</span></Fact>
      {details.linked && <Fact label="Linked" hint="It only names its files: the game loads them from where the archive stores them">
        Loads its files from the archive</Fact>}
      {details.externalPath && <Fact label="Ships as" hint="A group file of its own next to the archive, which holds its files">{details.externalPath}</Fact>}
      {!details.stored && <Fact label="Stored" hint="The archive lists the group without storing its file">
        <span data-tone="warning">Not in the archive</span></Fact>}
      {memory && <DsMemory memory={memory} />}
      {details.protected && <Fact label="Safe mode" hint="The game finds its groups by their numbers and names">
        <span className={styles.aside}>Original group contents are locked. Added items can be removed.</span></Fact>}
    </Facts>
    <EditStatus note={note} />
    <GroupFiles archive={archive} details={details} busy={busy} edit={edit} />
    {details.loads && <GroupLoads platform={platform} loads={details.loads} archive={archive} busy={busy} canRemove={details.can.removeLoads}
      edit={edit} />}
    <ItemSounds archive={archive} title="Sounds" sounds={details.sounds} chip={{ key: "group", name: details.name }}
      hint={platform === "DS" ? "The sequences it loads, and those of the sequence archives it loads"
        : "The sounds whose file it stores"}
      none={platform === "DS" ? "No sounds load directly from this group."
        : "No sounds load directly from this group."} />
  </DetailsPane>;
}

/** The group's use of the DS game's memory */
function DsMemory({ memory }: { memory: NonNullable<GroupDetails["memory"]> }) {
  if (memory.error || memory.size === null) {
    return <Fact label="Game memory"><span data-tone="warning">Couldn't calculate memory use: {memory.error ?? "it can't be saved as it is."}</span></Fact>;
  }
  const more = memory.loaded !== null ? memory.size - memory.loaded : 0;
  return <Fact label="Game memory" hint="What its files take in the game's memory: each a block rounded up to 32 bytes, after a header of 32">
    <MemoryIcon />{formatBytes(memory.size)}
    {memory.loaded === null ? <span className={styles.aside}>added since the archive was opened</span>
      : memory.grew ? <span data-tone="warning">{formatBytes(more)} more than when opened</span>
        : <span className={styles.aside}>{more < 0 ? `${formatBytes(-more)} less than when opened` : "as when opened"}</span>}
    {memory.grew && <span className={styles.warningLine}><WarningIcon />Memory use increased. This group may not load in the game.</span>}
  </Fact>;
}

type Edit = (change: DistributiveOmit<GroupEdit, "revision">) => Promise<string | null>;

/** The group's files, plus adding a sound's files */
function GroupFiles({ archive, details, busy, edit }: { archive: ArchiveTab; details: GroupDetails; busy: boolean; edit: Edit }) {
  const [picking, setPicking] = useState(false);
  const removable = details.can.removeFiles;
  const files = details.files;
  return <section className={styles.section} aria-label="Files">
    <SectionHeading title="Files" count={files.length}
      hint={details.platform === "DS" ? "The files the game loads for what the group loads" : "The files the group stores"}
      actions={details.can.addSounds && !picking && <button type="button" className={panel.button} data-small="" disabled={busy}
        title="Have the group load what a sound needs: its sequence, banks and waves, or its wave sound data"
        onClick={() => setPicking(true)}>Add sound files…</button>} />
    {picking && <SoundPicker archive={archive} group={details.label} busy={busy} onClose={() => setPicking(false)}
      onPick={async sound => { const refused = await edit({ addSound: sound.sound_id }); if (!refused) setPicking(false); }} />}
    {files.length === 0 ? <p className={styles.aside}>{details.platform === "DS" ? "No files." : "No files."}</p>
      : <table className={styles.table}>
        <colgroup><col style={{ width: "26%" }} /><col /><col style={{ width: "13%" }} /><col style={{ width: "17%" }} />
          {details.platform !== "Wii" && <col style={{ width: "22%" }} />}{removable && <col style={{ width: "30px" }} />}</colgroup>
        <thead><tr><th scope="col">Kind</th><th scope="col">File of</th><th scope="col" data-align="end">ID</th><th scope="col" data-align="end">Size</th>
          {details.platform !== "Wii" && <th scope="col" title="What of what the group loads needs it">For</th>}
          {removable && <th scope="col"><span hidden>Remove</span></th>}</tr></thead>
        <tbody>{files.map((file, at) => <FileRow key={`${file.entry ?? "loaded"}/${file.id}/${at}`} file={file} platform={details.platform}
          busy={busy} removable={removable} onRemove={() => { if (file.entry !== null) void edit({ removeFile: file.entry }); }} />)}</tbody>
      </table>}
    {files.some(file => file.copy) && <p className={styles.note}>This group uses its own file data.</p>}
  </section>;
}

function FileRow({ file, platform, busy, removable, onRemove }: {
  file: GroupFileRow; platform: string; busy: boolean; removable: boolean; onRemove(): void;
}) {
  const size = `${file.size.toLocaleString("en-US")} bytes${file.waves ? `, ${file.waves.toLocaleString("en-US")} of them its waves` : ""}`;
  return <tr>
    <td className={styles.kindText}>{FILE_KINDS[file.kind] ?? file.kind}</td>
    <td title={file.name}>{file.name}{file.copy && <span className={styles.tag}>own copy</span>}
      {file.waves !== null && <span className={styles.tag}>with waves</span>}</td>
    <td data-align="end" className={styles.muted}>{file.id ?? "–"}</td>
    <td data-align="end" title={size}>{formatBytes(file.size)}</td>
    {platform !== "Wii" && <td className={styles.muted} title={file.neededBy ?? undefined}>{file.neededBy ?? "–"}</td>}
    {removable && <td className={styles.actionCell}>
      <RemoveButton label={`Take the file of ${file.name} out of the group`} disabled={busy || file.entry === null} onClick={onRemove} />
    </td>}
  </tr>;
}

/** What the group loads: the 3DS/Wii U load flags or the DS entries */
function GroupLoads({ platform, loads, archive, busy, canRemove, edit }: {
  platform: string; loads: GroupLoadRow[]; archive: ArchiveTab; busy: boolean; canRemove: boolean; edit: Edit;
}) {
  return <section className={styles.section} aria-label="Resources">
    <SectionHeading title="Resources" count={loads.length}
      hint={platform === "DS" ? "The group's entries: what the game loads, and what of it"
        : "What the group was made from, and what of each it loads: the load flags of its file"} />
    {loads.length === 0 ? <p className={styles.aside}>{platform === "DS" ? "No resources." : "No resources."}</p>
      : <table className={styles.table}>
        <colgroup><col style={{ width: "24%" }} /><col /><col style={{ width: "36%" }} />{canRemove && <col style={{ width: "30px" }} />}</colgroup>
        <thead><tr><th scope="col">Kind</th><th scope="col">Name</th><th scope="col">Loads</th>{canRemove && <th scope="col"><span hidden>Remove</span></th>}</tr></thead>
        <tbody>{loads.map(load => <tr key={load.entry}>
          <td className={styles.kindText}>{loadKind(load.kind, platform)}</td>
          <td title={load.name}>{load.soundId !== null ? <SoundLink archive={archive} sound={{ soundId: load.soundId, name: load.name, type: "" }} /> : load.name}</td>
          <td className={styles.muted} title={load.parts}>{load.parts}</td>
          {canRemove && <td className={styles.actionCell}>
            <RemoveButton label={`Stop loading ${load.name}, and the files only it needed`} disabled={busy}
              onClick={() => { void edit({ removeLoad: load.entry }); }} />
          </td>}
        </tr>)}</tbody>
      </table>}
  </section>;
}

// Most sounds the picker lists
const PICKS = 8;

/** Finds a sound for the group to load. Searches names and numbers like the sound list. */
function SoundPicker({ archive, group, busy, onPick, onClose }: {
  archive: ArchiveTab; group: string; busy: boolean; onPick(sound: SoundRow): void; onClose(): void;
}) {
  const [text, setText] = useState("");
  const [found, setFound] = useState<{ rows: SoundRow[]; total: number } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      // A leading backslash keeps the text from parsing as chips (soundSearch.ts)
      void window.desktop.getSoundPage(archive.id, 0, PICKS, text.trim() ? `\\${text.trim()}` : "").then(
        page => { if (live) { setFound(page ? { rows: page.rows, total: page.total } : { rows: [], total: 0 }); setError(""); } },
        (reason: unknown) => { if (live) setError(errorMessage(reason)); });
    }, 120);
    return () => { live = false; window.clearTimeout(timer); };
  }, [archive.id, text, archive.editRevision]);
  return <div className={styles.picker} role="group" aria-label={`Add a sound's files to ${group}`}>
    <div className={styles.pickerField}>
      <input className={styles.input} type="search" autoFocus spellCheck={false} placeholder="Name or ID"
        aria-label="Find a sound" value={text} onChange={event => setText(event.target.value)}
        onKeyDown={event => {
          if (event.key === "Escape") { event.stopPropagation(); onClose(); }
          else if (event.key === "Enter" && found?.rows[0] && !busy) onPick(found.rows[0]);
        }} />
      <button type="button" className={panel.button} data-small="" onClick={onClose}>Cancel</button>
    </div>
    {error ? <p className={styles.status} data-error="">{error}</p>
      : found && <ul className={styles.found} aria-label="Sounds">
        {found.rows.length === 0 && <li className={styles.aside}>No matching sounds.</li>}
        {found.rows.map(sound => <li key={sound.sound_id}>
          <button type="button" disabled={busy} onClick={() => onPick(sound)}>
            <span className={styles.muted}>{sound.sound_id}</span><TypePill type={sound.sound_type} /><span className={styles.cellText}>{sound.name}</span>
          </button>
        </li>)}
        {found.total > found.rows.length && <li className={styles.more}>{(found.total - found.rows.length).toLocaleString("en-US")} more: type more of the name.</li>}
      </ul>}
  </div>;
}

/** Omit applied to each member of a union */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
