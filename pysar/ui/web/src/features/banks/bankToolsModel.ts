// The bank's buttons in the toolbar, beside the region player: Export and
// Import instruments. A button that can't run stays in place and its hint
// says why.

import type { BankDetails, BankRow } from "../../../shared/banks";
import {
  BANK_BUSY,
  BANK_LOADING,
  BANK_UNREADABLE,
  exportBankLabel,
  IMPORT_INSTRUMENTS,
  IMPORT_INSTRUMENTS_TITLE,
  NO_BANK_FILE,
} from "./banksWords";

export type BankToolId = "export" | "import";

/** One of the bank's toolbar buttons, without its glyph. */
export interface BankTool {
  id: BankToolId;

  /** The button's text, such as Export followed by an ellipsis. */
  name: string;

  /** The hint's text, such as Export with a bank name and an ellipsis. */
  label: string;

  /** Why the button can't run. Absent while it can. */
  reason?: string;
}

/**
 * The bank's toolbar buttons: Export first, then Import instruments.
 *
 * ready is the picked bank's details, or null while they load. busy is set
 * while an export or an import of the bank's file runs. Neither button runs
 * then. Import also needs a bank whose file is in the archive.
 */
export function bankTools(row: Pick<BankRow, "name">, ready: BankDetails | null, busy: boolean): BankTool[] {
  const waiting = busy ? BANK_BUSY : ready ? undefined : BANK_LOADING;
  const unreadable = ready?.error ? BANK_UNREADABLE : undefined;
  const fileless = ready && !ready.canImport ? (ready.editProblem ?? NO_BANK_FILE) : undefined;

  return [
    { id: "export", name: "Export…", label: exportBankLabel(row.name), reason: waiting ?? unreadable },
    { id: "import", name: IMPORT_INSTRUMENTS, label: IMPORT_INSTRUMENTS_TITLE, reason: waiting ?? fileless },
  ];
}
