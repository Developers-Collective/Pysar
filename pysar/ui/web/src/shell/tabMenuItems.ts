import type { TabDrop } from "../../shared/archives";
import { revealLabel } from "../common";
import { copyText, type TabMenuItem } from "./TabMenu";
import type { StripTab } from "./tabStrip";

/** A tab's context menu items. several is whether the strip has other tabs. */
export function tabMenuItems(tab: StripTab, several: boolean, { onDetach, startRename, onRename, onClose, onCloseOthers, onReveal }: {
  onDetach(id: string, drop?: TabDrop): Promise<boolean>;
  /** Starts inline renaming in the tab */
  startRename(id: string): void;
  onRename(id: string, name: string | null): void;
  onClose(id: string): void;
  onCloseOthers(id: string): void;
  onReveal(id: string): void;
}): TabMenuItem[] {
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
