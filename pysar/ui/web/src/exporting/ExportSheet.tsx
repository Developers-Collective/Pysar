import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import type { ArchiveDocument } from "../../shared/archives";
import type { ExistingFiles, SoundExportChoices, SoundExportProgress, SoundExportResult } from "../../shared/exporting";
import { errorMessage, revealLabel } from "../common";
import { CheckIcon, FolderIcon, KindIcon, WarningIcon } from "../icons";
import { pasteToken } from "../pasting/pasteSheetModel";
import { Problem } from "../pasting/SheetParts";
import paste from "../pasting/PasteSheet.module.css";
import { showError } from "../shell/ArchiveErrors";
import { closePageMenus } from "../shell/menuState";
import { PlatformBadge } from "../shell/PlatformBadge";
import { breakable } from "../sounds/InspectorParts";
import { MOST_FADE, MOST_LOOPS, conflictsText, exportOptions, folderName, initialChoices, kindCount,
  kindHeading, kindsSummary, offersSplit, parentPath, parseFade, parseLoops, progressShare, progressText,
  rendersAudio, resultTitle, sheetTitle, wroteFiles, type ExportChoices } from "./exportModel";
import { setSoundExportRunning, type ShownSoundExport } from "./soundExport";
import styles from "./ExportSheet.module.css";

// The export sheet: what's being exported, then groups for a format per kind of sound, the audio options and the
// destination. Then the progress, and what was written. It looks like the paste sheet and shares its stylesheet.

type Done = Extract<SoundExportResult, { status: "done" }>;

type Phase =
  | { name: "loading" }
  | { name: "ready"; problem: string | null }
  | { name: "conflicts"; folder: string; names: string[] }
  | { name: "running"; token: string; progress: SoundExportProgress | null; share: number; cancelling: boolean }
  | { name: "done"; result: Done }
  | { name: "failed"; message: string };

