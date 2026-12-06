import { useEffect, useRef, useState } from "react";
import type { ArchiveDocument } from "../../../../shared/archives";
import type { StreamDetails } from "../../../../shared/details";
import { useMounted } from "../../../core/useMounted";
import { FACT_GAP } from "../../../core/wording/words";
import view from "../../../ui/details/Details.module.css";
import { breakable } from "../../../ui/details/InspectorParts";
import { CheckIcon, CloseIcon, FileIcon, PencilIcon } from "../../../ui/icons";
import { ErrorDetails, useInlineError } from "../../../ui/notify/ErrorDetails";
import type { SoundPlayer } from "../../player/SoundPlayer";
import { editStreamEntry } from "../detailsHost";
import {
  COLLECTION_READ_ONLY,
  ENTER_PATH,
  PATH_FIELD_TITLE,
  pathHint,
  REPLACED_NOTE,
  STREAM_FILE_STATUS,
} from "../detailsWords";
import { ARCHIVE_CLOSED } from "../fieldWords";
import { formatBytes } from "../useSoundDetails";

/**
 * The File section of a stream sound in Details. It shows the stream file's
 * name and status. Below that come the path that the archive stores and the
 * place where Pysar found the file.
 */
export function FileSection({
  archive,
  details,
  player,
  onEdited,
}: {
  archive: ArchiveDocument;
  details: StreamDetails;
  player: SoundPlayer;
  onEdited(details: StreamDetails): void;
}) {
  const { file } = details;
  const path = file.path ?? file.storedPath;
  const name = path ? path.split(/[\\/]/).pop() : null;
  const meta = [
    file.size !== null ? formatBytes(file.size) : null,
    file.external ? "next to the archive" : file.status === "stored" ? "inside the archive" : null,
    file.prefetch ? "prefetch" : null,
    file.fileType && file.fileType !== "STREAM" ? file.fileType : null,
  ].filter(Boolean);
  return (
    <section className={view.section}>
      <h4 className={view.heading}>File</h4>
      <div className={view.file} data-status={file.status}>
        <FileIcon className={view.fileIcon} />
        <span className={view.fileText}>
          <strong>
            {name ? breakable(name) : file.status === "stored" ? "Stored in the archive" : "No stream file"}
          </strong>
          {meta.length > 0 && <span>{meta.join(FACT_GAP)}</span>}
        </span>
        <span className={view.status}>{STREAM_FILE_STATUS[file.status]}</span>
      </div>
      {(file.external || details.sourceName) && (
        <dl className={view.paths}>
          {details.sourceName && (
            <div>
              <dt>Resource entry</dt>
              <dd>{details.sourceName}</dd>
            </div>
          )}
          {/* Reset the field on sound or path changes, including undo. */}
          {file.storedPath && (
            <StoredPath
              key={`${details.soundId}:${file.storedPath}`}
              archive={archive}
              details={details}
              player={player}
              onEdited={onEdited}
            />
          )}
          {file.path && (
            <div>
              <dt>
                {file.status === "missing" ? "Looked for at" : file.status === "replaced" ? "Saved to" : "Found at"}
              </dt>
              <dd>{file.path}</dd>
            </div>
          )}
        </dl>
      )}
      {file.status === "replaced" && <p className={view.note}>{REPLACED_NOTE}</p>}
    </section>
  );
}

/**
 * The path that the archive stores for the stream file. The pencil turns the
 * path into a field.
 *
 * Enter or leaving the field applies the new path as an archive edit that
 * undo can take back. Esc cancels. The file itself doesn't move. Pysar then
 * looks for the file at the new path.
 */
