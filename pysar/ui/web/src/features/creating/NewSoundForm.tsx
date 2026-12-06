import { type FormEvent, useContext, useEffect, useRef, useState } from "react";
import { soundLabel } from "../../core/wording/words";
import { selectedSounds } from "../../core/workspace/soundSelection";
import { breakable } from "../../ui/details/InspectorParts";
import { CheckIcon, FileIcon, KindIcon, WarningIcon } from "../../ui/icons";
import { ErrorDetails, useInlineError } from "../../ui/notify/ErrorDetails";
import { Choice } from "../../ui/sheet/Choice";
import exporting from "../../ui/sheet/ExportOptions.module.css";
import kit from "../../ui/sheet/Sheet.module.css";
import { Problem } from "../../ui/sheet/SheetProblem";
import { SoundPlayerContext } from "../player/playerContext";
import { LoopEditor } from "../replacing/LoopEditor";
import { type LoopDraft, loopChoice, loopDraft, loopFails } from "../replacing/loopEditModel";
import { useLoopPreview } from "../replacing/useLoopPreview";
import { LIKE_NO_SOUND, LIKE_NO_SOUND_HINT, likeHint } from "./createWords";
import { Group, OwnSetup, Row } from "./NewSoundParts";
import type { Added, NewSoundRequestShown } from "./NewSoundSheet";
import styles from "./NewSoundSheet.module.css";
import {
  consequence,
  creatingHost,
  fileFacts,
  fitsKind,
  kindForFile,
  type NewSoundCheck,
  type NewSoundFile,
  type NewSoundForm,
  type NewSoundKind,
  type NewSoundKinds,
  type NewSoundResult,
  nameFromFile,
  SOUND_TYPES,
  storedPath,
  typeOptions,
} from "./newSoundModel";

// How long typing has to pause before the host checks the name.
export const CHECK_DELAY_MS = 120;

/**
 * Choose the new sound's type, file, name and initial settings.
 *
 * The form is for one kind. Picking another type calls onKind, and the sheet
 * then shows a new form for that kind. Each form focuses its Type choice as
 * it opens, so the arrow keys keep moving through the types.
 *
 * A file that makes another kind than the form's hands itself on: onKind
 * gets that kind and the file's path. That's audio with more than two
 * channels in the wave sound form. It makes a stream.
 */
