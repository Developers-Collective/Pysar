// Host RPC calls and events for sound export and external folder drops.

import type { ExportDrop } from "../../../shared/dragging";
import type { SoundExportChoices, SoundExportOptions } from "../../../shared/exporting";
import { host, hostOr, on } from "../../core/hostBridge";
import type { StartedSoundExport } from "./soundExport";

export const getSoundExportChoices = (id: string, soundIds: number[]): Promise<SoundExportChoices> =>
  host("getSoundExportChoices", id, soundIds);

export const chooseSoundExportFolder = (id: string): Promise<string | null> => host("chooseSoundExportFolder", id);

export const startSoundExport = (
  id: string,
  soundIds: number[],
  options: SoundExportOptions,
  folder: string | null,
): Promise<StartedSoundExport> => host("startSoundExport", id, soundIds, options, folder);

export const onExportSoundsRequested = (listener: (request: { id: string | null }) => void): (() => void) =>
  on<{ id: string | null }>("desktop.exportSoundsRequested", listener);

export const onExportDropped = (listener: (drop: ExportDrop) => void): (() => void) =>
  on<ExportDrop>("desktop.exportDropped", listener);

export const finishExportDrop = (token: string, ok: boolean): Promise<void> =>
  hostOr("finishExportDrop", undefined, token, ok);
