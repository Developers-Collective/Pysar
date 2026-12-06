// The inspector for the archive itself, shown from the nav's Archive Info and
// while no sound is inspected. Each count opens its view. Most of it comes with
// the tab (ArchiveDocument). The rest comes from desktop.getArchiveInfo
// (sessions/archive_info.py) and refreshes after each edit and save.

import type { ReactNode } from "react";
import type { ArchiveInfo, GameSection } from "../../../shared/archiveInfo";
import { useHostFetch } from "../../core/useHostFetch";
import { count, revealLabel } from "../../core/wording/words";
import { innerName, labelPart } from "../../core/workspace/archiveLabel";
import { archiveVersion } from "../../core/workspace/archiveVersion";
import type { ArchiveTab, TabView } from "../../core/workspace/useArchiveTabs";
import view from "../../ui/details/Details.module.css";
import { breakable } from "../../ui/details/InspectorParts";
import { GameIcon } from "../../ui/GameIcon";
import { FindFilesIcon, ViewIcon } from "../../ui/icons";
import { PlatformBadge } from "../../ui/PlatformBadge";
import { badgeFamily } from "../../ui/platformBadgeModel";
import styles from "./ArchiveInspector.module.css";
import { getArchiveInfo } from "./detailsHost";
import { BESIDE_HINT, BESIDE_LABEL, EMBEDDED_HINT, missingCount } from "./detailsWords";
import { formatBytes } from "./useSoundDetails";

// The DS calls its sound sets sequence archives.
const SOUND_SETS: Record<string, string> = { DS: "Sequence archives" };

/** Show archive facts and links to its sounds and other views. */
export function ArchiveInspector({
  archive,
  onReveal,
  onOpenView,
}: {
  archive: ArchiveTab;

  /** Show the archive's file in the system's file manager. */
  onReveal(id: string): void;
  onOpenView(view: TabView): void;
}) {
  const { info, loading } = useArchiveInfo(archive);
  const unknown = loading ? "…" : "Unknown";
  const { summary, externalFiles } = archive;
  const version = archiveVersion(archive.platform, summary.version, badgeFamily(archive));
  const name = archive.inner ? innerName(archive.inner) : archive.title;
  const part = archive.inner ? null : labelPart(archive);

  // Alto collections have no banks or wave archives. Their groups and mix
  // come from game files, so archive counts do not describe them.
  return (
    <section className={`${view.inspector} ${styles.inspector}`} aria-label="Archive info">
      <header className={view.header}>
        <div className={view.kicker}>
          <PlatformBadge platform={archive.platform} family={badgeFamily(archive)} />
          {version && (
            <span className={styles.version} title={version.title}>
              {version.label}
            </span>
          )}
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
          {archive.family !== "Alto" && (
            <>
              <Row view="banks" label="Banks" count={count(summary.bank_count)} onOpen={onOpenView} />
              <Row
                view="waves"
                label="Wave archives"
                count={info ? count(info.waveArchives) : unknown}
                onOpen={onOpenView}
              />
              <Row view="groups" label="Groups" count={count(summary.group_count)} onOpen={onOpenView} />
              <Row view="players" label="Players" count={count(summary.player_count)} onOpen={onOpenView} />
            </>
          )}
        </ul>
      </section>

      <section className={view.section} aria-label="File">
        <h4 className={view.heading}>{archive.inner ? "ROM file" : "File"}</h4>
        <dl className={view.list}>
          <Fact label="Size">
            {info ? (info.file.size === null ? "Not found" : formatBytes(info.file.size)) : unknown}
          </Fact>
          {info?.file.modified != null && (
            <Fact label="Modified">
              {new Date(info.file.modified).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}
            </Fact>
          )}
          {archive.game && archive.game.name !== name && <Fact label="Game">{archive.game.name}</Fact>}
          <Fact label="Embedded files" hint={EMBEDDED_HINT}>
            {count(summary.embedded_file_count)}
          </Fact>
          {externalFiles.total > 0 && (
            <Fact
              label={BESIDE_LABEL}
              hint={BESIDE_HINT}
              warning={externalFiles.missing ? missingCount(externalFiles.missing) : undefined}
            >
              {count(externalFiles.total)}
            </Fact>
          )}
          {info && info.soundSets > 0 && (
            <Fact label={SOUND_SETS[archive.platform] ?? "Sound sets"}>{count(info.soundSets)}</Fact>
          )}
        </dl>
        <dl className={view.paths}>
          <div>
            <dt>Location</dt>
            <dd>{archive.path}</dd>
          </div>
          {archive.inner && (
            <div>
              <dt>Archive path</dt>
              <dd>{archive.inner}</dd>
            </div>
          )}
        </dl>
        <div className={view.actions}>
          <button type="button" className={styles.reveal} onClick={() => onReveal(archive.id)}>
            <FindFilesIcon />
            <span>{revealLabel()}</span>
          </button>
        </div>
      </section>

      {info?.game?.map((section, index) => (
        <GameSectionView key={`${section.title}/${index}`} section={section} />
      ))}
    </section>
  );
}

/**
 * A button for one of the archive's lists with its count, like "Banks 12". A
 * click opens the list's view.
 */
function Row({
  view: shown,
  label,
  count,
  onOpen,
}: {
  view: TabView;
  label: string;
  count: string;
  onOpen(view: TabView): void;
}) {
  return (
    <li>
      <button type="button" className={styles.row} onClick={() => onOpen(shown)}>
        <ViewIcon view={shown} />
        <span>{label}</span>
        <span className={styles.count}>{count}</span>
      </button>
    </li>
  );
}

/** The count of sounds of one kind, under the Sounds row. Hidden at zero. */
function Kind({ kind, label, count: sounds }: { kind: "seq" | "wave" | "strm"; label: string; count: number }) {
  if (!sounds) {
    return null;
  }

  return (
    <li className={styles.kind} data-kind={kind}>
      <span>{label}</span>
      <span className={styles.count}>{count(sounds)}</span>
    </li>
  );
}

function Fact({
  label,
  hint,
  warning,
  children,
}: {
  label: string;
  hint?: string;
  warning?: string;
  children: ReactNode;
}) {
  return (
    <div title={hint}>
      <dt>{label}</dt>
      <dd>
        {warning && <span className={styles.warning}>{warning}</span>}
        {children}
      </dd>
    </div>
  );
}

/**
 * Show extra JAudio game data supplied by the host, such as AudioRes/Info
 * tables.
 */
function GameSectionView({ section }: { section: GameSection }) {
  return (
    <section className={view.section} aria-label={section.title}>
      <h4 className={view.heading}>{section.title}</h4>
      {section.facts.length > 0 && (
        <dl className={view.list}>
          {section.facts.map(fact => (
            <Fact key={fact.label} label={fact.label}>
              {fact.value}
            </Fact>
          ))}
        </dl>
      )}
      {section.lines.length > 0 && (
        <ul className={styles.lines}>
          {section.lines.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * Fetch the archive facts that the tab doesn't carry, like the file's size.
 * The fetch repeats after each edit and save.
 *
 * While a fetch runs, the last answer stays and loading is true. info is null
 * before the first answer, after an error and when the host lacks the call.
 */
function useArchiveInfo(archive: ArchiveTab): { info: ArchiveInfo | null; loading: boolean } {
  const { id, editRevision, dirty } = archive;
  const answer = useHostFetch<ArchiveInfo | null>(id, `${editRevision}/${dirty}`, () => getArchiveInfo(id));

  return { info: answer.error ? null : (answer.value ?? null), loading: answer.stale };
}