export function Form({
  id,
  request,
  kind,
  next,
  adding,
  setAdding,
  onKind,
  onCancel,
  onAdded,
}: {
  id: string;
  request: NewSoundRequestShown;
  kind: NewSoundKind;
  next: NewSoundKinds;
  adding: boolean;
  setAdding(adding: boolean): void;
  onKind(kind: NewSoundKind, path?: string): void;
  onCancel(): void;
  onAdded(added: Added): void;
}) {
  const { sessionId } = request;
  const [form, setForm] = useState<NewSoundForm | null>(null);
  const [file, setFile] = useState<NewSoundFile | null>(null);
  const [reading, setReading] = useState(false);
  const [name, setName] = useState("");

  // Once the user types a name, a new file no longer renames the sound.
  const [named, setNamed] = useState(false);
  const [like, setLike] = useState<number | null>(null);

  // The player and the bank of a sound that's set up like no other.
  const [ownPlayer, setOwnPlayer] = useState<number | null>(null);
  const [ownBank, setOwnBank] = useState<number | null>(null);
  const [encoding, setEncoding] = useState<string | null>(null);
  const [chosenPath, setChosenPath] = useState<string | null>(null);
  const [check, setCheck] = useState<NewSoundCheck | null>(null);
  const [problem, setProblem] = useInlineError();

  // The loop of audio that Pysar encodes. It plays with that loop before
  // it's added.
  const player = useContext(SoundPlayerContext);
  const [loop, setLoop] = useState<LoopDraft | null>(null);
  const loopEdit = file && !file.error ? (file.loopEdit ?? null) : null;
  const chosen = loopEdit && loop ? loopChoice(loopEdit, loop) : undefined;
  const loopError = loopFails(chosen) ? chosen.error : null;
  const loopSet = loopFails(chosen) ? undefined : chosen;
  const heard = { path: loopEdit && file ? file.path : null, name: file?.fileName ?? "", type: SOUND_TYPES[kind] };
  const preview = useLoopPreview(player, sessionId, heard, loopSet);

  useEffect(() => {
    let live = true;
    const selected = selectedSounds(sessionId).find(sound => sound.soundType === SOUND_TYPES[kind])?.soundId ?? null;
    creatingHost.form(sessionId, kind, request.like ?? null, selected).then(
      found => {
        if (!live) {
          return;
        }

        if (found.error) {
          setProblem(found);
          return;
        }
        setForm(found);
        setLike(found.like);
        setEncoding(found.encoding);
      },
      (reason: unknown) => {
        if (live) {
          setProblem(reason);
        }
      },
    );
    return () => {
      live = false;
    };
  }, [sessionId, kind, request.like]);

  // A file from the opener that fits the kind fills the form. Without one the
  // user picks a file with Choose. Picking another type never opens the file
  // picker. The ref keeps StrictMode's second mount from reading twice.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) {
      return;
    }

    started.current = true;
    if (request.path && fitsKind(request.path, kind)) {
      void read(request.path);
    }

    // Read the opener's file only when the form opens.

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stored = form ? storedPath(form, name, chosenPath) : null;
  useEffect(() => {
    if (!form) {
      return;
    }

    let live = true;
    const timer = window.setTimeout(() => {
      creatingHost.check(sessionId, kind, name, stored).then(
        found => {
          if (live) {
            setCheck(found);
          }
        },
        (reason: unknown) => {
          if (live) {
            setProblem(reason);
          }
        },
      );
    }, CHECK_DELAY_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [form, sessionId, kind, name, stored]);

  async function read(path?: string) {
    setReading(true);
    setProblem(null);
    try {
      const found = await creatingHost.readFile(sessionId, kind, path);
      if (!found) {
        return;
      }

      const other = kindForFile(kind, found, next);
      if (other) {
        onKind(other, found.path);
        return;
      }

      setFile(found);
      setLoop(found.loopEdit ? loopDraft(found.loopEdit) : null);
      if (!named && found.suggestedName) {
        setName(nameFromFile(found.suggestedName, form?.prefix ?? ""));
      }
    } catch (reason) {
      setProblem(reason);
    } finally {
      setReading(false);
    }
  }

  // The prefix arrives with the form. That can be later than a dropped file.
  useEffect(() => {
    if (form && file?.suggestedName && !named) {
      setName(nameFromFile(file.suggestedName, form.prefix));
    }
  }, [form, file, named]);

  function choosePath() {
    if (!stored) {
      return;
    }

    creatingHost.choosePath(sessionId, stored).then(
      found => {
        if (found?.error) {
          setProblem(found);
        } else if (found?.path) {
          setChosenPath(found.path);
        }
      },
      (reason: unknown) => setProblem(reason),
    );
  }

  const ready =
    form !== null &&
    file !== null &&
    !file.error &&
    check !== null &&
    !check.name &&
    !check.stored &&
    !loopError &&
    !adding &&
    !reading;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || !file) {
      return;
    }

    setAdding(true);
    setProblem(null);
    let result: NewSoundResult;
    try {
      const set = loopSet === undefined ? {} : { loop: loopSet };
      const setup = like === null ? { setup: { player: ownPlayer, bank: ownBank } } : {};
      const request = { kind, path: file.path, name, like, encoding, stored, ...set, ...setup };
      result = await creatingHost.add(sessionId, request);
    } catch (reason) {
      setAdding(false);
      setProblem(reason);
      return;
    }
    setAdding(false);
    if (result.error !== undefined) {
      setProblem(result);
    } else {
      onAdded(result);
    }
  }

  const shownLike = form?.likes.find(each => each.soundId === like) ?? null;
  const usable = file && !file.error ? file : null;
  const facts = usable ? fileFacts(usable, kind) : [];
  return (
    <>
      <form
        className={`${kit.body} ${exporting.body}`}
        id={`${id}-form`}
        onSubmit={event => {
          void submit(event);
        }}
      >
        {problem && <Problem title={null} message={problem.message} details={problem.details} />}
        <div className={exporting.group}>
          <Row id={`${id}-type`} label="Type">
            <Choice
              id={`${id}-type`}
              value={kind}
              options={typeOptions(next)}
              disabled={adding}
              autoFocus
              className={styles.control}
              onChange={picked => onKind(picked)}
            />
          </Row>
          <div className={`${exporting.row} ${styles.row}`}>
            <span className={exporting.label}>File</span>
            <div className={exporting.place}>
              <span className={exporting.placeBox} data-kind={usable ? SOUND_TYPES[kind] : undefined}>
                {usable ? <KindIcon kind={SOUND_TYPES[kind]} /> : <FileIcon />}
                {file ? (
                  <span className={`${exporting.folderName} ${styles.data}`} title={[file.path, ...facts].join("\n")}>
                    {file.fileName}
                  </span>
                ) : (
                  <span className={exporting.none}>
                    {reading ? "Reading…" : kind === "sequence" ? "No MIDI file chosen" : "No audio file chosen"}
                  </span>
                )}
              </span>
              <button
                type="button"
                className={exporting.choose}
                disabled={reading || adding}
                onClick={() => {
                  void read();
                }}
              >
                Choose…
              </button>
            </div>
            {file?.error && (
              <div className={styles.fileProblem}>
                <span className={styles.fieldProblem} role="alert">
                  <WarningIcon />
                  {file.error}
                </span>
                <ErrorDetails details={file.details} />
              </div>
            )}
          </div>
        </div>

        <Group id={`${id}-sound`} title="Sound">
          <Row id={`${id}-name`} label="Name" problem={name || named ? (check?.name ?? null) : null}>
            <input
              id={`${id}-name`}
              className={`${kit.select} ${styles.control} ${styles.data}`}
              type="text"
              value={name}
              spellCheck={false}
              autoComplete="off"
              disabled={adding}
              aria-invalid={Boolean(check?.name) || undefined}
              onChange={event => {
                setName(event.target.value);
                setNamed(true);
              }}
            />
          </Row>
          <Row
            id={`${id}-like`}
            label="Set up like"
            title={form ? (like === null ? LIKE_NO_SOUND_HINT : likeHint(form.copies, form.likeWhy, true)) : undefined}
          >
            <select
              id={`${id}-like`}
              className={`${kit.select} ${styles.control} ${styles.data}`}
              disabled={!form || adding}
              value={like ?? ""}
              title={shownLike ? soundLabel(shownLike.soundId, shownLike.name) : undefined}
              onChange={event => setLike(event.target.value === "" ? null : Number(event.target.value))}
            >
              <option value="">{LIKE_NO_SOUND}</option>
              {form?.likes.map(each => (
                <option key={each.soundId} value={each.soundId}>
                  {soundLabel(each.soundId, each.name)}
                </option>
              ))}
            </select>
          </Row>
          {form && like === null && (
            <OwnSetup
              id={id}
              players={form.players}
              banks={form.banks}
              player={ownPlayer}
              bank={ownBank}
              disabled={adding}
              onPlayer={setOwnPlayer}
              onBank={setOwnBank}
            />
          )}
          {form && form.encodings.length > 0 && file?.encoded !== false && (
            <Row
              id={`${id}-encoding`}
              label="Encoding"
              title={encoding === form.encoding ? (form.encodingWhy ?? undefined) : undefined}
            >
              <select
                id={`${id}-encoding`}
                className={`${kit.select} ${styles.control}`}
                disabled={adding || form.encodings.length < 2}
                value={encoding ?? ""}
                onChange={event => setEncoding(event.target.value)}
              >
                {form.encodings.map(each => (
                  <option key={each.value} value={each.value}>
                    {each.label}
                  </option>
                ))}
              </select>
            </Row>
          )}
          {form?.stored && stored && (
            <Row id={`${id}-stored`} label="Stored as" problem={check?.stored ?? check?.storedNote ?? null}>
              <span className={exporting.place}>
                <span className={exporting.placeBox}>
                  <FileIcon />
                  <span id={`${id}-stored`} className={`${styles.storedPath} ${styles.data}`} title={stored}>
                    {breakable(stored)}
                  </span>
                </span>
                {form.stored.canChange && (
                  <button type="button" className={exporting.choose} disabled={adding} onClick={choosePath}>
                    Change…
                  </button>
                )}
              </span>
            </Row>
          )}
          {form && kind === "stream" && !form.stored && (
            <Row id={`${id}-stored`} label="Stored as">
              <span id={`${id}-stored`} className={styles.stored}>
                Inside the archive
              </span>
            </Row>
          )}
        </Group>

        {loopEdit && loop && (
          <LoopEditor
            edit={loopEdit}
            draft={loop}
            error={loopError}
            position={preview.position}
            disabled={adding}
            preview={preview}
            onChange={setLoop}
            onSeek={preview.available ? preview.seek : undefined}
          />
        )}
        {form && (
          <p className={styles.consequence}>
            <CheckIcon />
            {consequence(next)}
          </p>
        )}
      </form>
      <footer className={kit.footer}>
        <div className={kit.actions}>
          <button type="button" className={kit.button} disabled={adding} onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" form={`${id}-form`} className={kit.primary} disabled={!ready}>
            {adding ? (
              <>
                <span className={kit.busy} />
                {kind === "sequence" || file?.encoded === false ? "Adding…" : "Encoding…"}
              </>
            ) : (
              "Add sound"
            )}
          </button>
        </div>
      </footer>
    </>
  );
}
