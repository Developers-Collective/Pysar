// Search the representative tab's labels and path plus grouped archive names.
// Every typed word must occur somewhere in that searchable text.

import type { ArchiveDocument } from "../../../shared/archives";
import { labelText } from "../../core/workspace/archiveLabel";

/** Tab metadata used by the overflow list and its search. */
export type SearchTab = Pick<
  ArchiveDocument,
  | "id"
  | "title"
  | "subtitle"
  | "inner"
  | "qualifier"
  | "path"
  | "game"
  | "platform"
  | "family"
  | "sdkFamily"
  | "dirty"
  | "group"
  | "file"
>;

/**
 * Return whether every word of query occurs in the tab's label, game, platform
 * or path, or in the inner name of an archive grouped with it.
 */
export function matches(tab: SearchTab, members: readonly SearchTab[], query: string): boolean {
  const inner = members.map(member => member.inner);
  const fields = [labelText(tab), tab.game?.name, tab.platform, tab.path, ...inner];
  const text = fields.filter(Boolean).join("\n").toLowerCase();
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);

  return words.every(word => text.includes(word));
}
