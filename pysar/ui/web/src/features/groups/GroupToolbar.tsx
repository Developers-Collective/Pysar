import type { ComponentType, ReactElement } from "react";
import { ArrowRightIcon, type IconProps, SmallArrowDownIcon, SmallArrowUpIcon, TrashIcon } from "../../ui/icons";
import { ToolButtons, type ToolSpec } from "../../ui/toolbar/ToolButtons";
import { ToolbarTakeover } from "../../ui/toolbar/ToolbarPlace";
import { TOOLS_LABEL } from "./groupsWords";
import { type GroupToolContext, type GroupToolId, groupTools } from "./groupToolsModel";

// Each glyph at its own grid's size, like the sound actions' glyphs.
const GLYPHS: Record<GroupToolId, { Glyph: ComponentType<IconProps>; size: number }> = {
  move: { Glyph: ArrowRightIcon, size: 16 },
  up: { Glyph: SmallArrowUpIcon, size: 12 },
  down: { Glyph: SmallArrowDownIcon, size: 12 },
  remove: { Glyph: TrashIcon, size: 16 },
};

interface GroupToolbarProps extends GroupToolContext {
  /** Ask which group the selected files or load entries move to. */
  onMove(): void;

  /** Move the selected files or the group one place up (-1) or down (1). */
  onShift(by: -1 | 1): void;

  /** Remove the selected files or load entries, or delete the group. */
  onRemove(): void;
}

/**
 * The Groups view's buttons in the toolbar's middle. They move and remove
 * the files or load entries selected in the stage's table. While onEntries
 * isn't set, they move and delete the picked group instead.
 *
 * It renders nothing while the toolbar shows the player bar instead, and in
 * an archive that takes no edits.
 */
export function GroupToolbar(props: GroupToolbarProps): ReactElement | null {
  const run: Record<GroupToolId, () => void> = {
    move: props.onMove,
    up: () => props.onShift(-1),
    down: () => props.onShift(1),
    remove: props.onRemove,
  };

  const groups = groupTools(props).map(group => {
    return group.map((tool): ToolSpec => ({ ...tool, ...GLYPHS[tool.id], run: run[tool.id] }));
  });
  if (!groups.length) {
    return null;
  }

  return (
    <ToolbarTakeover at="actions">
      <ToolButtons label={TOOLS_LABEL} groups={groups} />
    </ToolbarTakeover>
  );
}
