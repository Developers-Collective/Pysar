import { type ReactElement, useId, useLayoutEffect, useRef, useState } from "react";
import type { EntryWave, WaveSoundDataResult } from "../../../shared/waveSoundData";
import type { WaveList } from "../../../shared/waves";
import { closePageMenus } from "../../core/menuState";
import { useInlineError } from "../../ui/notify/ErrorDetails";
import form from "../../ui/sheet/ExportOptions.module.css";
import kit from "../../ui/sheet/Sheet.module.css";
import { Problem } from "../../ui/sheet/SheetProblem";
import { EntryWavePicker } from "./EntryWavePicker";
import { editWaveSoundData } from "./wsdHost";

interface WsdAddEntrySheetProps {
  archiveId: string;
  file: number;
  waves: WaveList;
  onAdded(result: WaveSoundDataResult): void;
  onClose(): void;
}

/** Choose an existing sample and add a WSD entry that references it. */
export function WsdAddEntrySheet(props: WsdAddEntrySheetProps): ReactElement {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [wave, setWave] = useState<EntryWave | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useInlineError();

  // The dialog owns focus until it closes. Native modal focus reaches the
  // sample picker without making the underlying entry list interactive.
  useLayoutEffect(() => {
    closePageMenus();
    dialog.current?.showModal();
  }, []);

  function close(): void {
    if (!busy) {
      props.onClose();
    }
  }

  async function submit(): Promise<void> {
    if (busy || !wave) {
      return;
    }

    setBusy(true);
    fail(null);
    try {
      const result = await editWaveSoundData(props.archiveId, props.waves.editRevision, {
        action: "add",
        file: props.file,
        wave,
      });
      if (result.error) {
        fail(result);
      } else {
        props.onAdded(result);
        props.onClose();
      }
    } catch (reason) {
      fail(reason);
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className={kit.layer}
      aria-labelledby={`${id}-title`}
      onCancel={event => {
        event.preventDefault();
        close();
      }}
      onClose={close}
    >
      <div className={kit.scrim} onClick={close} />
      <section className={kit.sheet} tabIndex={-1} aria-busy={busy}>
        <header className={kit.header}>
          <h2 className={kit.title} id={`${id}-title`}>
            Add entry
          </h2>
        </header>
        <form
          id={`${id}-form`}
          className={`${kit.body} ${form.body}`}
          onSubmit={event => {
            event.preventDefault();
            void submit();
          }}
        >
          {error && <Problem title={null} message={error.message} details={error.details} />}
          <label className={form.row}>
            <span className={form.label}>Source wave</span>
            <EntryWavePicker list={props.waves} value={wave} onChange={setWave} disabled={busy} />
          </label>
        </form>
        <footer className={kit.footer}>
          <div className={kit.actions}>
            <button type="button" className={kit.button} disabled={busy} onClick={close}>
              Cancel
            </button>
            <button type="submit" form={`${id}-form`} className={kit.primary} disabled={busy || !wave}>
              Add entry
            </button>
          </div>
        </footer>
      </section>
    </dialog>
  );
}
