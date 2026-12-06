// Host RPC calls and menu events for exporting and applying archive patches.

import type { PatchExport, PatchOutcome, PatchPreview } from "../../../shared/sidebar";
import { host, on } from "../../core/hostBridge";

export const exportPatchFile = (id: string): Promise<PatchExport | null> => host("exportPatch", id);

export const choosePatchFile = (id: string): Promise<PatchPreview | null> => host("choosePatch", id);

export const applyPatch = (id: string): Promise<PatchOutcome[]> => host("applyPatch", id);

export const cancelPatch = (id: string): Promise<void> => host("cancelPatch", id);

export const onApplyPatchRequested = (listener: (request: { id: string | null }) => void): (() => void) =>
  on<{ id: string | null }>("desktop.applyPatchRequested", listener);

export const onExportPatchRequested = (listener: (request: { id: string | null }) => void): (() => void) =>
  on<{ id: string | null }>("desktop.exportPatchRequested", listener);
