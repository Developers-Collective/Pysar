// File drags carry the source revision so a drop cannot move an entry whose
// index changed while the pointer was outside the table.

export const GROUP_FILE_DRAG = "application/x-pysar-group-file";

/** Stored group files being moved to another group of the same archive. */
export interface GroupFileDrag {
  archiveId: string;
  group: number;

  /** The dragged files as GroupFileRow.entry indexes. Never empty. */
  entries: number[];
  revision: number;
}

const isIndex = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

/** Read a group file drag, rejecting malformed or unrelated drag data. */
export function readGroupFileDrag(text: string): GroupFileDrag | null {
  try {
    const value: unknown = JSON.parse(text);
    if (
      typeof value !== "object" ||
      value === null ||
      !("archiveId" in value) ||
      typeof value.archiveId !== "string" ||
      !("group" in value) ||
      !isIndex(value.group) ||
      !("entries" in value) ||
      !Array.isArray(value.entries) ||
      !value.entries.length ||
      !value.entries.every(isIndex) ||
      !("revision" in value) ||
      typeof value.revision !== "number" ||
      !Number.isInteger(value.revision)
    ) {
      return null;
    }

    return { archiveId: value.archiveId, group: value.group, entries: value.entries, revision: value.revision };
  } catch {
    return null;
  }
}
