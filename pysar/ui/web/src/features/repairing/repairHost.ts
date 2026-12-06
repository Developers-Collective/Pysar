// Host RPC calls and menu events for archive diagnosis and repair.

import type { RepairCheck, RepairResult, RepairTarget, TriedRepair } from "../../../shared/repairs";
import { host, on } from "../../core/hostBridge";

export const checkArchive = (id: string): Promise<RepairCheck> => host("checkArchive", id);

export const chooseRepairOriginal = (id: string): Promise<RepairCheck | null> => host("chooseRepairOriginal", id);

export const repairArchive = (id: string, ids: number[]): Promise<RepairResult> => host("repairArchive", id, ids);

export const closeRepairSession = (id: string): Promise<void> => host("closeRepair", id);

export const tryRepairArchive = (target: RepairTarget): Promise<TriedRepair> => host("tryRepair", target);

export const onCheckArchiveRequested = (listener: (request: { id: string | null }) => void): (() => void) =>
  on<{ id: string | null }>("desktop.checkArchiveRequested", listener);
