import { type ReactElement, useId, useLayoutEffect, useRef, useState } from "react";
import type { WaveSoundDataList, WaveSoundDataResult } from "../../../shared/waveSoundData";
import { closePageMenus } from "../../core/menuState";
import { useInlineError } from "../../ui/notify/ErrorDetails";
import form from "../../ui/sheet/ExportOptions.module.css";
import kit from "../../ui/sheet/Sheet.module.css";
import { Problem } from "../../ui/sheet/SheetProblem";
import styles from "./WaveSoundData.module.css";
import { editWaveSoundData } from "./wsdHost";

interface WsdCreateSoundSheetProps {
  archiveId: string;
  list: WaveSoundDataList;
  file: number;
  entry: number;
  onCreated(result: WaveSoundDataResult): void;
  onClose(): void;
}

/** Create a sound that shares the selected entry without copying its audio. */
export function WsdCreateSoundSheet(props: WsdCreateSoundSheetProps): ReactElement {
  const { list } = props;
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [player, setPlayer] = useState(list.players[0]?.id ?? -1);
  const [group, setGroup] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useInlineError();

  // Open the modal before paint so focus starts in the name field.
  useLayoutEffect(() => {
    closePageMenus();
    if (!dialog.current?.open) {
      dialog.current?.showModal();
    }
    nameInput.current?.focus();
  }, []);

  function close(): void {
    if (!busy) {
      props.onClose();
    }
  }

  async function submit(): Promise<void> {
    if (busy) {
      return;
    }

    setBusy(true);
    fail(null);
    try {
      const result = await editWaveSoundData(props.archiveId, list.editRevision, {
        action: "sound",
        file: props.file,
        entry: props.entry,
        name,
        player,
        group,
      });
      if (result.error) {
        fail(result);
      } else {
        props.onCreated(result);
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
            Create sound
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
          <div className={form.group}>
            <label className={form.row}>
              <span className={form.label}>Name</span>
              <input
                ref={nameInput}
                className={`${styles.input} ${form.control}`}
                required
                value={name}
                disabled={busy}
                onChange={event => setName(event.target.value)}
              />
            </label>
            <label className={form.row}>
              <span className={form.label}>Player</span>
              <select
                className={`${kit.select} ${form.control}`}
                value={player}
                disabled={busy}
                onChange={event => setPlayer(Number(event.target.value))}
              >
                {list.players.map(each => (
                  <option key={each.id} value={each.id}>
                    {each.name}
                  </option>
                ))}
              </select>
            </label>
            <label className={form.row}>
              <span className={form.label}>Group</span>
              <select
                className={`${kit.select} ${form.control}`}
                value={group ?? ""}
                disabled={busy}
                onChange={event => setGroup(event.target.value === "" ? null : Number(event.target.value))}
              >
                <option value="">None</option>
                {list.groups.map(each => (
                  <option key={each.id} value={each.id}>
                    {each.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </form>
        <footer className={kit.footer}>
          <div className={kit.actions}>
            <button type="button" className={kit.button} disabled={busy} onClick={close}>
              Cancel
            </button>
            <button type="submit" form={`${id}-form`} className={kit.primary} disabled={busy || !name || player < 0}>
              Create sound
            </button>
          </div>
        </footer>
      </section>
    </dialog>
  );
}