export function ExportSheet({ request, archive, onClose }: {
  request: ShownSoundExport; archive: ArchiveDocument | null; onClose(ok: boolean): void;
}) {
  const [choices, setChoices] = useState<SoundExportChoices | null>(null);
  const [chosen, setChosen] = useState<ExportChoices | null>(null);
  const [phase, setPhase] = useState<Phase>({ name: "loading" });
  // Typed text of the number fields until they lose focus
  const [typed, setTyped] = useState<{ loops?: string; fade?: string }>({});
  const layer = useRef<HTMLDialogElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const id = useId();
  const { archiveId, soundIds } = request;

  useLayoutEffect(() => {
    closePageMenus();
    const element = layer.current;
    if (element && !element.open) element.showModal();
    sheet.current?.focus();
  }, []);

  useEffect(() => {
    let current = true;
    window.desktop.getSoundExportChoices(archiveId, soundIds).then(found => {
      if (!current) return;
      if (!found.count) {
        setPhase({ name: "failed", message: "None of these sounds are in the archive anymore." });
        return;
      }
      const start = initialChoices(found, request.folder);
      setChoices(found);
      setChosen(start);
      setPhase({ name: "ready", problem: null });
    }, (reason: unknown) => { if (current) setPhase({ name: "failed", message: errorMessage(reason) }); });
    return () => { current = false; };
  }, [archiveId, soundIds, request.folder]);

  // Subscribed up front so no progress is missed while the export starts
  useEffect(() => window.desktop.onSoundExportProgress(progress => setPhase(shown =>
    shown.name === "running" && shown.token === progress.token
      ? { ...shown, progress, share: progressShare(progress, shown.share) } : shown)), []);

  const running = phase.name === "running";

  function change(changes: Partial<ExportChoices>) {
    setChosen(current => current && { ...current, ...changes });
  }

  function chooseFolder() {
    window.desktop.chooseSoundExportFolder(archiveId).then(folder => { if (folder) change({ folder }); },
      (reason: unknown) => setPhase({ name: "ready", problem: errorMessage(reason) }));
  }

  async function start(existing?: ExistingFiles, folder?: string) {
    if (!chosen) return;
    const token = pasteToken();
    setPhase({ name: "running", token, progress: null, share: 0, cancelling: false });
    setSoundExportRunning(true);
    let result: SoundExportResult | null;
    try {
      result = await window.desktop.exportSounds(archiveId, soundIds, exportOptions(chosen, token, existing),
        folder ?? chosen.folder);
    } catch (reason) {
      setSoundExportRunning(false);
      setPhase({ name: "ready", problem: errorMessage(reason) });
      return;
    }
    setSoundExportRunning(false);
    if (result === null) setPhase({ name: "ready", problem: null });
    else if (result.status === "done") setPhase({ name: "done", result });
    else if (result.status === "conflicts") {
      change({ folder: result.folder });
      setPhase({ name: "conflicts", folder: result.folder, names: result.conflicts });
    } else if (result.status === "cancelled") onClose(false);
    else setPhase({ name: "ready", problem: result.error });
  }

  function cancel() {
    if (phase.name === "running") {
      if (!phase.cancelling) void window.desktop.cancelSoundExport(phase.token).catch(() => {});
      setPhase({ ...phase, cancelling: true });
      return;
    }
    onClose(phase.name === "done" && wroteFiles(phase.result));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (phase.name === "ready" && chosen) void start();
  }

  const accent = choices?.kinds.reduce((most, kind) => kind.count > most.count ? kind : most).kind;
  const renders = choices && chosen ? rendersAudio(choices, chosen) : false;
  const splits = choices && chosen ? offersSplit(choices, chosen) : false;
  return <dialog ref={layer} className={paste.layer} aria-labelledby={`${id}-title`}
    onCancel={event => { event.preventDefault(); cancel(); }} onClose={() => onClose(false)}>
    <div className={paste.scrim} onClick={() => { if (!running) cancel(); }} />
    <section ref={sheet} className={paste.sheet} tabIndex={-1} data-accent={accent} data-phase={phase.name}
      aria-busy={running || phase.name === "loading" || undefined}>
      <header className={paste.header}>
        <h2 id={`${id}-title`} className={paste.title}>{phase.name === "done" ? resultTitle(phase.result)
          : sheetTitle(choices, soundIds.length)}</h2>
        <p className={paste.route}>
          {choices && <span>{kindsSummary(choices.kinds)}</span>}
          {archive && <span className={paste.place}><span>from</span><span className={paste.placeName}>{archive.title}</span>
            <PlatformBadge platform={archive.platform} /></span>}
        </p>
      </header>

      <form className={`${paste.body} ${styles.body}`} id={`${id}-form`} onSubmit={submit}>
        {phase.name === "failed" && <Problem title="Couldn't export the sounds" message={phase.message} />}
        {phase.name === "ready" && phase.problem && <Problem title="Couldn't export the sounds" message={phase.problem} />}
        {phase.name === "conflicts" && <div className={paste.problem} role="status">
          <WarningIcon />
          <div><p><strong>{conflictsText(phase.names)}</strong></p>
            {phase.names.length > 1 && <ul className={styles.conflicts}>
              {phase.names.slice(0, 5).map(name => <li key={name}>{breakable(name)}</li>)}
              {phase.names.length > 5 && <li>{(phase.names.length - 5).toLocaleString("en-US")} more</li>}
            </ul>}
          </div>
        </div>}
        {phase.name === "running" && <Running progress={phase.progress} share={phase.share} cancelling={phase.cancelling} />}
        {phase.name === "done" && <Result result={phase.result} />}
        {choices && chosen && (phase.name === "ready" || phase.name === "loading") && <>
          <Group id={`${id}-formats`} title="Format">
            {choices.kinds.map(kind => <Row key={kind.kind} id={`${id}-${kind.kind}`} label={<span className={styles.kindLabel}
              data-kind={kind.kind}><KindIcon kind={kind.kind} />{kindHeading(kind.kind)}
              <span className={styles.count}>{kind.count.toLocaleString("en-US")}</span></span>}>
              <select id={`${id}-${kind.kind}`} className={`${paste.select} ${styles.control}`}
                value={chosen.formats[kind.kind] ?? kind.formats[0]?.value} title={kindCount(kind.kind, kind.count)}
                onChange={event => change({ formats: { ...chosen.formats, [kind.kind]: event.target.value } })}>
                {kind.formats.map(format => <option key={format.value} value={format.value}>{format.label}</option>)}
              </select>
            </Row>)}
          </Group>

          {renders && <Group id={`${id}-audio`} title="Audio">
            <Row id={`${id}-loops`} label="Loops">
              <span className={styles.field}>
                <input id={`${id}-loops`} type="number" min={1} max={MOST_LOOPS} step={1}
                  value={typed.loops ?? String(chosen.loops)}
                  onChange={event => setTyped({ ...typed, loops: event.target.value })}
                  onBlur={() => { change({ loops: parseLoops(typed.loops ?? "", chosen.loops) }); setTyped({ ...typed, loops: undefined }); }} />
              </span>
            </Row>
            <Row id={`${id}-fade`} label="Fade-out">
              <span className={styles.field}>
                <input id={`${id}-fade`} type="number" min={0} max={MOST_FADE} step={0.5}
                  value={typed.fade ?? String(chosen.fade)}
                  onChange={event => setTyped({ ...typed, fade: event.target.value })}
                  onBlur={() => { change({ fade: parseFade(typed.fade ?? "", chosen.fade) }); setTyped({ ...typed, fade: undefined }); }} />
                <span className={styles.unit}>s</span>
              </span>
            </Row>
            <Row id={`${id}-quality`} label="Quality">
              <Choice id={`${id}-quality`} value={chosen.quality} options={choices.qualities}
                onChange={quality => change({ quality })} />
            </Row>
            {splits && <Row id={`${id}-split`} label="Split tracks" hint="One WAV per track">
              <input id={`${id}-split`} type="checkbox" role="switch" className={styles.switch} checked={chosen.split}
                onChange={event => change({ split: event.target.checked })} />
            </Row>}
          </Group>}

          <Group id={`${id}-destination`} title="Destination">
            <Place folder={chosen.folder}>
              <button type="button" className={`${paste.button} ${styles.small}`} onClick={chooseFolder}>Choose…</button>
            </Place>
          </Group>
        </>}
      </form>

      <footer className={paste.footer}>
        <div className={paste.actions}>
          {phase.name === "done" ? <>
            {phase.result.written.length > 0 && <button type="button" className={paste.button}
              onClick={() => { void window.desktop.revealSoundExport(phase.result.token).catch((reason: unknown) =>
                showError("Couldn't show the files", reason)); }}>{revealLabel()}</button>}
            <button type="button" className={paste.primary} onClick={() => onClose(wroteFiles(phase.result))}>Done</button>
          </> : phase.name === "conflicts" ? <>
            <button type="button" className={paste.button} onClick={() => onClose(false)}>Cancel</button>
            <button type="button" className={paste.button} onClick={() => { void start("replace", phase.folder); }}>Replace</button>
            <button type="button" className={paste.primary} onClick={() => { void start("number", phase.folder); }}>Keep both</button>
          </> : phase.name === "failed" ? <button type="button" className={paste.primary} onClick={() => onClose(false)}>Close</button> : <>
            <button type="button" className={paste.button} disabled={running && phase.cancelling} onClick={cancel}>Cancel</button>
            {!running && <button type="submit" form={`${id}-form`} className={paste.primary} disabled={phase.name !== "ready"}>
              {chosen?.folder ? "Export" : "Export to…"}</button>}
          </>}
        </div>
      </footer>
    </section>
  </dialog>;
}

