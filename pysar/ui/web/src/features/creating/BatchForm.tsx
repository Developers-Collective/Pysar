// The New sound sheet for several dropped files: a row per file showing its
// kind and editable name with a remove button. Each kind has one Set up like
// choice. Files that cannot be added show the reason. The host reads the files
// two at a time in the background. Add sounds adds them all as one edit.

import { type FormEvent, useEffect, useRef, useState } from "react";
import { FACT_GAP, fileName as fileNameOf, plural, soundLabel } from "../../core/wording/words";
import { selectedSounds } from "../../core/workspace/soundSelection";
import { CheckIcon, CloseIcon, FileIcon, WarningIcon } from "../../ui/icons";
import { ErrorDetails, type InlineError, inlineError } from "../../ui/notify/ErrorDetails";
import exporting from "../../ui/sheet/ExportOptions.module.css";
import kit from "../../ui/sheet/Sheet.module.css";
import { Problem } from "../../ui/sheet/SheetProblem";
import { addInstead, leaveOut, likeHint, nameFor, unreadable } from "./createWords";
import {
  addButtonText,
  batchConsequence,
  extensionOf,
  KIND_PLURALS,
  otherKind,
  repeatedNames,
  suggestedName,
} from "./droppedSounds";
import styles from "./NewSoundSheet.module.css";
import {
  creatingHost,
  fileFacts,
  KIND_TEXT,
  KINDS,
  type NewSoundFile,
  type NewSoundForm,
  type NewSoundKind,
  type NewSoundKinds,
  type NewSoundRequest,
  type NewSoundsResult,
  nameFromFile,
  SOUND_TYPES,
  storedPath,
} from "./newSoundModel";

type Added = Extract<NewSoundsResult, { sounds: unknown }>;

interface BatchRow {
  key: number;
  path: string;
  fileName: string;
  kind: NewSoundKind;

  /** Typed by the user. null keeps the name made from the file. */
  typed: string | null;

  /** What the host read from the file. null until the host has read it. */
  file: NewSoundFile | null;
}

// Reading decodes a whole audio file, so limit concurrent reads.
const READ_AT_ONCE = 2;

// Wait this many milliseconds after typing before checking names.
const CHECK_DELAY_MS = 120;

