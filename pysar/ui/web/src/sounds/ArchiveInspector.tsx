import type { ReactNode } from "react";
import type { ArchiveInfo, DsMemory, GameSection, MemoryGrowth } from "../../shared/archiveInfo";
import { CheckCircleIcon, FindFilesIcon, ViewIcon } from "../icons";
import { archiveVersion } from "../shell/archiveVersion";
import { innerName, labelPart } from "../shell/archiveLabel";
import { badgeFamily, PlatformBadge } from "../shell/PlatformBadge";
import { GameIcon } from "../shell/GameIcon";
import type { ArchiveTab, TabView } from "../shell/useArchiveTabs";
import { revealLabel } from "../common";
import { useHostFetch } from "../views/useHostFetch";
import viewColors from "../sidebar/viewColors.module.css";
import { breakable } from "./InspectorParts";
import { formatBytes } from "./useSoundDetails";
import view from "./StreamView.module.css";
import styles from "./ArchiveInspector.module.css";

// The inspector for the archive itself, shown from the nav's Archive Info and while no sound is
// inspected. Each count opens its view. Most of it comes with the tab (ArchiveDocument). The rest
// comes from desktop.getArchiveInfo (archives/archive_info.py) and refreshes after each edit and
// save.

// The DS calls its sound sets sequence archives
const SOUND_SETS: Record<string, string> = { DS: "Sequence archives" };

