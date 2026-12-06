// Host RPC calls and event subscriptions for the Banks view.

import type { ArchiveChange } from "../../../shared/archives";
import type {
  BankClipboard,
  BankDetails,
  BankEnvelope,
  BankExport,
  BankImport,
  BankList,
  BankNoteRequest,
  BankProgramAdded,
  BankProgramsAdded,
  BankRegion,
  BankRegionEdit,
  BankRegionsEdited,
  BankUsage,
  BankWaveChoices,
  BankWavePick,
  InstrumentFile,
  JAudioInstrumentEdit,
} from "../../../shared/banks";
import type { ListEditResult } from "../../../shared/listEdits";
import type { KeyboardNoteResult } from "../../../shared/sequences";
import type { WaveReplaceResult } from "../../../shared/waves";
import { host, hostOr, on } from "../../core/hostBridge";
import { type ListHost, listHostOf } from "../../ui/itemViews/useListEdits";

const dropped = (paths?: string[]): string[][] => (paths ? [paths] : []);

export const getBanks = (id: string): Promise<BankList | null> => hostOr("getBanks", null, id);

/** The host calls that add, move and delete an archive's banks. */
export const bankListHost = (id: string): ListHost => listHostOf(id, "Bank");

export const renameBank = (id: string, bankIndex: number, name: string, revision: number): Promise<ListEditResult> =>
  host("renameBank", id, bankIndex, name, revision);

export const getBank = (id: string, bankIndex: number): Promise<BankDetails | null> =>
  hostOr("getBank", null, id, bankIndex);

export const getBankUsage = (id: string, bankIndex: number): Promise<BankUsage | null> =>
  hostOr("getBankUsage", null, id, bankIndex);

export const getBankWaveChoices = (id: string, bankIndex: number): Promise<BankWaveChoices> =>
  host("getBankWaveChoices", id, bankIndex);

export const getBankClipboard = (): Promise<BankClipboard | null> => host("getBankClipboard");

export const onArchiveChange = (listener: (change: ArchiveChange) => void): (() => void) =>
  on<ArchiveChange>("desktop.archiveChanged", listener);

export const preparePlayback = (id: string): Promise<void> => host("preparePlayback", id, null);

export const pressBankNote = (
  id: string,
  bankIndex: number,
  note: BankNoteRequest,
): Promise<KeyboardNoteResult | null> => host("pressBankNote", id, bankIndex, note);

export const releaseKeyboardNote = (voice: string): Promise<void> => host("releaseKeyboardNote", voice);

export const exportBank = (id: string, bankIndex: number): Promise<BankExport | null> =>
  host("exportBank", id, bankIndex);

export const importSoundFont = (id: string, bankIndex: number, paths?: string[]): Promise<BankImport | null> =>
  host("importSoundFont", id, bankIndex, ...dropped(paths));

export const exportBankPrograms = (id: string, bankIndex: number, programs: number[]): Promise<BankExport | null> =>
  host("exportBankPrograms", id, bankIndex, programs);

export const editBankRegions = (
  id: string,
  bankIndex: number,
  program: number,
  revision: number,
  edits: BankRegionEdit[],
): Promise<BankRegionsEdited> => host("editBankRegions", id, bankIndex, program, revision, edits);

export const setBankProgram = (
  id: string,
  bankIndex: number,
  program: number,
  revision: number,
  regions: BankRegion[] | null,
  action: string,
): Promise<BankRegionsEdited> => host("setBankProgram", id, bankIndex, program, revision, regions, action);

export const moveBankProgram = (
  id: string,
  bankIndex: number,
  program: number,
  to: number,
  revision: number,
  copy: boolean,
): Promise<BankRegionsEdited> => host("moveBankProgram", id, bankIndex, program, to, revision, copy);

export const addBankProgram = (
  id: string,
  bankIndex: number,
  revision: number,
  wave: number,
): Promise<BankProgramAdded> => host("addBankProgram", id, bankIndex, revision, wave);

export const editJAudioInstrument = (
  id: string,
  bankIndex: number,
  program: number,
  revision: number,
  change: JAudioInstrumentEdit,
): Promise<BankRegionsEdited> => host("editJAudioInstrument", id, bankIndex, program, revision, change);

export const snapBankEnvelope = (
  id: string,
  bankIndex: number,
  program: number,
  regions: number[] | null,
  envelope: BankEnvelope,
): Promise<{ envelope: BankEnvelope }> => host("snapBankEnvelope", id, bankIndex, program, regions, envelope);

export const setBankRegionsWave = (
  id: string,
  bankIndex: number,
  program: number,
  revision: number,
  regions: number[],
  wave: BankWavePick,
): Promise<BankRegionsEdited> => host("setBankRegionsWave", id, bankIndex, program, revision, regions, wave);

export const importBankWave = (
  id: string,
  bankIndex: number,
  program: number,
  revision: number,
  regions: number[],
  paths?: string[],
): Promise<BankRegionsEdited | null> =>
  host("importBankWave", id, bankIndex, program, revision, regions, ...dropped(paths));

export const importBankKit = (
  id: string,
  bankIndex: number,
  program: number | null,
  revision: number,
  startKey: number,
  paths?: string[],
): Promise<BankProgramsAdded | null> =>
  host("importBankKit", id, bankIndex, program, revision, startKey, ...dropped(paths));

export const importBankPrograms = (
  id: string,
  bankIndex: number,
  revision: number,
  paths?: string[],
  at?: number,
): Promise<BankProgramsAdded | null> =>
  host(
    "importBankPrograms",
    id,
    bankIndex,
    revision,
    ...(paths || at !== undefined ? [paths ?? null, at ?? null] : []),
  );

export const copyBankPrograms = (
  id: string,
  bankIndex: number,
  programs: number[],
): Promise<BankClipboard | { error: string }> => host("copyBankPrograms", id, bankIndex, programs);

export const pasteBankPrograms = (
  id: string,
  bankIndex: number,
  revision: number,
  at: number | null,
): Promise<BankProgramsAdded> => host("pasteBankPrograms", id, bankIndex, revision, at);

export const readInstrumentFile = (id: string, paths?: string[]): Promise<InstrumentFile | null> =>
  host("readInstrumentFile", id, ...dropped(paths));

export const importInstrumentPreset = (
  id: string,
  bankIndex: number,
  revision: number,
  token: string,
  preset: number,
  at: number | null,
): Promise<BankProgramsAdded> => host("importInstrumentPreset", id, bankIndex, revision, token, preset, at);

export const replaceBankWave = (
  id: string,
  archiveIndex: number,
  waveIndex: number,
): Promise<WaveReplaceResult | null> => hostOr("replaceWave", null, id, archiveIndex, waveIndex);
