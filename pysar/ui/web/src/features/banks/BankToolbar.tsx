import type { ComponentType, ReactElement } from "react";
import type { BankDetails, BankRow } from "../../../shared/banks";
import { ExportIcon, type IconProps, ImportIcon } from "../../ui/icons";
import { ToolButtons, type ToolSpec } from "../../ui/toolbar/ToolButtons";
import { ToolbarTakeover } from "../../ui/toolbar/ToolbarPlace";
import { type BankToolId, bankTools } from "./bankToolsModel";
import type { BankActions } from "./useBankActions";

// Both glyphs on the toolbar's 20 px grid, like the sound actions' Export.
const GLYPHS: Record<BankToolId, { Glyph: ComponentType<IconProps>; size: number }> = {
  export: { Glyph: ExportIcon, size: 20 },
  import: { Glyph: ImportIcon, size: 20 },
};

/**
 * The picked bank's buttons in the toolbar, after the region player: Export
 * and Import instruments. They take the place of a menu in the bank's
 * header, so every action of the bank shows by its name.
 *
 * ready is the bank's details, or null while they load.
 */
export function BankToolbar({
  row,
  ready,
  actions,
}: {
  row: BankRow;
  ready: BankDetails | null;
  actions: BankActions;
}): ReactElement {
  const run: Record<BankToolId, () => void> = {
    export: () => void actions.exportBank(),
    import: () => void actions.importSoundFont(),
  };

  const tools = bankTools(row, ready, actions.busy).map((tool): ToolSpec => {
    return { ...tool, ...GLYPHS[tool.id], run: run[tool.id] };
  });

  return (
    <ToolbarTakeover at="actions">
      <ToolButtons label="Bank actions" groups={[tools]} />
    </ToolbarTakeover>
  );
}
