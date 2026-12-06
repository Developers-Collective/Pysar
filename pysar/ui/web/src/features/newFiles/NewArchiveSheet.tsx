// New archive: make an empty archive for one console in a tab of its own.
// The archive has no file until the user saves it.

import { type FormEvent, type ReactElement, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { closePageMenus } from "../../core/menuState";
import { useInlineError } from "../../ui/notify/ErrorDetails";
import exporting from "../../ui/sheet/ExportOptions.module.css";
import kit from "../../ui/sheet/Sheet.module.css";
import { Problem } from "../../ui/sheet/SheetProblem";
import { Row } from "../creating/NewSoundParts";
import creating from "../creating/NewSoundSheet.module.css";
import { newFilesHost } from "./newFileHost";
import type { ArchiveFormatChoice } from "./newFileModel";
import { MAKE_ARCHIVE, NEW_ARCHIVE } from "./newFileWords";

// The console chosen last. The next sheet offers it again.
let lastFormat: string | null = null;

/** Show the New archive sheet until it closes. */
export function NewArchiveSheet({ onClose }: { onClose(): void }): ReactElement {
  const layer = useRef<HTMLDialogElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const id = useId();
  const [formats, setFormats] = useState<ArchiveFormatChoice[] | null>(null);
  const [format, setFormat] = useState<string | null>(lastFormat);
  const [making, setMaking] = useState(false);
  const [problem, setProblem] = useInlineError();

  const chosen = formats?.find(each => each.value === format) ?? formats?.[0] ?? null;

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
    newFilesHost.archiveChoices().then(
      found => {
        if (live) {
          setFormats(found.formats);
        }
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
  }, []);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!chosen || making) {
      return;
    }

    setMaking(true);
    setProblem(null);
    lastFormat = chosen.value;
    try {
      const made = await newFilesHost.makeArchive(chosen.value);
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
        data-size="sm"
        tabIndex={-1}
        aria-busy={making || formats === null || undefined}
      >
        <header className={kit.header}>
          <h2 id={`${id}-title`} className={kit.title}>
            {NEW_ARCHIVE}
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
            <Row id={`${id}-format`} label="Console">
              <select
                id={`${id}-format`}
                className={`${kit.select} ${creating.control}`}
                disabled={!formats || making}
                value={chosen?.value ?? ""}
                onChange={event => setFormat(event.target.value)}
              >
                {formats?.map(each => (
                  <option key={each.value} value={each.value}>
                    {each.console} ({each.format})
                  </option>
                ))}
              </select>
            </Row>
          </div>
        </form>
        <footer className={kit.footer}>
          <div className={kit.actions}>
            <button type="button" className={kit.button} disabled={making} onClick={cancel}>
              Cancel
            </button>
            <button type="submit" form={`${id}-form`} className={kit.primary} disabled={!chosen || making}>
              {MAKE_ARCHIVE}
            </button>
          </div>
        </footer>
      </section>
    </dialog>
  );
}
