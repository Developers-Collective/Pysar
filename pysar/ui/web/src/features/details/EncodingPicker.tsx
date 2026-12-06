import { type ReactElement, useRef, useState } from "react";
import type { EncodingOptions, EncodingSource } from "../../../shared/audioEncoding";
import { closePageMenus } from "../../core/menuState";
import { useMounted } from "../../core/useMounted";
import { SmallChevronDownIcon } from "../../ui/icons";
import { ContextMenu } from "../../ui/menus/ContextMenu";
import type { Anchor } from "../../ui/menus/menuModel";
import { errorToast, showToast } from "../../ui/notify/Toasts";
import { undoOf } from "../../ui/notify/undo";
import styles from "./EncodingPicker.module.css";
import { changeAudioEncoding, getAudioEncodings } from "./encodingHost";
import { ENCODING_HINT, NO_ENCODINGS } from "./encodingWords";

interface EncodingPickerProps {
  archiveId: string;
  source: EncodingSource;
  codec: string;
  disabled?: boolean;
  onBeforeChange(): void;
}

/** Choose an encoding for the selected sound file or archive wave. */
export function EncodingPicker(props: EncodingPickerProps): ReactElement {
  const [menu, setMenu] = useState<{ anchor: Anchor; options: EncodingOptions } | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const mounted = useMounted();
  const shown = props.codec.replaceAll("-", "\u2011");

  async function open(button: HTMLButtonElement): Promise<void> {
    if (pending.current) {
      return;
    }

    pending.current = true;
    setBusy(true);
    try {
      const options = await getAudioEncodings(props.archiveId, props.source);
      if (!mounted.current) {
        return;
      }

      if ("error" in options) {
        showToast(errorToast(options));
        return;
      }

      const bounds = button.getBoundingClientRect();
      closePageMenus();
      setMenu({ anchor: { x: bounds.left, y: bounds.bottom, above: bounds.top }, options });
    } catch (reason) {
      showToast(errorToast(reason));
    } finally {
      pending.current = false;
      if (mounted.current) {
        setBusy(false);
      }
    }
  }

  async function change(value: string, revision: number): Promise<void> {
    if (pending.current) {
      return;
    }

    pending.current = true;
    setBusy(true);
    props.onBeforeChange();
    try {
      const result = await changeAudioEncoding(props.archiveId, props.source, value, revision);
      if (result.error) {
        showToast(errorToast(result));
      } else if (result.changed && result.message) {
        showToast({ text: result.message, undo: undoOf(props.archiveId, result.undo ?? null) });
      }
    } catch (reason) {
      showToast(errorToast(reason));
    } finally {
      pending.current = false;
      if (mounted.current) {
        setBusy(false);
      }
    }
  }

  if (props.disabled) {
    return <span>{shown}</span>;
  }

  return (
    <>
      <button
        type="button"
        className={styles.value}
        aria-label="Change encoding"
        aria-haspopup="menu"
        aria-expanded={Boolean(menu)}
        aria-busy={busy || undefined}
        title={ENCODING_HINT}
        aria-disabled={busy || undefined}
        onClick={event => {
          void open(event.currentTarget);
        }}
      >
        {shown}
        <SmallChevronDownIcon />
      </button>
      {menu && (
        <ContextMenu
          {...menu.anchor}
          label="Encoding"
          onClose={() => setMenu(null)}
          items={
            menu.options.choices.length
              ? menu.options.choices.map(choice => ({
                  title: choice.label,
                  checked: choice.label === menu.options.current,
                  enabled: choice.label !== menu.options.current,
                  run: () => {
                    void change(choice.value, menu.options.editRevision);
                  },
                }))
              : [{ title: shown, enabled: false, hint: NO_ENCODINGS, run: () => undefined }]
          }
        />
      )}
    </>
  );
}
