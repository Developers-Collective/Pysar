// Inputs shared by the search field and its controller. Queries belong to the
// tab while unfinished text belongs to the field.

import type { ArchiveSummary, SoundStateSummary } from "../../../shared/archives";
import type { Search } from "../../core/search/soundSearch";
import type { Availability } from "../../features/soundActions/commandTypes";

/** Active archive metadata used to offer search suggestions. */
export interface SearchArchive {
  id: string;
  summary: ArchiveSummary;

  /** A changed revision invalidates the cached filter names. */
  editRevision: number;

  /** Return the sound state counts known so far. */
  states?(): SoundStateSummary | undefined;
}

/** The tab's saved search and the archive metadata used for suggestions. */
export interface ArchiveSearchProps {
  /** The tab's query: name and ID chips followed by search words. */
  query: string;

  /** The tab's kind and state chips as bits. All kinds when left out. */
  types?: number;
  onSearchChange(search: Search): void;
  archive?: SearchArchive | null;
  disabled?: boolean;
}

/** A command mode entry with its title and current availability. */
export interface CommandRow {
  id: string;
  title: string;
  availability: Availability;

  /** Other locations, like "Edit menu, right-click menu". */
  places: string;
  shortcut?: string;

  /** Note after the title, like Check archive's "361 problems found". */
  note?: string | null;
}
