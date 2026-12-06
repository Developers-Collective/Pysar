import type { ReactElement } from "react";
import { DuplicateIcon, NewSoundIcon, TrashIcon } from "../../ui/icons";
import { ToolButtons, type ToolSpec } from "../../ui/toolbar/ToolButtons";
import { ToolbarTakeover } from "../../ui/toolbar/ToolbarPlace";

interface WsdToolbarProps {
  entryReason?: string;
  createReason?: string;
  deleteEntryReason?: string;
  deleteFileReason?: string;
  onCreateSound(): void;
  onDuplicate(): void;
  onDeleteEntry(): void;
  onDeleteFile(): void;
}

/** File and entry commands in the Waves view's main toolbar. */
export function WsdToolbar(props: WsdToolbarProps): ReactElement {
  const groups: ToolSpec[][] = [
    [
      {
        id: "create-sound",
        name: "Create sound…",
        label: "Create sound…",
        reason: props.entryReason ?? props.createReason,
        Glyph: NewSoundIcon,
        size: 20,
        run: props.onCreateSound,
      },
      {
        id: "duplicate-entry",
        name: "Duplicate",
        label: "Duplicate entry",
        reason: props.entryReason,
        Glyph: DuplicateIcon,
        size: 20,
        run: props.onDuplicate,
      },
    ],
    [
      {
        id: "delete-entry",
        name: "Delete entry",
        label: "Delete entry",
        reason: props.entryReason ?? props.deleteEntryReason,
        Glyph: TrashIcon,
        size: 16,
        run: props.onDeleteEntry,
      },
      {
        id: "delete-file",
        name: "Delete file",
        label: "Delete file",
        reason: props.deleteFileReason,
        Glyph: TrashIcon,
        size: 16,
        run: props.onDeleteFile,
      },
    ],
  ];

  return (
    <ToolbarTakeover at="actions">
      <ToolButtons label="Wave sound data actions" groups={groups} />
    </ToolbarTakeover>
  );
}