export function StoredPath({
  archive,
  details,
  player,
  onEdited,
}: {
  archive: ArchiveDocument;
  details: StreamDetails;
  player: SoundPlayer;
  onEdited(details: StreamDetails): void;
}) {
  const { file, soundId } = details;
  const stored = file.storedPath ?? "";
  const locked = archive.readOnly === true;
  const others = file.sharedWith ?? 0;

  // The path being typed. null while not editing.
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setError] = useInlineError();
  const error = failure?.message ?? "";
  const field = useRef<HTMLTextAreaElement>(null);
  const pencil = useRef<HTMLButtonElement>(null);
  const mounted = useMounted();

  // The last path that the host refused, with its answer. Leaving the field
  // doesn't send that path again.
  const refused = useRef<{ path: string; error: unknown } | null>(null);
  const editing = draft !== null;

  // Select the whole path so typing or pasting replaces it.
  useEffect(() => {
    if (editing) {
      field.current?.select();
    }
  }, [editing]);

  // Grow the textarea to fit the wrapped path.
  useEffect(() => {
    const element = field.current;
    if (!element) {
      return;
    }

    element.style.height = "auto";
    element.style.height = `${element.scrollHeight + element.offsetHeight - element.clientHeight}px`;
  }, [draft]);

  function edit() {
    if (locked) {
      return;
    }

    refused.current = null;
    setError("");
    setDraft(stored);
  }

  /**
   * Cancel the edit. Pass refocus to move the focus back to the pencil, as Esc
   * and the cross do. A cancel because the field lost focus leaves it alone.
   */
  function cancel(refocus: boolean) {
    setDraft(null);
    setError("");
    if (refocus) {
      requestAnimationFrame(() => pencil.current?.focus());
    }
  }

  async function apply(leaving: boolean) {
    if (draft === null || busy) {
      return;
    }

    // The archive stores forward slashes.
    const path = draft.trim().replaceAll("\\", "/");
    if (path === stored) {
      cancel(!leaving);
      return;
    }
    if (!path) {
      setError(ENTER_PATH);
      return;
    }
    if (leaving && path === refused.current?.path) {
      setError(refused.current.error);
      return;
    }

    // Show the path the way it's sent. The host's refusal names that path.
    setDraft(path);
    setBusy(true);
    setError("");
    try {
      const result = await editStreamEntry(archive.id, soundId, { storedPath: path });
      if (result && !("error" in result) && result.changed) {
        player.replay(archive.id, soundId);
      }
      if (!mounted.current) {
        return;
      }

      if (!result || "error" in result) {
        refused.current = { path, error: result ?? ARCHIVE_CLOSED };
        setError(refused.current.error);
        return;
      }
      onEdited(result.details);
      setDraft(null);
    } catch (reason) {
      if (mounted.current) {
        setError(reason);
      }
    } finally {
      if (mounted.current) {
        setBusy(false);
      }
    }
  }

  const hint = locked ? COLLECTION_READ_ONLY : pathHint(others);

  // The buttons beside the field keep its focus so blur doesn't apply first.
  const keepFocus = (event: { preventDefault(): void }) => event.preventDefault();
  return (
    <div
      className={view.storedPath}
      data-editing={editing || undefined}
      data-missing={file.status === "missing" || undefined}
    >
      <dt>
        <span>Stored as</span>
        {!editing ? (
          <button
            ref={pencil}
            type="button"
            className={view.pathButton}
            aria-label="Edit stored path"
            aria-disabled={locked || undefined}
            title={hint}
            onClick={edit}
          >
            <PencilIcon />
          </button>
        ) : busy ? (
          <span className={view.pathBusy} role="status">
            Applying…
          </span>
        ) : (
          <span className={view.pathActions}>
            <button
              type="button"
              className={view.pathButton}
              aria-label="Apply path"
              title="Apply (Enter)"
              onMouseDown={keepFocus}
              onClick={() => {
                void apply(false);
              }}
            >
              <CheckIcon />
            </button>
            <button
              type="button"
              className={view.pathButton}
              aria-label="Cancel"
              title="Cancel (Esc)"
              onMouseDown={keepFocus}
              onClick={() => cancel(true)}
            >
              <CloseIcon />
            </button>
          </span>
        )}
      </dt>
      <dd>
        {editing ? (
          <textarea
            ref={field}
            className={view.pathField}
            aria-label="Stored path"
            rows={1}
            value={draft}
            autoFocus
            readOnly={busy}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            aria-invalid={Boolean(error) || undefined}
            title={PATH_FIELD_TITLE}
            onChange={event => {
              setDraft(event.target.value.replace(/[\r\n]+/g, ""));
              setError("");
            }}
            onKeyDown={event => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void apply(false);
              } else if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                cancel(true);
              }
            }}
            // Switching windows blurs the field too. Don't apply then.
            // The field is still there on return.
            onBlur={() => {
              if (document.hasFocus()) {
                void apply(true);
              }
            }}
          />
        ) : (
          stored
        )}
      </dd>
      {error && (
        <dd className={view.pathError} role="alert">
          {error}
          <ErrorDetails details={failure?.details} />
        </dd>
      )}
    </div>
  );
}
