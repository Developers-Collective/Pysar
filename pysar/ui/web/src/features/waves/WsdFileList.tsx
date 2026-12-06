import { type ReactElement, useRef } from "react";
import type { WaveSoundDataList } from "../../../shared/waveSoundData";
import buttons from "../../ui/Button.module.css";
import { moveBetweenRows } from "../../ui/panel/PanelParts";
import { ResizableColumn } from "../../ui/panel/ResizableColumn";
import styles from "./WaveSoundData.module.css";
import layout from "./WavesView.module.css";
import { wsdFileLabel } from "./wsdWords";

interface WsdFileListProps {
  archiveId: string;
  list: WaveSoundDataList | undefined;
  selected: number | null;
  busy: boolean;
  createReason?: string;
  onCreate(): void;
  onSelect(file: number): void;
}

/** Resizable WSD file column with keyboard navigation and file creation. */
export function WsdFileList(props: WsdFileListProps): ReactElement {
  const { list, selected } = props;
  const rows = useRef<HTMLDivElement>(null);
  const id = `wsd-files-${props.archiveId}`;

  return (
    <ResizableColumn archiveId={props.archiveId} title="Wave sound data" controls={id} className={styles.files}>
      <div className={styles.tools}>
        <button
          type="button"
          className={buttons.button}
          disabled={props.busy || !list?.manageFiles}
          title={props.createReason}
          onClick={props.onCreate}
        >
          New file
        </button>
      </div>
      <div
        ref={rows}
        id={id}
        className={layout.archives}
        role="listbox"
        aria-label="Wave sound data files"
        onKeyDown={event => moveBetweenRows(event, rows.current, '[role="option"]')}
      >
        {list?.files.map(file => (
          <div
            key={file.id}
            role="option"
            className={layout.scope}
            aria-selected={selected === file.id}
            tabIndex={selected === file.id ? 0 : -1}
            title={file.error ?? file.version}
            onFocus={() => props.onSelect(file.id)}
            onClick={event => event.currentTarget.focus()}
          >
            <span className={layout.scopeName}>{wsdFileLabel(file.id, list.extension)}</span>
            <span className={layout.scopeCount}>{file.entries ?? "?"}</span>
          </div>
        ))}
      </div>
    </ResizableColumn>
  );
}
