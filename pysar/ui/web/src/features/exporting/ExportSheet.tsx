// The export sheet: show what is being exported. Each sound kind gets a format
// row. The audio options and the destination follow. The sheet is built from
// the shared sheet kit. Once confirmed it closes and the export runs as a
// background job. The sheet stays open only to ask about files already in the
// folder.

import { type FormEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ArchiveDocument } from "../../../shared/archives";
import type { ExistingFiles, SoundExportChoices } from "../../../shared/exporting";
import { closePageMenus } from "../../core/menuState";
import { breakable } from "../../ui/details/InspectorParts";
import { KindIcon, WarningIcon } from "../../ui/icons";
import { inlineError } from "../../ui/notify/ErrorDetails";
import { PlatformBadge } from "../../ui/PlatformBadge";
import { Choice } from "../../ui/sheet/Choice";
import styles from "../../ui/sheet/ExportOptions.module.css";
import kit from "../../ui/sheet/Sheet.module.css";
import { Problem } from "../../ui/sheet/SheetProblem";
import { whenJobEnds } from "../jobs/jobs";
import { pasteToken } from "../pasting/pasteSheetModel";
import { Group, Place, Row } from "./ExportOptions";
import { chooseSoundExportFolder, getSoundExportChoices, startSoundExport } from "./exportHost";
import {
  conflictsText,
  type ExportChoices,
  exportOptions,
  initialChoices,
  kindCount,
  kindHeading,
  kindsSummary,
  MOST_FADE,
  MOST_LOOPS,
  offersSplit,
  parseFade,
  parseLoops,
  rendersAudio,
  sheetTitle,
} from "./exportModel";
import { ALL_GONE, moreText } from "./exportWords";
import { handOverSoundExport, type ShownSoundExport, setSoundExportRunning } from "./soundExport";

type Phase =
  | { name: "loading" }
  | {
      name: "ready";
      problem: string | null;
      details?: string;
    }
  | {
      name: "conflicts";
      folder: string;
      names: string[];
    }

  /** Waiting for the host to start the job. It may ask for a folder first. */
  | { name: "starting" }
  | {
      name: "failed";
      message: string;
      details?: string;
    };

