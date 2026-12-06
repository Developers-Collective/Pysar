import { type ComponentType, memo, type ReactElement, useSyncExternalStore } from "react";
import { commandContext, commandRevision, subscribeCommands } from "../features/soundActions/commandContext";
import {
  ConvertIcon,
  CopyIcon,
  DuplicateIcon,
  ExportIcon,
  type IconProps,
  NewSoundIcon,
  ReplaceIcon,
  TrashIcon,
} from "../ui/icons";
import { ToolButtons, type ToolSpec } from "../ui/toolbar/ToolButtons";
import { runCommand } from "./commands/commands";
import { type ToolbarAction, type ToolbarActionId, toolbarActions } from "./toolbarActionsModel";

// Each glyph at its own grid's size. The styles give them all one stroke.
const GLYPHS: Record<ToolbarActionId, { Glyph: ComponentType<IconProps>; size: number }> = {
  "file.newSound": { Glyph: NewSoundIcon, size: 16 },
  "sound.replace": { Glyph: ReplaceIcon, size: 16 },
  "sound.changeKind": { Glyph: ConvertIcon, size: 16 },
  "edit.copy": { Glyph: CopyIcon, size: 16 },
  "sound.duplicate": { Glyph: DuplicateIcon, size: 16 },
  "file.exportSounds": { Glyph: ExportIcon, size: 20 },
  "sound.delete": { Glyph: TrashIcon, size: 16 },
};

const toolOf = (action: ToolbarAction): ToolSpec => ({
  id: action.id,
  name: action.name,
  label: action.label,
  shortcut: action.shortcut,
  reason: action.reason,
  ...GLYPHS[action.id],
  run: anchor => runCommand(action.id, undefined, anchor),
});

/**
 * Show the toolbar's sound actions.
 *
 * New sound comes first. Replace and Convert act on one sound. Copy,
 * Duplicate, Export and Delete act on the list's selection. Nothing renders
 * without an archive in front or while the sequence editor is open.
 */
export const ToolbarActions = memo(function ToolbarActions(): ReactElement | null {
  // Command targets live outside React. A change to any of them bumps the
  // revision and redraws the toolbar.
  useSyncExternalStore(subscribeCommands, commandRevision);

  const groups = toolbarActions(commandContext());
  if (!groups.length) {
    return null;
  }

  const tools = groups.map(group => group.map(toolOf));

  return <ToolButtons label="Sound actions" groups={tools} />;
});
