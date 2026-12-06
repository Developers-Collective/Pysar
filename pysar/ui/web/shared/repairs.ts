/**
 * How a fix determines the right value. certain only changes how data is
 * stored. reference copies lost values from the archive's original. guess
 * infers them from the rest of the archive.
 */
export type Certainty = "certain" | "reference" | "guess";

/** An item a finding is about. Sounds come with their ID. */
export interface RepairItem {
  /** "sound", "bank", "group", "sound set", "player" or "file". */
  kind: string;
  name: string | null;
  soundId?: number;
}

/** One problem found during an archive check. */
export interface RepairFinding {
  /** Its position in the host's last check. repairArchive takes these. */
  id: number;

  /** A stable name for the problem, like "file-size-padding". */
  kind: string;

  /**
   * One or two sentences naming the item, like "Bank 'BANK_SE' marks 1 empty
   * slot with the wrong reference type."
   */
  message: string;

  /** Errors indicate lost or misread data. Warnings indicate no data loss. */
  severity: "error" | "warning";

  /** Null when nothing can restore what was lost. */
  fix: { description: string; certainty: Certainty } | null;
  items: RepairItem[];
}

/** Findings and repair options from an archive check. */
export interface RepairCheck {
  findings: RepairFinding[];

  /** The original's file name once chosen. */
  original: string | null;

  /**
   * Whether an original can restore lost values. Only 3DS, Wii U and Switch
   * archives compare with one.
   */
  canUseOriginal: boolean;
  readOnly: boolean;
}

/**
 * What desktop.repairArchive did, or why it didn't. A failed repair changes
 * nothing.
 */
export type RepairResult =
  | {
      repaired: number;
      changes: string[];
      undo: { position: number; revision: number } | null;
      error?: undefined;
    }
  | { error: string; details?: string };

/**
 * Identify an archive that failed to open so the host can attempt a repair.
 * inner selects an archive inside a ROM or another container.
 */
export interface RepairTarget {
  path: string;

  /** Null for an archive file of its own. */
  inner: string | null;

  /** Display name, like sound_data.sdat. */
  name: string;
}

/**
 * desktop.tryRepair: the new tab, or why nothing could be read. null after the
 * host reported a failed open.
 */
export type TriedRepair = { id: string; error?: undefined } | { error: string; details?: string | null } | null;
