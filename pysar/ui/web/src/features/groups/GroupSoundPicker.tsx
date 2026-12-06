import { type ReactElement, type UIEvent, useRef, useState } from "react";
import { soundLabel } from "../../core/wording/words";
import { TypePill } from "../../ui/panel/PanelParts";
import { ViewFilter } from "../../ui/panel/ViewFilter";
import { GroupContentSheet } from "./GroupContentSheet";
import styles from "./GroupPickers.module.css";
import { addSoundsLabel, NO_MATCHES, NO_SOUNDS_TO_ADD, selectSound } from "./groupsWords";
import { useSoundMatches } from "./useSoundMatches";

// How close in px to the list's end a scroll loads the next matches.
const NEAR_END = 120;

interface GroupSoundPickerProps {
  archiveId: string;

  /** The group's index. The sounds that it loads already aren't listed. */
  group: number;

  /** Archive revision. The search runs again after an edit. */
  editRevision: number;
  busy: boolean;

  /**
   * Add what the sounds with these IDs need to the group. Resolves with the
   * reason when the host refuses, or with null once they are added.
   */
  onAdd(soundIds: number[]): Promise<string | null>;
  onClose(): void;
}

/**
 * Choose sounds and add what they need to the group as one undoable edit.
 *
 * The sheet lists the sounds that the group could load and doesn't load yet.
 * The filter narrows them by name or ID, and scrolling the list toward its
 * end loads the next matches. A sound stays selected while the filter hides
 * it, so sounds found by different names go in together.
 */
export function GroupSoundPicker(props: GroupSoundPickerProps): ReactElement {
  const { archiveId, group, editRevision, busy, onAdd, onClose } = props;
  const [text, setText] = useState("");
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [problem, setProblem] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);

  const matches = useSoundMatches(archiveId, editRevision, group, text);
  const rows = matches.rows ?? [];

  function onScroll(event: UIEvent<HTMLDivElement>): void {
    const { scrollTop, clientHeight, scrollHeight } = event.currentTarget;
    if (scrollTop + clientHeight >= scrollHeight - NEAR_END) {
      matches.loadMore();
    }
  }

  function toggle(soundId: number, on: boolean): void {
    const next = new Set(selected);
    if (on) {
      next.add(soundId);
    } else {
      next.delete(soundId);
    }

    setSelected(next);
  }

  async function submit(): Promise<void> {
    const error = await onAdd([...selected].sort((one, other) => one - other));
    setProblem(error);
    if (!error) {
      onClose();
    }
  }

  return (
    <GroupContentSheet
      title="Add sounds"
      action={addSoundsLabel(selected.size)}
      busy={busy}
      disabled={!selected.size}
      problem={problem || matches.error}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <ViewFilter
        value={text}
        label="Filter sounds"
        placeholder="Name or ID"
        onChange={setText}
        onDown={() => list.current?.querySelector<HTMLInputElement>("input:not(:disabled)")?.focus()}
      />
      <div ref={list} className={styles.files} onScroll={onScroll}>
        {rows.map(each => (
          <label key={each.sound_id} className={styles.file}>
            <input
              type="checkbox"
              checked={selected.has(each.sound_id)}
              disabled={busy}
              aria-label={selectSound(soundLabel(each.sound_id, each.name))}
              onChange={event => toggle(each.sound_id, event.target.checked)}
            />
            <span className={styles.id}>#{each.sound_id}</span>
            <TypePill type={each.sound_type} />
            <span className={styles.name} title={each.name}>
              {each.name}
            </span>
          </label>
        ))}
        {!rows.length && <p>{matches.rows ? (text.trim() ? NO_MATCHES : NO_SOUNDS_TO_ADD) : "Loading…"}</p>}
      </div>
    </GroupContentSheet>
  );
}
