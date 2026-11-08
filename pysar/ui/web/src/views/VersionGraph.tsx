import { Fragment, useContext, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { ArchiveVersion, Branches, VersionChange } from "../../shared/sidebar";
import { ArrowRightIcon, BranchIcon, PencilIcon, SmallCheckIcon, SmallChevronDownIcon, SmallChevronRightIcon, SmallCloseIcon } from "../icons";
import { showError } from "../shell/ArchiveErrors";
import type { ArchiveTab } from "../shell/useArchiveTabs";
import { versionTime } from "../sidebar/historyModel";
import panel from "../sidebar/panel.module.css";
import { SoundPlayerContext } from "../sounds/playerContext";
import { changesPlayback } from "./patchModel";
import { skipText } from "./patchWording";
import { layoutGraph, UNSAVED, type GraphRow, type LaneLine } from "./graphLayout";
import { VersionChangeList } from "./VersionChangeList";
import styles from "./VersionGraph.module.css";

// The Versions view's graph: the archive file's versions as branches, like git's, with the newest first. Each save
// adds a version to the current branch. Switching branch writes that branch's newest version to the file. Rows open
// to what their version changed, and each change can be reverted. Compare compares any two versions or a version with
// the archive as it is.

// Lane geometry in px. Keep ROW in sync with .row's height in VersionGraph.module.css.
const LANE = 14;
const EDGE = 10;
const ROW = 36;
const MIDDLE = ROW / 2;
const COLORS = 6;

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;
const versionLabel = (version: ArchiveVersion) => version.name ?? (version.kind === "opened" ? "Original" : "Saved");
const laneX = (lane: number) => EDGE + lane * LANE;
const laneColor = (lane: number) => styles[`lane${lane % COLORS}`];

interface Comparison { earlier: string; later: string | null }

/** The archive's versions and branches, loaded again whenever they change. undefined while loading. */
function useVersionGraph(id: string): { versions: ArchiveVersion[] | null; branches: Branches | null } | undefined {
  const [graph, setGraph] = useState<{ versions: ArchiveVersion[] | null; branches: Branches | null } | undefined>(undefined);
  useEffect(() => {
    let current = true;
    const load = () => void Promise.all([window.desktop.getVersions(id), window.desktop.getBranches(id)]).then(
      ([versions, branches]) => { if (current) setGraph({ versions, branches }); }, () => {});
    load();
    const stop = window.desktop.onVersionsChanged(change => { if (change.id === id) load(); });
    return () => { current = false; stop(); };
  }, [id]);
  return graph;
}

/** Reverts one change of a version as a new edit. The playing sound continues with the result, like after an edit. */
function useRevert(archiveId: string) {
  const player = useContext(SoundPlayerContext);
  return async (earlier: string, later: string, change: VersionChange) => {
    try {
      const outcomes = await window.desktop.revertChange(archiveId, earlier, later, change);
      const skipped = outcomes.find(outcome => outcome.skip);
      if (skipped && outcomes.every(outcome => outcome.skip)) showError("Couldn't revert the change", skipText(skipped));
      const held = player?.getSnapshot();
      if (player && held?.documentId === archiveId && held.sound && changesPlayback(outcomes, held.sound.name)) {
        player.replay(archiveId, held.sound.sound_id);
      }
    } catch (error) {
      showError("Couldn't revert the change", error);
    }
  };
}

export function VersionGraph({ archive, edits }: { archive: ArchiveTab; edits: number }) {
  const graph = useVersionGraph(archive.id);
  const headingId = useId();
  const revert = useRevert(archive.id);
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  const [renaming, setRenaming] = useState<string | null>(null);
  const [branching, setBranching] = useState<{ at: string | null } | null>(null);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const versions = graph?.versions;
  const branches = graph?.branches;
  if (!versions?.length || !branches) return null;

  const layout = layoutGraph(versions, branches, archive.dirty);
  const byId = new Map(versions.map(version => [version.id, version]));
  const currentHead = branches.branches.find(branch => branch.name === branches.current)?.head ?? null;
  const width = laneX(layout.lanes - 1) + EDGE;
  const toggle = (id: string) => setOpened(old => {
    const next = new Set(old);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const act = (action: Promise<unknown>, failed: string) => void action.catch(error => showError(failed, error));
  const rename = (version: ArchiveVersion, name: string | null) => {
    setRenaming(null);
    if (name !== (version.name ?? "")) act(window.desktop.renameVersion(archive.id, version.id, name), "Couldn't rename the version");
  };

  return <section className={styles.versions} aria-labelledby={headingId} style={{ "--lanes-width": `${width}px` } as CSSProperties}>
    <h2 id={headingId} className={styles.srOnly}>Versions</h2>
    <BranchBar archive={archive} branches={branches} laneOf={layout.laneOf} onNew={() => setBranching({ at: null })} act={act} />
    {branching && <NewBranch archive={archive} at={branching.at} label={branching.at ? versionLabel(byId.get(branching.at)!) : null}
      onDone={() => setBranching(null)} />}
    {comparison && <ComparePanel archive={archive} versions={versions} comparison={comparison} onChange={setComparison}
      onClose={() => setComparison(null)} onRevert={revert} />}

    <ol className={styles.graph} aria-label="Versions">
      {layout.rows.map((row, index) => {
        const next = layout.rows[index + 1];
        if (row.id === UNSAVED) return <li key={row.id} className={styles.row} data-unsaved="">
          <Lines row={row} width={width} />
          <div className={styles.content}>
            <span className={styles.unsavedLabel}>Unsaved changes</span>
            <span className={styles.meta}>{edits === 1 ? "1 edit" : `${edits.toLocaleString("en-US")} edits`}</span>
          </div>
        </li>;
        const version = byId.get(row.id)!;
        const original = version.parent === null;
        const label = versionLabel(version);
        const shown = row.id === currentHead && !archive.dirty;
        const open = !original && opened.has(row.id);
        const elsewhere = fileName(version.path) !== fileName(archive.path) ? fileName(version.path) : null;
        return <Fragment key={row.id}>
          <li className={styles.row} data-shown={shown || undefined} data-original={original || undefined}>
            <Lines row={row} width={width} current={row.id === currentHead} original={original} />
            <div className={styles.content}>
              {renaming === row.id
                ? <InlineName initial={version.name ?? ""} placeholder={label} label="Version name" onDone={name => rename(version, name)} />
                : original ? <span className={styles.label} title={version.path}>{label}</span>
                  : <button type="button" className={styles.toggle} aria-expanded={open} title={version.path} onClick={() => toggle(row.id)}>
                    <span className={styles.label}>{label}</span><SmallChevronRightIcon className={styles.chevron} />
                  </button>}
              {row.heads.map(name => <BranchPill key={name} name={name} lane={layout.laneOf.get(name) ?? row.lane}
                current={name === branches.current} />)}
              {elsewhere && <span className={styles.meta}>{elsewhere}</span>}
              <span className={styles.end}>
                <span className={styles.actions}>
                  {renaming !== row.id && <button type="button" className={styles.iconAction} aria-label={`Rename ${label}`} title="Rename"
                    onClick={() => setRenaming(row.id)}><PencilIcon /></button>}
                  <button type="button" className={styles.textAction} onClick={() => setBranching({ at: row.id })}>Branch</button>
                  {!shown && <button type="button" className={styles.textAction}
                    onClick={() => setComparison({ earlier: row.id, later: null })}>Compare</button>}
                  {!shown && <button type="button" className={styles.textAction}
                    onClick={() => act(window.desktop.restoreVersion(archive.id, row.id), "Couldn't restore the version")}>Restore</button>}
                </span>
                <time className={styles.time} dateTime={new Date(version.created * 1000).toISOString()}>{versionTime(version.created)}</time>
              </span>
            </div>
          </li>
          {open && version.parent && <li className={styles.between}>
            <Passing lanes={next ? row.below : []} width={width} />
            <div className={styles.betweenContent}>
              <LoadedChanges load={() => window.desktop.getVersionChanges(archive.id, row.id)} loadKey={`${archive.id}/${row.id}`}
                onRevert={change => revert(version.parent!, row.id, change)} />
            </div>
          </li>}
        </Fragment>;
      })}
    </ol>
  </section>;
}

/** A row's part of the lines and its node */
function Lines({ row, width, current = false, original = false }: { row: GraphRow; width: number; current?: boolean; original?: boolean }) {
  const x = laneX(row.lane);
  const unsaved = row.id === UNSAVED;
  return <svg className={styles.lines} width={width} height={ROW} viewBox={`0 0 ${width} ${ROW}`} aria-hidden="true">
    {row.passing.map(line => <path key={`p${line.lane}`} className={laneColor(line.lane)} data-dashed={line.dashed || undefined}
      d={`M${laneX(line.lane)} 0V${ROW}`} />)}
    {row.arriving.map((line, index) => {
      const from = laneX(line.from);
      const d = from === x ? `M${x} 0V${MIDDLE}` : `M${from} 0C${from} ${MIDDLE * 0.7} ${x} ${MIDDLE * 0.3} ${x} ${MIDDLE}`;
      return <path key={`a${index}`} className={laneColor(line.from)} data-dashed={line.dashed || undefined} d={d} />;
    })}
    {row.leaving.map(line => <path key={`l${line.lane}`} className={laneColor(line.lane)} data-dashed={line.dashed || undefined}
      d={`M${x} ${MIDDLE}V${ROW}`} />)}
    <circle className={`${styles.node} ${laneColor(row.lane)}`} cx={x} cy={MIDDLE} r={current ? 5 : 4}
      data-current={current || undefined} data-hollow={original || unsaved || undefined} data-dashed={unsaved || undefined} />
  </svg>;
}

/** The lines passing what shows between two rows */
function Passing({ lanes, width }: { lanes: LaneLine[]; width: number }) {
  return <span className={styles.passing} style={{ width }} aria-hidden="true">
    {lanes.map(line => <span key={line.lane} className={`${styles.passingLine} ${laneColor(line.lane)}`} style={{ left: laneX(line.lane) }}
      data-dashed={line.dashed || undefined} />)}
  </span>;
}

function BranchPill({ name, lane, current }: { name: string; lane: number; current: boolean }) {
  return <span className={`${styles.pill} ${laneColor(lane)}`} data-current={current || undefined}
    title={current ? `${name}, the current branch` : name}>
    {current && <SmallCheckIcon className={styles.pillIcon} />}<span className={styles.pillName}>{name}</span>
  </span>;
}

/** The current branch with a menu of the others, and New branch */
function BranchBar({ archive, branches, laneOf, onNew, act }: {
  archive: ArchiveTab; branches: Branches; laneOf: Map<string, number>; onNew(): void; act(action: Promise<unknown>, failed: string): void;
}) {
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", escape); };
  }, [open]);
  const lane = (name: string) => laneOf.get(name) ?? 0;
  const renameBranch = (name: string, newName: string | null) => {
    setRenaming(null);
    if (newName && newName !== name) act(window.desktop.renameBranch(archive.id, name, newName), "Couldn't rename the branch");
  };

  return <div className={styles.branchBar}>
    <div ref={menu} className={styles.branchMenuAnchor}>
      <button type="button" className={styles.branchButton} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <BranchIcon className={`${styles.branchIcon} ${laneColor(lane(branches.current))}`} />
        <span className={styles.branchName}>{branches.current}</span>
        <SmallChevronDownIcon className={styles.branchChevron} />
      </button>
      {open && <div className={styles.branchMenu} role="menu" aria-label="Branches">
        {branches.branches.map(branch => {
          const current = branch.name === branches.current;
          if (renaming === branch.name) return <div key={branch.name} className={styles.branchItem}>
            <InlineName initial={branch.name} placeholder={branch.name} label="Branch name" onDone={name => renameBranch(branch.name, name)} />
          </div>;
          return <div key={branch.name} className={styles.branchItem} data-current={current || undefined}>
            <button type="button" role="menuitemradio" aria-checked={current} className={styles.branchChoice}
              onClick={() => { setOpen(false); if (!current) act(window.desktop.switchBranch(archive.id, branch.name), "Couldn't switch branch"); }}>
              <span className={`${styles.dot} ${laneColor(lane(branch.name))}`} />
              <span className={styles.branchName}>{branch.name}</span>
              {current && <SmallCheckIcon className={styles.check} />}
            </button>
            <button type="button" className={styles.iconAction} aria-label={`Rename ${branch.name}`} title="Rename"
              onClick={() => setRenaming(branch.name)}><PencilIcon /></button>
            {!current && <button type="button" className={styles.iconAction} aria-label={`Delete ${branch.name}`} title="Delete"
              onClick={() => { setOpen(false); act(window.desktop.deleteBranch(archive.id, branch.name), "Couldn't delete the branch"); }}>
              <SmallCloseIcon /></button>}
          </div>;
        })}
      </div>}
    </div>
    <button type="button" className={panel.button} data-small="" onClick={onNew}>New branch</button>
  </div>;
}

/** Names a new branch, made at a version or at the current branch's newest with label null */
function NewBranch({ archive, at, label, onDone }: { archive: ArchiveTab; at: string | null; label: string | null; onDone(): void }) {
  const [error, setError] = useState("");
  const create = async (name: string | null) => {
    if (!name) { onDone(); return; }
    try {
      if (await window.desktop.createBranch(archive.id, name, at)) onDone();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };
  return <div className={styles.newBranch}>
    <BranchIcon className={styles.newBranchIcon} />
    <InlineName initial="" placeholder="Branch name" label="New branch name" onDone={name => void create(name)} keepOpen />
    {label && <span className={styles.meta}>at {label}</span>}
    {error && <span className={styles.error} role="alert">{error}</span>}
  </div>;
}

/** Two versions picked to compare, or a version and the archive as it is ("Current") */
function ComparePanel({ archive, versions, comparison, onChange, onClose, onRevert }: {
  archive: ArchiveTab; versions: readonly ArchiveVersion[]; comparison: Comparison; onChange(comparison: Comparison): void; onClose(): void;
  onRevert(earlier: string, later: string, change: VersionChange): void;
}) {
  const option = (version: ArchiveVersion) => <option key={version.id} value={version.id}>
    {versionLabel(version)} · {version.branch} · {versionTime(version.created)}</option>;
  const { earlier, later } = comparison;
  // The archive as it is changes with every edit
  const loadKey = `${archive.id}/${earlier}/${later ?? `current/${archive.editRevision}`}`;
  return <div className={styles.compare} role="group" aria-label="Compare versions">
    <div className={styles.compareBar}>
      <select className={styles.compareSelect} aria-label="From" value={earlier}
        onChange={event => onChange({ earlier: event.target.value, later })}>{versions.map(option)}</select>
      <ArrowRightIcon className={styles.compareArrow} aria-label="to" />
      <select className={styles.compareSelect} aria-label="To" value={later ?? ""}
        onChange={event => onChange({ earlier, later: event.target.value || null })}>
        <option value="">Current</option>{versions.map(option)}
      </select>
      <button type="button" className={styles.iconAction} aria-label="Close comparison" title="Close" onClick={onClose}><SmallCloseIcon /></button>
    </div>
    {earlier === later ? <p className={panel.status}>The same version.</p>
      : <LoadedChanges load={() => window.desktop.compareVersions(archive.id, earlier, later)} loadKey={loadKey}
        onRevert={later ? change => onRevert(earlier, later, change) : undefined} />}
  </div>;
}

/** Changes from the host, loaded again when loadKey changes. The last ones stay while the next load. */
function LoadedChanges({ load, loadKey, onRevert }: {
  load(): Promise<VersionChange[] | null>; loadKey: string; onRevert?: (change: VersionChange) => void;
}) {
  const [found, setFound] = useState<VersionChange[] | null | undefined>(undefined);
  const [failed, setFailed] = useState<string | null>(null);
  const latest = useRef(load);
  latest.current = load;
  useEffect(() => {
    let current = true;
    latest.current().then(changes => { if (current) setFound(changes); }, () => { if (current) setFailed(loadKey); });
    return () => { current = false; };
  }, [loadKey]);

  if (failed === loadKey) return <p className={panel.status} data-error="">Couldn't compare the versions.</p>;
  if (found === undefined) return <p className={panel.status} role="status">Comparing…</p>;
  if (!found?.length) return <p className={panel.status}>No changes.</p>;
  return <VersionChangeList changes={found} onRevert={onRevert} />;
}

/** Inline name field. Enter or leaving the field keeps the name, Escape cancels. An empty name is null. With keepOpen
    the field stays after Enter, for a caller that closes it once the name is taken. */
function InlineName({ initial, placeholder, label, onDone, keepOpen = false }: {
  initial: string; placeholder: string; label: string; onDone(name: string | null): void; keepOpen?: boolean;
}): ReactNode {
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  const finish = (name: string | null) => {
    if (done.current) return;
    done.current = !keepOpen;
    onDone(name);
  };
  return <input ref={input} className={styles.nameField} type="text" defaultValue={initial} placeholder={placeholder} aria-label={label}
    maxLength={80} spellCheck={false} autoComplete="off"
    onKeyDown={event => {
      if (event.key === "Enter") { event.preventDefault(); finish(event.currentTarget.value.trim() || null); }
      else if (event.key === "Escape") { event.preventDefault(); done.current = false; finish(keepOpen ? null : initial || null); }
    }}
    onBlur={event => { if (!keepOpen) finish(event.currentTarget.value.trim() || null); }} />;
}