/** Choose formats and a destination before starting an export job. */
export function ExportSheet({
  request,
  archive,
  onClose,
}: {
  request: ShownSoundExport;
  archive: ArchiveDocument | null;
  onClose(ok: boolean): void;
}) {
  const [choices, setChoices] = useState<SoundExportChoices | null>(null);
  const [chosen, setChosen] = useState<ExportChoices | null>(null);
  const [phase, setPhase] = useState<Phase>({ name: "loading" });

  // The typed text of the number fields until they lose focus.
  const [typed, setTyped] = useState<{ loops?: string; fade?: string }>({});
  const layer = useRef<HTMLDialogElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const id = useId();
  const { archiveId, soundIds } = request;

  useLayoutEffect(() => {
    closePageMenus();
    const element = layer.current;
    if (element && !element.open) {
      element.showModal();
    }
    sheet.current?.focus();
  }, []);

  useEffect(() => {
    let current = true;
    getSoundExportChoices(archiveId, soundIds).then(
      found => {
        if (!current) {
          return;
        }

        if (!found.count) {
          setPhase({ name: "failed", message: ALL_GONE });
          return;
        }
        const start = initialChoices(found, request.folder);
        setChoices(found);
        setChosen(start);
        setPhase({ name: "ready", problem: null });
      },
      (reason: unknown) => {
        if (current) {
          setPhase({ name: "failed", ...inlineError(reason) });
        }
      },
    );
    return () => {
      current = false;
    };
  }, [archiveId, soundIds, request.folder]);

  const starting = phase.name === "starting";

  function change(changes: Partial<ExportChoices>) {
    setChosen(current => current && { ...current, ...changes });
  }

  function chooseFolder() {
    chooseSoundExportFolder(archiveId).then(
      folder => {
        if (folder) {
          change({ folder });
        }
      },
      (reason: unknown) => setPhase(failedAgain(reason)),
    );
  }

  async function start(existing?: ExistingFiles, folder?: string) {
    if (!chosen) {
      return;
    }

    setPhase({ name: "starting" });
    setSoundExportRunning(true);
    try {
      // The sheet only starts the job. The job shows progress and results.
      const started = await startSoundExport(
        archiveId,
        soundIds,
        exportOptions(chosen, pasteToken(), existing),
        folder ?? chosen.folder,
      );
      setSoundExportRunning(false);
      if (started === null) {
        setPhase({ name: "ready", problem: null });
      } else if (started.status === "started") {
        // The sheet closes now. The request's onDone learns whether files
        // were written once the job ends.
        handOverSoundExport(
          request,
          new Promise(resolve =>
            whenJobEnds(started.jobId, job =>
              resolve(job !== null && job.state !== "cancelled" && (job.result.written ?? 0) > 0),
            ),
          ),
        );
      } else if (started.status === "conflicts") {
        change({ folder: started.folder });
        setPhase({ name: "conflicts", folder: started.folder, names: started.conflicts });
      } else {
        setPhase(failedAgain(started));
      }
    } catch (reason) {
      setSoundExportRunning(false);
      setPhase(failedAgain(reason));
    }
  }

  function cancel() {
    if (!starting) {
      onClose(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (phase.name === "ready" && chosen) {
      void start();
    }
  }

  const renders = choices && chosen ? rendersAudio(choices, chosen) : false;
  const splits = choices && chosen ? offersSplit(choices, chosen) : false;
  return (
    <dialog
      ref={layer}
      className={kit.layer}
      aria-labelledby={`${id}-title`}
      onCancel={event => {
        event.preventDefault();
        cancel();
      }}
      onClose={() => onClose(false)}
    >
      <div className={kit.scrim} onClick={cancel} />
      <section
        ref={sheet}
        className={kit.sheet}
        tabIndex={-1}
        data-phase={phase.name}
        aria-busy={starting || phase.name === "loading" || undefined}
      >
        <header className={kit.header}>
          <h2 id={`${id}-title`} className={kit.title}>
            {sheetTitle(choices, soundIds.length)}
          </h2>
          <p className={kit.route}>
            {choices && <span>{kindsSummary(choices.kinds)}</span>}
            {archive && (
              <span className={kit.place}>
                <span>from</span>
                <span className={kit.placeName}>{archive.title}</span>
                <PlatformBadge platform={archive.platform} />
              </span>
            )}
          </p>
        </header>

        <form className={`${kit.body} ${styles.body}`} id={`${id}-form`} onSubmit={submit}>
          {phase.name === "failed" && (
            <Problem title="Couldn't export the sounds" message={phase.message} details={phase.details} />
          )}
          {phase.name === "ready" && phase.problem && (
            <Problem title="Couldn't export the sounds" message={phase.problem} details={phase.details} />
          )}
          {phase.name === "conflicts" && (
            <div className={kit.problem} role="status">
              <WarningIcon />
              <div>
                <p>
                  <strong>{conflictsText(phase.names)}</strong>
                </p>
                {phase.names.length > 1 && (
                  <ul className={styles.conflicts}>
                    {phase.names.slice(0, 5).map(name => (
                      <li key={name}>{breakable(name)}</li>
                    ))}
                    {phase.names.length > 5 && <li>{moreText(phase.names.length - 5)}</li>}
                  </ul>
                )}
              </div>
            </div>
          )}
          {choices && chosen && (phase.name === "ready" || phase.name === "loading" || starting) && (
            <>
              <Group id={`${id}-formats`} title="Format">
                {choices.kinds.map(kind => (
                  <Row
                    key={kind.kind}
                    id={`${id}-${kind.kind}`}
                    label={
                      <span className={styles.kindLabel} data-kind={kind.kind}>
                        <KindIcon kind={kind.kind} />
                        {kindHeading(kind.kind)}
                      </span>
                    }
                  >
                    <select
                      id={`${id}-${kind.kind}`}
                      className={`${kit.select} ${styles.control}`}
                      value={chosen.formats[kind.kind] ?? kind.formats[0]?.value}
                      title={kindCount(kind.kind, kind.count)}
                      onChange={event => change({ formats: { ...chosen.formats, [kind.kind]: event.target.value } })}
                    >
                      {kind.formats.map(format => (
                        <option key={format.value} value={format.value}>
                          {format.label}
                        </option>
                      ))}
                    </select>
                  </Row>
                ))}
              </Group>

              {renders && (
                <Group id={`${id}-audio`} title="Audio">
                  <Row id={`${id}-loops`} label="Loops">
                    <span className={styles.field}>
                      <input
                        id={`${id}-loops`}
                        type="number"
                        min={1}
                        max={MOST_LOOPS}
                        step={1}
                        value={typed.loops ?? String(chosen.loops)}
                        onChange={event => setTyped({ ...typed, loops: event.target.value })}
                        onBlur={() => {
                          change({ loops: parseLoops(typed.loops ?? "", chosen.loops) });
                          setTyped({
                            ...typed,
                            loops: undefined,
                          });
                        }}
                      />
                    </span>
                  </Row>
                  <Row id={`${id}-fade`} label="Fade-out">
                    <span className={styles.field}>
                      <input
                        id={`${id}-fade`}
                        type="number"
                        min={0}
                        max={MOST_FADE}
                        step={0.5}
                        value={typed.fade ?? String(chosen.fade)}
                        onChange={event => setTyped({ ...typed, fade: event.target.value })}
                        onBlur={() => {
                          change({ fade: parseFade(typed.fade ?? "", chosen.fade) });
                          setTyped({
                            ...typed,
                            fade: undefined,
                          });
                        }}
                      />
                      <span className={styles.unit}>s</span>
                    </span>
                  </Row>
                  <Row id={`${id}-quality`} label="Quality">
                    <Choice
                      id={`${id}-quality`}
                      value={chosen.quality}
                      options={choices.qualities}
                      onChange={quality => change({ quality })}
                    />
                  </Row>
                  {splits && (
                    <Row label="Tracks">
                      <label className={styles.check}>
                        <input
                          type="checkbox"
                          checked={chosen.split}
                          onChange={event => change({ split: event.target.checked })}
                        />
                        One WAV per track
                      </label>
                    </Row>
                  )}
                </Group>
              )}

              <Group id={`${id}-destination`} title="Destination">
                <Row label="Folder">
                  <Place folder={chosen.folder}>
                    <button type="button" className={styles.choose} onClick={chooseFolder}>
                      Choose…
                    </button>
                  </Place>
                </Row>
              </Group>
            </>
          )}
        </form>

        <footer className={kit.footer}>
          <div className={kit.actions}>
            {phase.name === "conflicts" ? (
              <>
                <button type="button" className={kit.button} onClick={() => onClose(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className={kit.button}
                  onClick={() => {
                    void start("replace", phase.folder);
                  }}
                >
                  Replace
                </button>
                <button
                  type="button"
                  className={kit.primary}
                  onClick={() => {
                    void start("number", phase.folder);
                  }}
                >
                  Keep both
                </button>
              </>
            ) : phase.name === "failed" ? (
              <button type="button" className={kit.primary} onClick={() => onClose(false)}>
                Close
              </button>
            ) : (
              <>
                <button type="button" className={kit.button} disabled={starting} onClick={cancel}>
                  Cancel
                </button>
                <button type="submit" form={`${id}-form`} className={kit.primary} disabled={phase.name !== "ready"}>
                  {chosen?.folder ? "Export" : "Export to…"}
                </button>
              </>
            )}
          </div>
        </footer>
      </section>
    </dialog>
  );
}

/**
 * The sheet ready to try again. It shows why the last try failed, with the
 * raw error under Details.
 */
function failedAgain(reason: unknown): Phase {
  const { message, details } = inlineError(reason);
  return { name: "ready", problem: message, details };
}