export function ArchiveInspector({ archive, onReveal, onOpenView }: {
  archive: ArchiveTab;
  /** Shows the archive's file in the system's file manager */
  onReveal(id: string): void;
  onOpenView(view: TabView): void;
}) {
  const { info, loading } = useArchiveInfo(archive);
  const unknown = loading ? "…" : "Unknown";
  const { summary, streams } = archive;
  const version = archiveVersion(archive.platform, summary.version, badgeFamily(archive));
  const name = archive.inner ? innerName(archive.inner) : archive.title;
  const part = archive.inner ? null : labelPart(archive);
  const count = (value: number) => value.toLocaleString("en-US");

  return <section className={`${view.inspector} ${styles.inspector}`} aria-label="Archive info">
    <header className={view.header}>
      <div className={view.kicker}>
        <PlatformBadge platform={archive.platform} family={badgeFamily(archive)} />
        {version && <span className={styles.version} title={version.title}>{version.label}</span>}
      </div>
      <div className={styles.named}>
        <GameIcon game={archive.game} size="heading" />
        <div className={styles.title}>
          <h3 className={view.name}>{breakable(name)}</h3>
          {part && <p className={styles.part}>{breakable(part)}</p>}
        </div>
      </div>
    </header>

    <section className={view.section} aria-label="Contents">
      <h4 className={view.heading}>Contents</h4>
      <ul className={styles.rows}>
        <Row view="sounds" label="Sounds" count={count(summary.sound_count)} onOpen={onOpenView} />
        <Kind kind="seq" label="Sequences" count={summary.seq_count} />
        <Kind kind="wave" label="Waves" count={summary.wave_count} />
        <Kind kind="strm" label="Streams" count={summary.stream_count} />
        {/* An Alto collection has no banks or wave archives. Its groups and mix come from the game's files, not the
            collection, so its counts here would be wrong. */}
        {archive.family !== "Alto" && <>
          <Row view="banks" label="Banks" count={count(summary.bank_count)} onOpen={onOpenView} />
          <Row view="waves" label="Wave archives" count={info ? count(info.waveArchives) : unknown} onOpen={onOpenView} />
          <Row view="groups" label="Groups" count={count(summary.group_count)} onOpen={onOpenView} />
          <Row view="players" label="Players" count={count(summary.player_count)} onOpen={onOpenView} />
        </>}
      </ul>
    </section>

    <section className={view.section} aria-label="File">
      <h4 className={view.heading}>{archive.inner ? "ROM file" : "File"}</h4>
      <dl className={styles.list}>
        <Fact label="Size">{info ? info.file.size === null ? "Not found" : formatBytes(info.file.size) : unknown}</Fact>
        {info?.file.modified != null && <Fact label="Modified">
          {new Date(info.file.modified).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</Fact>}
        {archive.game && archive.game.name !== name && <Fact label="Game">{archive.game.name}</Fact>}
        <Fact label="Embedded files" hint="The files the archive holds itself">{count(summary.embedded_file_count)}</Fact>
        {streams.total > 0 && <Fact label="External files" hint="The streams the archive plays from files beside it"
          warning={streams.missing ? `${count(streams.missing)} missing` : undefined}>{count(streams.total)}</Fact>}
        {info && info.soundSets > 0 && <Fact label={SOUND_SETS[archive.platform] ?? "Sound sets"}>{count(info.soundSets)}</Fact>}
      </dl>
      <dl className={view.paths}>
        <div><dt>Location</dt><dd>{archive.path}</dd></div>
        {archive.inner && <div><dt>Archive path</dt><dd>{archive.inner}</dd></div>}
      </dl>
      <div className={view.actions}>
        <button type="button" className={styles.reveal} onClick={() => onReveal(archive.id)}><FindFilesIcon /><span>{revealLabel()}</span></button>
      </div>
    </section>

    {info?.dsMemory && <DsMemorySection memory={info.dsMemory} />}
    {info?.game?.map((section, index) => <GameSectionView key={`${section.title}/${index}`} section={section} />)}
  </section>;
}

/** One of the archive's lists by its count. Opens its view. */
function Row({ view: shown, label, count, onOpen }: { view: TabView; label: string; count: string; onOpen(view: TabView): void }) {
  return <li>
    <button type="button" className={`${styles.row} ${viewColors.colored}`} data-view={shown} onClick={() => onOpen(shown)}>
      <ViewIcon view={shown} /><span>{label}</span><span className={styles.count}>{count}</span>
    </button>
  </li>;
}

/** How many of the sounds are of one kind, under Sounds */
function Kind({ kind, label, count }: { kind: "seq" | "wave" | "strm"; label: string; count: number }) {
  if (!count) return null;
  return <li className={styles.kind} data-kind={kind}><span>{label}</span><span className={styles.count}>{count.toLocaleString("en-US")}</span></li>;
}

function Fact({ label, hint, warning, children }: { label: string; hint?: string; warning?: string; children: ReactNode }) {
  return <div title={hint}>
    <dt>{label}</dt>
    <dd>{warning && <span className={styles.warning}>{warning}</span>}{children}</dd>
  </div>;
}

/** DS memory: what grew since the archive was opened, and the players' heaps */
function DsMemorySection({ memory }: { memory: DsMemory }) {
  const grown = memory.files.length + memory.groups.length + (memory.tables ? 1 : 0);
  return <section className={view.section} aria-label="Game memory">
    <h4 className={view.heading}>Game memory</h4>
    {memory.error ? <p className={`${view.note} ${styles.warning}`}>Couldn't calculate memory growth: {memory.error}</p>
      : grown === 0 ? <p className={styles.fits}><CheckCircleIcon />No memory growth.</p>
        : <>
          <p className={view.note}>DS games size sound memory for the archive as it shipped. What grew may not load in the game.</p>
          <Growths title="Files" items={memory.files} more={memory.moreFiles} />
          <Growths title="Groups" items={memory.groups} more={memory.moreGroups} />
          {memory.tables && <Growths title="Tables" items={[{ name: "INFO and FAT", ...memory.tables }]} more={0} />}
        </>}
    {memory.heaps.length > 0 && <>
      <h5 className={styles.subheading}>Player heaps</h5>
      <dl className={styles.list}>
        {memory.heaps.map(heap => <Fact key={heap.name} label={heap.name} hint="The heap the game makes for what this player plays">{formatBytes(heap.size)}</Fact>)}
      </dl>
    </>}
  </section>;
}

function Growths({ title, items, more }: { title: string; items: MemoryGrowth[]; more: number }) {
  if (!items.length) return null;
  return <>
    <h5 className={styles.subheading}>{title}</h5>
    <dl className={styles.list}>
      {items.map((item, index) => <div key={`${item.name}/${index}`} title={`${formatBytes(item.loaded)} when opened, ${formatBytes(item.size)} now`}>
        <dt>{item.name}</dt><dd className={styles.growth}>+{formatBytes(item.size - item.loaded)}</dd>
      </div>)}
      {more > 0 && <div><dt>And {more.toLocaleString("en-US")} more</dt><dd /></div>}
    </dl>
  </>;
}

/** Extra JAudio game data as pysar_core describes it, like the AudioRes/Info tables
    (desktop.getArchiveInfo's game) */
function GameSectionView({ section }: { section: GameSection }) {
  return <section className={view.section} aria-label={section.title}>
    <h4 className={view.heading}>{section.title}</h4>
    {section.facts.length > 0 && <dl className={styles.list}>
      {section.facts.map(fact => <Fact key={fact.label} label={fact.label}>{fact.value}</Fact>)}
    </dl>}
    {section.lines.length > 0 && <ul className={styles.lines}>
      {section.lines.map((line, index) => <li key={index}>{line}</li>)}
    </ul>}
  </section>;
}

/** Host-side archive info, refetched after each edit and save. The last answer stays while it
    loads. info is null before the first answer, after an error and from a host without it. */
function useArchiveInfo(archive: ArchiveTab): { info: ArchiveInfo | null; loading: boolean } {
  const { id, editRevision, dirty } = archive;
  const answer = useHostFetch<ArchiveInfo | null>(id, `${editRevision}/${dirty}`, () => window.desktop.getArchiveInfo(id));
  return { info: answer.error ? null : answer.value ?? null, loading: answer.stale };
}
