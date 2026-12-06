import type { TabDrop } from "../../../shared/archives";
import { revealLabel } from "../../core/wording/words";
import type { StripTab } from "../../core/workspace/tabStrip";
import { copyText, type TabMenuItem } from "../../ui/menus/TabMenu";

interface TabMenuActions {
  onDetach(id: string, drop?: TabDrop): Promise<boolean>;

  /** Start inline renaming in the tab. */
  startRename(id: string): void;

  /** Rename the tab. Null restores its default name. */
  onRename(id: string, name: string | null): void;
  onClose(id: string): void;
  onCloseOthers(id: string): void;
  onReveal(id: string): void;
}

/**
 * Build a tab's context menu. Pass true for several when the strip holds other
 * tabs. Open in new window and Close other tabs stay disabled otherwise.
 */
export function tabMenuItems(tab: StripTab, several: boolean, actions: TabMenuActions): TabMenuItem[] {
  const { onDetach, startRename, onRename, onClose, onCloseOthers, onReveal } = actions;

  return [
    { title: "Open in new window", enabled: several, run: () => void onDetach(tab.id) },
    { separator: true },
    { title: "Rename tab…", run: () => startRename(tab.id) },
    { title: "Reset name", enabled: Boolean(tab.customName), run: () => onRename(tab.id, null) },
    { separator: true },
    { title: "Close tab", run: () => onClose(tab.id) },
    { title: "Close other tabs", enabled: several, run: () => onCloseOthers(tab.id) },
    { separator: true },
    { title: "Copy path", run: () => copyText(tab.path) },
    { title: revealLabel(), run: () => onReveal(tab.id) },
  ];
}
