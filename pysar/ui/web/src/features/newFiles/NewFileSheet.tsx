// New stream file and New wave file: turn a WAV, FLAC, Ogg or MP3 file into
// a console's stream or wave file in a tab of its own. The new file isn't
// saved until the user saves it. The sheet is styled like the New sound sheet.

import {
  type FormEvent,
  type ReactElement,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { closePageMenus } from "../../core/menuState";
import { useInlineError } from "../../ui/notify/ErrorDetails";
import exporting from "../../ui/sheet/ExportOptions.module.css";
import kit from "../../ui/sheet/Sheet.module.css";
import { Problem } from "../../ui/sheet/SheetProblem";
import { Group } from "../creating/NewSoundParts";
import { SOUND_TYPES } from "../creating/newSoundModel";
import { SoundPlayerContext } from "../player/playerContext";
import { LoopEditor } from "../replacing/LoopEditor";
import { type LoopDraft, loopChoice, loopDraft, loopFails } from "../replacing/loopEditModel";
import { useLoopPreview } from "../replacing/useLoopPreview";
import { AudioFileRow, FormatRows } from "./NewFileParts";
import { newFilesHost } from "./newFileHost";
import {
  channelProblem,
  type NewFileAudio,
  type NewFileChoices,
  type NewFileKind,
  newFileName,
  shownEncoding,
} from "./newFileModel";
import { FILE_WORDS } from "./newFileWords";

// Remember the last format submitted for each file kind and offer it when
// the sheet opens again.
const lastFormats: Partial<Record<NewFileKind, string>> = {};

/** Show the New stream file or the New wave file sheet until it closes. */
export function NewFileSheet({ kind, onClose }: { kind: NewFileKind; onClose(): void }): ReactElement {
  const layer = useRef<HTMLDialogElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const id = useId();
  const words = FILE_WORDS[kind];
  const player = useContext(SoundPlayerContext);
  const [choices, setChoices] = useState<NewFileChoices | null>(null);
  const [audio, setAudio] = useState<NewFileAudio | null>(null);
  const [reading, setReading] = useState(false);
  const [format, setFormat] = useState<string | null>(lastFormats[kind] ?? null);
  const [encoding, setEncoding] = useState<string | null>(null);
  const [loop, setLoop] = useState<LoopDraft | null>(null);
  const [making, setMaking] = useState(false);
  const [problem, setProblem] = useInlineError();

  const usable = audio && !audio.error ? audio : null;
  const chosen = choices?.formats.find(each => each.value === format) ?? null;
  const encoded = shownEncoding(chosen, encoding);
  const unfit = channelProblem(chosen, usable);

  const loopEdit = usable?.loopEdit ?? null;
  const set = loopEdit && loop ? loopChoice(loopEdit, loop) : undefined;
  const loopError = loopFails(set) ? set.error : null;
  const loopSet = loopFails(set) ? undefined : set;

  // The file is in no archive yet, so no tab plays it. It plays through the
  // session that the host keeps for audio like that.
  const heard = {
    path: usable && loopEdit && choices ? usable.path : null,
    name: usable?.fileName ?? "",
    type: SOUND_TYPES[kind],
  };
  const preview = useLoopPreview(player, choices?.previewSession ?? "", heard, loopSet);

  useLayoutEffect(() => {
    closePageMenus();
    const element = layer.current;
    if (element && !element.open) {
      element.showModal();
    }

    sheet.current?.focus();
  }, []);

  useEffect(() => {
    let live = true;
    newFilesHost.choices(kind).then(
      found => {
        if (!live) {
          return;
        }

        setChoices(found);
        setFormat(current =>
          found.formats.some(each => each.value === current) ? current : (found.formats[0]?.value ?? null),
        );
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
  }, [kind]);

  // Ask for the audio file as the sheet opens. The ref keeps StrictMode's
  // second mount from asking twice.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) {
      return;
    }

    started.current = true;
    void read();
  }, []);

  async function read(): Promise<void> {
    setReading(true);
    setProblem(null);
    try {
      const found = await newFilesHost.readAudio();
      if (found) {
        setAudio(found);
        setLoop(found.loopEdit ? loopDraft(found.loopEdit) : null);
      }
    } catch (reason) {
      setProblem(reason);
    } finally {
      setReading(false);
    }
  }

  const fits = usable !== null && chosen !== null && unfit === null;
  const ready = fits && loopSet !== undefined && !making && !reading;

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!ready || !usable || !chosen || loopSet === undefined) {
      return;
    }

    setMaking(true);
    setProblem(null);
    lastFormats[kind] = chosen.value;
    try {
      const request = { kind, path: usable.path, format: chosen.value, encoding: encoded, loop: loopSet };
      const made = await newFilesHost.make(request);
      if (made.error !== undefined) {
        setProblem(made);
        setMaking(false);
        return;
      }
    } catch (reason) {
      setProblem(reason);
      setMaking(false);
      return;
    }

    onClose();
  }

  function cancel(): void {
    if (!making) {
      onClose();
    }
  }

  return (
    <dialog
      ref={layer}
      className={kit.layer}
      aria-labelledby={`${id}-title`}
      onCancel={event => {
        event.preventDefault();
        cancel();
      }}
      onClose={cancel}
    >
      <div className={kit.scrim} onClick={cancel} />
      <section
        ref={sheet}
        className={kit.sheet}
        tabIndex={-1}
        data-phase={making ? "running" : "ready"}
        aria-busy={making || choices === null || undefined}
      >
        <header className={kit.header}>
          <h2 id={`${id}-title`} className={kit.title}>
            {words.title}
          </h2>
        </header>
        <form
          className={`${kit.body} ${exporting.body}`}
          id={`${id}-form`}
          onSubmit={event => {
            void submit(event);
          }}
        >
          {problem && <Problem title={null} message={problem.message} details={problem.details} />}
          <div className={exporting.group}>
            <AudioFileRow
              kind={kind}
              audio={audio}
              reading={reading}
              disabled={making}
              onChoose={() => {
                void read();
              }}
            />
          </div>

          <Group id={`${id}-made`} title={words.heading}>
            <FormatRows
              id={id}
              formats={choices?.formats ?? null}
              format={chosen}
              encoding={encoded}
              problem={unfit}
              disabled={making}
              onFormat={setFormat}
              onEncoding={setEncoding}
            />
          </Group>

          {loopEdit && loop && (
            <LoopEditor
              edit={loopEdit}
              draft={loop}
              error={loopError}
              position={preview.position}
              disabled={making}
              preview={preview}
              onChange={setLoop}
              onSeek={preview.available ? preview.seek : undefined}
            />
          )}
        </form>
        <footer className={kit.footer}>
          <div className={kit.actions}>
            <button type="button" className={kit.button} disabled={making} onClick={cancel}>
              Cancel
            </button>
            <button
              type="submit"
              form={`${id}-form`}
              className={kit.primary}
              disabled={!ready}
              title={usable && chosen ? newFileName(usable.fileName, chosen) : undefined}
            >
              {making ? (
                <>
                  <span className={kit.busy} />
                  Encoding…
                </>
              ) : (
                words.make
              )}
            </button>
          </div>
        </footer>
      </section>
    </dialog>
  );
}