function Group({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return <section className={styles.group} aria-labelledby={id}>
    <h3 id={id} className={styles.heading}>{title}</h3>
    <div className={styles.card}>{children}</div>
  </section>;
}

function Row({ id, label, hint, children }: { id: string; label: ReactNode; hint?: string; children: ReactNode }) {
  return <div className={styles.row}>
    <label id={`${id}-label`} className={styles.label} htmlFor={id}>{label}{hint && <span className={styles.hint}>{hint}</span>}</label>
    {children}
  </div>;
}

/** Two or three choices side by side, a radio group for keyboards and screen readers */
function Choice<T extends string>({ id, value, options, onChange }: {
  id: string; value: T; options: readonly { value: T; label: string }[]; onChange(value: T): void;
}) {
  const index = Math.max(0, options.findIndex(option => option.value === value));

  function onKey(event: KeyboardEvent<HTMLDivElement>) {
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = options[(index + step + options.length) % options.length];
    if (!next) return;
    onChange(next.value);
    event.currentTarget.querySelector<HTMLElement>(`[data-value="${next.value}"]`)?.focus();
  }

  return <div id={id} role="radiogroup" aria-labelledby={`${id}-label`} className={`${paste.segmented} ${styles.control} ${styles.choice}`}
    style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }} onKeyDown={onKey}>
    <span className={paste.thumb} style={{ width: `calc(${100 / options.length}% - ${4 / options.length}px)`,
      translate: `${index * 100}% 0` }} />
    {options.map(option => <button key={option.value} type="button" role="radio" data-value={option.value}
      aria-checked={option.value === value} tabIndex={option.value === value ? 0 : -1}
      onClick={() => onChange(option.value)}>{option.label}</button>)}
  </div>;
}

/** A folder with where it is, like the destination. done marks it with a check. */
function Place({ folder, done, children }: { folder: string | null; done?: boolean; children?: ReactNode }) {
  const parent = folder ? parentPath(folder) : "";
  return <div className={styles.place} title={folder ?? undefined}>
    <span className={styles.tile}>{done ? <CheckIcon /> : <FolderIcon />}</span>
    <span className={styles.where}>
      {folder ? <span className={styles.folderName}>{breakable(folderName(folder))}</span>
        : <span className={styles.none}>No folder chosen</span>}
      {parent && <span className={styles.parent}>{parent}</span>}
    </span>
    {children}
  </div>;
}

function Running({ progress, share, cancelling }: {
  progress: SoundExportProgress | null; share: number; cancelling: boolean;
}) {
  return <div className={`${styles.card} ${styles.progress}`} role="status">
    <div className={styles.progressLine}>
      <span>{cancelling ? "Cancelling…" : progressText(progress)}</span>
      {progress?.current && <span className={styles.current}>{progress.current}</span>}
    </div>
    <div className={styles.bar} role="progressbar" aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={Math.round(share * 100)}>
      <span style={{ width: `${share * 100}%` }} />
    </div>
  </div>;
}

function Result({ result }: { result: Done }) {
  return <>
    {result.written.length > 0 && <div className={styles.card}><Place folder={result.folder} done /></div>}
    {result.failures.length > 0 && <section className={paste.list} aria-label="Not exported">
      <ul className={paste.resultScroll}>
        {result.failures.map(failure => <li key={failure.soundId} className={paste.item} data-failed="">
          <WarningIcon className={paste.rowIcon} />
          <span className={paste.itemName}>
            <span className={paste.name}>{breakable(failure.name)}</span>
            <span className={styles.error}>{failure.error}</span>
          </span>
        </li>)}
      </ul>
    </section>}
  </>;
}
