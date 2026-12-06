import { type ReactElement, useMemo, useRef, useState } from "react";
import { useHostFetch } from "../../core/useHostFetch";
import { FILE_KINDS } from "../../ui/itemViews/listDetailModel";
import { ViewFilter } from "../../ui/panel/ViewFilter";
import { GroupContentSheet } from "./GroupContentSheet";
import styles from "./GroupPickers.module.css";
import { getGroupFileChoices } from "./groupsHost";
import { filterFileChoices, type GroupChange } from "./groupsModel";
import { addFilesLabel, FILE_CHOICES_CHANGED, NO_FILE_CHOICES, NO_FILE_MATCHES, selectFile } from "./groupsWords";

interface GroupFilePickerProps {
  archiveId: string;
  group: number;
  revision: number;
  busy: boolean;
  onApply(change: GroupChange, revision: number): Promise<string | null>;
  onClose(): void;
}

/** Choose several existing archive files and add them as one undoable edit. */
export function GroupFilePicker(props: GroupFilePickerProps): ReactElement {
  const { archiveId, group, revision, busy, onApply, onClose } = props;
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const choices = useHostFetch(`${archiveId}/${group}`, "", () => getGroupFileChoices(archiveId, group));
  const files = choices.value?.files;
  const rows = useMemo(() => filterFileChoices(files ?? [], query), [files, query]);
  const stale = choices.value !== undefined && choices.value.revision !== revision;

  async function submit(): Promise<void> {
    if (!choices.value || stale) {
      return;
    }

    const error = await onApply({ addFiles: [...selected] }, choices.value.revision);
    setProblem(error);
    if (!error) {
      onClose();
    }
  }

  return (
    <GroupContentSheet
      title="Add files"
      action={addFilesLabel(selected.size)}
      busy={busy}
      disabled={!selected.size || stale || !choices.value}
      problem={stale ? FILE_CHOICES_CHANGED : problem || choices.error}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <ViewFilter
        value={query}
        label="Filter files"
        placeholder="Filter files"
        onChange={setQuery}
        onDown={() => list.current?.querySelector<HTMLInputElement>("input:not(:disabled)")?.focus()}
      />
      <div ref={list} className={styles.files}>
        {rows.map(file => (
          <label key={file.key} className={styles.file}>
            <input
              type="checkbox"
              checked={selected.has(file.key)}
              disabled={busy || stale}
              aria-label={selectFile(file.name)}
              onChange={event => {
                const next = new Set(selected);
                if (event.target.checked) {
                  next.add(file.key);
                } else {
                  next.delete(file.key);
                }

                setSelected(next);
              }}
            />
            <span className={styles.id}>#{file.id}</span>
            <span className={styles.name} title={file.name}>
              {file.name}
            </span>
            <span className={styles.kind}>{FILE_KINDS[file.kind]}</span>
          </label>
        ))}
        {!rows.length && <p>{files ? (files.length ? NO_FILE_MATCHES : NO_FILE_CHOICES) : "Loading…"}</p>}
      </div>
    </GroupContentSheet>
  );
}