/** Name dropped sounds and choose shared settings before adding them. */
export function BatchForm({
  id,
  sessionId,
  paths,
  next,
  adding,
  setAdding,
  onCancel,
  onAdded,
}: {
  id: string;
  sessionId: string;
  paths: readonly string[];
  next: NewSoundKinds;
  adding: boolean;
  setAdding(adding: boolean): void;
  onCancel(): void;
  onAdded(added: Added): void;
}) {
  const [rows, setRows] = useState<BatchRow[]>(() =>
    paths.map((path, key) => ({
      key,
      path,
      fileName: fileNameOf(path),
      kind: next.extensions[extensionOf(path)] ?? "stream",
      typed: null,
      file: null,
    })),
  );
  const [forms, setForms] = useState<Partial<Record<NewSoundKind, NewSoundForm>>>({});
  const [likes, setLikes] = useState<Partial<Record<NewSoundKind, number | null>>>({});
  const [checked, setChecked] = useState<{ asked: string; problems: (string | null)[] } | null>(null);
  const [problem, setProblem] = useState<(InlineError & { title: string | null }) | null>(null);

  // The file that made the last Add fail, and why. Its row shows the reason.
  const [stopped, setStopped] = useState<(InlineError & { path: string }) | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const reading = useRef(new Set<number>());

  // The kinds that get a Set up like row: the ones the archive can take that
  // have a readable file. The host refuses the files of a kind the archive
  // can't take. Those files are listed under Not added.
  const kinds = KINDS.filter(
    kind =>
      !next.kinds.find(each => each.kind === kind)?.reason && rows.some(row => row.kind === kind && !row.file?.error),
  );
  const kindsKey = kinds.join(" ");
  const nameOf = (row: BatchRow) =>
    row.typed ?? nameFromFile(suggestedName(row.fileName), forms[row.kind]?.prefix ?? "");
  const addable = rows.filter(row => row.file !== null && !row.file.error);
  const refused = rows.filter(row => row.file?.error);
  const stillReading = rows.some(row => row.file === null);
  const sounds = addable.map(row => {
    const name = nameOf(row);
    const form = forms[row.kind];
    return { row, name, stored: form && row.kind === "stream" ? storedPath(form, name, null) : null };
  });
  const asked = JSON.stringify(sounds.map(({ row, name, stored }) => [row.kind, name, stored]));
  const repeated = repeatedNames(sounds.map(sound => sound.name));
  const current = checked?.asked === asked ? checked.problems : null;
  const problems = sounds.map((_, index) => repeated[index] ?? current?.[index] ?? null);

  // Load each kind's Set up like choices from the host. The host suggests the
  // sound of that kind that is selected in the list, if there is one.
  useEffect(() => {
    let live = true;
    for (const kind of kindsKey.split(" ").filter(Boolean) as NewSoundKind[]) {
      const selected = selectedSounds(sessionId).find(sound => sound.soundType === SOUND_TYPES[kind])?.soundId ?? null;
      creatingHost.form(sessionId, kind, null, selected).then(
        found => {
          if (!live) {
            return;
          }

          if (found.error) {
            setProblem({ title: null, ...inlineError(found) });
            return;
          }
          setForms(forms => (forms[kind] ? forms : { ...forms, [kind]: found }));
          setLikes(likes => (kind in likes ? likes : { ...likes, [kind]: found.like }));
        },
        (reason: unknown) => {
          if (live) {
            setProblem({ title: null, ...inlineError(reason) });
          }
        },
      );
    }
    return () => {
      live = false;
    };
  }, [sessionId, kindsKey]);

  // The host reads the files a few at a time. A row whose kind changed is read
  // again for the new kind.
  useEffect(() => {
    const free = READ_AT_ONCE - reading.current.size;
    const waiting = rows.filter(row => row.file === null && !reading.current.has(row.key)).slice(0, Math.max(0, free));
    for (const { key, kind, path, fileName } of waiting) {
      reading.current.add(key);
      creatingHost
        .readFile(sessionId, kind, path)
        .then(
          found => found ?? { path, fileName, error: unreadable(fileName) },
          (reason: unknown): NewSoundFile => {
            const { message, details } = inlineError(reason);
            return { path, fileName, error: message, details };
          },
        )
        .then(file => {
          reading.current.delete(key);
          setRows(rows => rows.map(row => (row.key === key && row.kind === kind ? { ...row, file } : row)));
        });
    }
  }, [rows, sessionId]);

  useEffect(() => {
    if (sounds.length === 0) {
      return;
    }

    let live = true;
    const timer = window.setTimeout(() => {
      const list = sounds.map(({ row, name, stored }) => ({ kind: row.kind, name, stored }));
      creatingHost.checkMany(sessionId, list).then(
        problems => {
          if (live) {
            setChecked({ asked, problems });
          }
        },
        (reason: unknown) => {
          if (live) {
            setProblem({ title: null, ...inlineError(reason) });
          }
        },
      );
    }, CHECK_DELAY_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };

    // asked is sounds as JSON. sounds is a new array on every render, so the
    // effect depends on asked instead.

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, asked]);

  function change(key: number, change: Partial<BatchRow>) {
    setStopped(null);
    setRows(rows => rows.map(row => (row.key === key ? { ...row, ...change } : row)));
  }

  function remove(key: number) {
    setStopped(null);
    setRows(rows => rows.filter(row => row.key !== key));
  }

  const formsReady = kinds.every(kind => forms[kind]);
  const ready =
    sounds.length > 0 &&
    !stillReading &&
    formsReady &&
    current !== null &&
    problems.every(problem => problem === null) &&
    !adding;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready) {
      return;
    }

    const token = `${sessionId}:${Date.now()}`;
    const requests: NewSoundRequest[] = sounds.map(({ row, name, stored }) => ({
      kind: row.kind,
      path: row.path,
      name,
      like: likes[row.kind] ?? null,
      encoding: forms[row.kind]?.encoding ?? null,
      stored,
    }));
    setAdding(true);
    setProblem(null);
    setStopped(null);
    setProgress({ done: 0, total: requests.length });
    const stop = creatingHost.onProgress(event => {
      if (event.token === token) {
        setProgress({ done: event.done, total: event.total });
      }
    });
    let result: NewSoundsResult;
    try {
      result = await creatingHost.addMany(sessionId, requests, token);
    } catch (reason) {
      const { message, details } = inlineError(reason);
      result = { error: message, details };
    } finally {
      stop();
      setAdding(false);
      setProgress(null);
    }
    if (result.error === undefined) {
      onAdded(result);
    } else if (result.path !== undefined) {
      setStopped({ path: result.path, ...inlineError(result) });
    } else {
      setProblem({ title: "Nothing was added", ...inlineError(result) });
    }
  }

  const consequence = batchConsequence(next.nextId, next.after, sounds.length);
  return (
    <>
      <form
        className={`${kit.body} ${exporting.body}`}
        id={`${id}-form`}
        onSubmit={event => {
          void submit(event);
        }}
      >
        {problem && <Problem title={problem.title} message={problem.message} details={problem.details} />}
        {stopped && <Problem title="Nothing was added" message={stopped.message} details={stopped.details} />}

        <section className={exporting.group} aria-labelledby={`${id}-files`}>
          <h3 id={`${id}-files`} className={exporting.heading}>
            {plural(rows.length - refused.length, "file")}
          </h3>
          <ul className={`${kit.list} ${styles.batch}`}>
            {rows
              .filter(row => !row.file?.error)
              .map(row => {
                const index = sounds.findIndex(sound => sound.row.key === row.key);
                const rowProblem =
                  (stopped?.path === row.path ? stopped.message : null) ?? (index >= 0 ? problems[index] : null);
                const other = otherKind(row.path, row.kind);
                const offered = other && !next.kinds.find(each => each.kind === other)?.reason ? other : null;
                return (
                  <li key={row.key} className={styles.batchRow}>
                    {offered ? (
                      <button
                        type="button"
                        className={`${styles.pill} ${styles.pillButton}`}
                        data-type={SOUND_TYPES[row.kind]}
                        disabled={adding}
                        title={addInstead(KIND_TEXT[offered].title)}
                        onClick={() => change(row.key, { kind: offered, file: null })}
                      >
                        {KIND_TEXT[row.kind].pill}
                      </button>
                    ) : (
                      <span className={styles.pill} data-type={SOUND_TYPES[row.kind]}>
                        {KIND_TEXT[row.kind].pill}
                      </span>
                    )}
                    <input
                      className={`${kit.select} ${styles.batchName} ${styles.data}`}
                      type="text"
                      value={nameOf(row)}
                      aria-label={nameFor(row.fileName)}
                      spellCheck={false}
                      autoComplete="off"
                      disabled={adding}
                      aria-invalid={Boolean(rowProblem) || undefined}
                      onChange={event => change(row.key, { typed: event.target.value })}
                    />
                    <button
                      type="button"
                      className={styles.remove}
                      disabled={adding}
                      aria-label={leaveOut(row.fileName)}
                      title="Leave out"
                      onClick={() => remove(row.key)}
                    >
                      <CloseIcon />
                    </button>
                    <span className={styles.batchFile} title={row.path}>
                      {row.fileName}
                      {row.file
                        ? fileFacts(row.file, row.kind)
                            .map(fact => `${FACT_GAP}${fact}`)
                            .join("")
                        : `${FACT_GAP}Reading…`}
                    </span>
                    {rowProblem && (
                      <span className={`${styles.fieldProblem} ${styles.batchProblem}`} role="alert">
                        <WarningIcon />
                        {rowProblem}
                      </span>
                    )}
                  </li>
                );
              })}
          </ul>
        </section>

        {kinds.length > 0 && (
          <section className={exporting.group} aria-labelledby={`${id}-like`}>
            <h3 id={`${id}-like`} className={exporting.heading}>
              Set up like
            </h3>
            {kinds.map(kind => {
              const form = forms[kind];
              const like = likes[kind] ?? null;
              const shown = form?.likes.find(each => each.soundId === like);
              return (
                <div key={kind} className={`${exporting.row} ${styles.row}`}>
                  <label
                    className={exporting.label}
                    htmlFor={`${id}-like-${kind}`}
                    title={form ? likeHint(form.copies, form.likeWhy, like === form.like) : undefined}
                  >
                    {KIND_PLURALS[kind]}
                  </label>
                  <select
                    id={`${id}-like-${kind}`}
                    className={`${kit.select} ${styles.control} ${styles.data}`}
                    disabled={!form || adding}
                    value={like ?? ""}
                    title={shown ? soundLabel(shown.soundId, shown.name) : undefined}
                    onChange={event =>
                      setLikes(likes => ({
                        ...likes,
                        [kind]: event.target.value === "" ? null : Number(event.target.value),
                      }))
                    }
                  >
                    <option value="">None</option>
                    {form?.likes.map(each => (
                      <option key={each.soundId} value={each.soundId}>
                        {soundLabel(each.soundId, each.name)}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </section>
        )}

        {refused.length > 0 && (
          <section className={exporting.group} aria-labelledby={`${id}-refused`}>
            <h3 id={`${id}-refused`} className={exporting.heading}>
              Not added
            </h3>
            <ul className={`${kit.list} ${styles.batch}`}>
              {refused.map(row => (
                <li key={row.key} className={styles.refusedRow}>
                  <FileIcon />
                  <span className={`${styles.refusedName} ${styles.data}`} title={row.path}>
                    {row.fileName}
                  </span>
                  <span className={styles.refusedReason}>{row.file?.error}</span>
                  <ErrorDetails details={row.file?.details} className={styles.refusedDetails} />
                </li>
              ))}
            </ul>
          </section>
        )}

        {consequence && (
          <p className={styles.consequence}>
            <CheckIcon />
            {consequence}
          </p>
        )}
      </form>
      <footer className={kit.footer}>
        {stillReading && <p className={kit.note}>Reading the files…</p>}
        <div className={kit.actions}>
          <button type="button" className={kit.button} disabled={adding} onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" form={`${id}-form`} className={kit.primary} disabled={!ready}>
            {progress && <span className={kit.busy} />}
            {addButtonText(sounds.length, progress)}
          </button>
        </div>
      </footer>
    </>
  );
}
