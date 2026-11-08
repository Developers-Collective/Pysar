// window.desktop on the gui_lib shell.
//
// Window functions call gui_lib's window methods. Everything else calls the Python host as
// `desktop.<name>` with positional arguments. Host errors reject as HostError. A method the
// host lacks rejects as NotAvailableError. hostOr methods resolve to a fallback instead.
import type { Desktop, MenuItem, UpdateOffer, WindowChrome, WindowState } from "../shared/desktop";
import { showAppMenu } from "./shell/menuState";
import { soundQuery } from "./sounds/soundSearch";
import type { ArchiveChange, ArchiveError, ArchiveState } from "../shared/archives";
import type { Settings } from "../shared/settings";
import type { MidiInputs } from "../shared/playing";
import type { PlaybackState, PreviewOptionsUpdate } from "../shared/playback";
import type { PasteProgress, SoundDragOver, SoundDragPoint, SoundDrop } from "../shared/pasting";
import type { ExportDrop, SoundDragOutEnd } from "../shared/dragging";
import type { SoundExportProgress } from "../shared/exporting";

type Answer = { value: unknown; error?: undefined } | { error: { name: string; message: string } };

interface PywebviewApi {
  call(method: string, params?: Record<string, unknown>): Promise<Answer>;
}

interface ShellWindowState {
  maximized: boolean;
  minimized: boolean;
  fullscreen: boolean;
  focused: boolean;
}

declare global {
  interface Window {
    desktop: Desktop;
    pywebview?: { api: PywebviewApi };
  }
}

const api = new Promise<PywebviewApi>((resolve) => {
  if (window.pywebview?.api?.call) resolve(window.pywebview.api);
  else window.addEventListener("pywebviewready", () => resolve(window.pywebview!.api), { once: true });
});

/** An exception from the host. name is the Python exception type, like ValueError. */
export class HostError extends Error {
  constructor(readonly method: string, message: string, type: string) {
    super(message);
    this.name = type;
  }
}

/** The host lacks the method (gui_lib's MissingMethod). The message is shown to the user. */
export class NotAvailableError extends Error {
  constructor(readonly method: string) {
    // desktop.getStreamDetails: "Pysar can't get stream details in this version."
    const words = method.replace(/^desktop\./, "").replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
    super(`Pysar can't ${words} in this version.`);
    // String(error) then reads "Not available yet: Pysar can't …"
    this.name = "Not available yet";
  }
}

const missing = new Set<string>();

function call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  return api.then((bridge) => bridge.call(method, params)).then((answer) => {
    if (!answer.error) return answer.value as T;
    if (answer.error.name === "MissingMethod") {
      // Warn once per method
      if (!missing.has(method)) console.warn(`host has no ${method}`);
      missing.add(method);
      throw new NotAvailableError(method);
    }
    throw new HostError(method, answer.error.message, answer.error.name);
  });
}

/** Calls desktop.<method> on the Python host */
function host<T>(method: string, ...args: unknown[]): Promise<T> {
  return call<T>(`desktop.${method}`, { args });
}

/** Like host(), but resolves to fallback when the host lacks the method. Other errors still reject. */
function hostOr<T>(method: string, fallback: T, ...args: unknown[]): Promise<T> {
  return host<T>(method, ...args).catch((error: unknown) => {
    if (error instanceof NotAvailableError) return fallback;
    throw error;
  });
}

/** Dropped files as a trailing argument. Without any the host asks for them. */
const dropped = (paths?: string[]) => paths ? [paths] : [];

function on<T>(name: string, listener: (payload: T) => void): () => void {
  const handler = (event: Event) => {
    const { detail } = event as CustomEvent<{ name: string; payload: T }>;
    if (detail.name === name) listener(detail.payload);
  };
  window.addEventListener("gui:event", handler);
  return () => window.removeEventListener("gui:event", handler);
}

function detectPlatform(): string {
  const reported = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform
    || navigator.platform;
  if (/^win/i.test(reported)) return "win32";
  if (/^mac/i.test(reported)) return "darwin";
  return "linux";
}

// The gap between the macOS traffic lights, for FullscreenWindowControls. It differs between
// macOS versions, so gui_lib measures it from AppKit and passes it in the chrome info.
function trafficLightGap(): number {
  const info = (window as Window & { __pysarChromeInfo?: { windowControls?: { gap?: number } } }).__pysarChromeInfo;
  return info?.windowControls?.gap ?? 6;
}

function windowState(state: ShellWindowState): WindowState {
  return { fullscreen: state.fullscreen, focused: state.focused, trafficLightGap: trafficLightGap() };
}

const desktop: Desktop = {
  platform: detectPlatform(),

  // The window
  showMenu: (position) => showAppMenu(position),
  getMenu: () => call<MenuItem[]>("window.menu").catch(() => []),
  runMenuItem: (id) => call("window.menuAction", { id }),
  onMenuChange: (listener) => on("window.menu", listener),
  getWindowState: () => call<ShellWindowState>("window.state").then(windowState),
  getWindowChrome: () => call<WindowChrome>("window.chrome"),
  setBackdrop: (backdrop) => call("window.setBackdrop", { backdrop }),
  onWindowStateChange: (listener) => on<ShellWindowState>("window.state", (state) => listener(windowState(state))),
  closeWindow: () => call("window.close"),
  leaveFullScreen: () => call<ShellWindowState>("window.state").then((state) =>
    state.fullscreen ? call<void>("window.toggleFullscreen") : undefined),

  // Settings
  getSettings: () => hostOr<Settings | null>("getSettings", null),
  setSetting: (key, value) => hostOr("setSetting", undefined, key, value),
  shareSetting: (key, value) => hostOr("shareSetting", undefined, key, value),
  onSettingChanged: (listener) => on("desktop.settingChanged", listener),
  openSettings: () => host("openSettings"),
  getWindowRole: () => hostOr<"main" | "settings">("getWindowRole", "main"),

  // Archives
  getArchiveState: () => host("getArchiveState"),
  onArchiveStateChange: (listener) => on<ArchiveState>("desktop.archiveState", listener),
  onArchiveError: (listener) => on<ArchiveError>("desktop.archiveError", listener),
  onArchiveChange: (listener) => on<ArchiveChange>("desktop.archiveChanged", listener),
  setEditorUndo: (state) => hostOr("setEditorUndo", undefined, state),
  setActivity: (view, soundType, platform, readOnly) => hostOr("setActivity", undefined, view, soundType, platform, readOnly),
  getUpdate: () => hostOr("getUpdate", null),
  onUpdateChanged: (listener) => on<UpdateOffer | null>("desktop.updateChanged", listener),
  openUpdate: () => hostOr("openUpdate", undefined),
  skipUpdate: () => hostOr("skipUpdate", undefined),
  getLastSession: () => hostOr("getLastSession", null),
  restoreLastSession: () => hostOr("restoreLastSession", undefined),
  onEditorUndo: (listener) => on<{ redo: boolean }>("desktop.editorUndo", listener),
  openArchive: () => host("openArchive"),
  selectArchive: (id) => host("selectArchive", id),
  closeArchive: (id) => host("closeArchive", id),
  moveArchiveTab: (id, index) => host("moveArchiveTab", id, index),
  closeOtherArchives: (id) => host("closeOtherArchives", id),
  detachArchiveTab: (id, handoff, drop) => hostOr("detachArchiveTab", "none", id, handoff, ...(drop ? [drop] : [])),
  receivedArchiveTab: (id) => hostOr("receivedArchiveTab", undefined, id),
  onDetachTabRequested: (listener) => on<{ id: string }>("desktop.detachTabRequested", listener),
  onRevealSoundRequested: (listener) => on<{ id: string | null }>("desktop.revealSoundRequested", listener),
  revealArchive: (id) => host("revealArchive", id),
  renameArchiveTab: (id, name) => host("renameArchiveTab", id, name),
  // Sidebar, game info and Alto events
  getArchiveInfo: (id) => hostOr("getArchiveInfo", null, id),
  getGameInfo: (id, soundId) => hostOr("getGameInfo", null, id, soundId),
  getAltoEvents: id => host("getAltoEvents", id),
  getAltoEvent: (id, name, properties, seed) => host("getAltoEvent", id, name, properties, seed),
  prepareAltoEventPreview: (id, name, properties, seed) => host("prepareAltoEventPreview", id, name, properties, seed),
  prepareAltoLivePreview: (id, name, properties, seed) => host("prepareAltoLivePreview", id, name, properties, seed),
  updateAltoLivePreview: (id, token, properties) => host("updateAltoLivePreview", id, token, properties),
  getAltoLivePreview: (id, token) => host("getAltoLivePreview", id, token),
  getSoundEvents: (id, query, limit) => host("getSoundEvents", id, query, limit),
  getSoundEvent: (id, index) => host("getSoundEvent", id, index),
  prepareSoundEventPreview: (id, index, seed) => host("prepareSoundEventPreview", id, index, seed),
  getRecordingUses: (id, soundId) => hostOr("getRecordingUses", { available: false }, id, soundId),
  getAltoPacks: (id) => hostOr("getAltoPacks", null, id),
  getAltoPack: (id, index) => hostOr("getAltoPack", null, id, index),
  getAltoMix: (id) => hostOr("getAltoMix", null, id),
  getAltoMixItem: (id, index) => hostOr("getAltoMixItem", null, id, index),
  getSidebarLayout: () => hostOr("getSidebarLayout", null),
  setSidebarLayout: (layout) => hostOr("setSidebarLayout", undefined, layout),
  onSidebarToggleRequested: (listener) => on("desktop.sidebarToggleRequested", () => listener()),
  setSafeMode: (id, enabled) => host("setSafeMode", id, enabled),
  saveArchive: (id, saveAs = false) => host("saveArchive", id, saveAs),

  // Copy, paste and drag between archives (pysar/ui/views/pasting/)
  onCopySoundsRequested: (listener) => on<{ id: string | null }>("desktop.copySoundsRequested", listener),
  onPasteSoundsRequested: (listener) => on<{ id: string | null }>("desktop.pasteSoundsRequested", listener),
  copySounds: (transfer) => hostOr("copySounds", undefined, transfer),
  getCopiedSounds: () => hostOr("getCopiedSounds", null),
  planPaste: (id, transfer) => host("planPaste", id, transfer),
  pasteSounds: (id, transfer, options, revision, token, sourceRevision) =>
    host("pasteSounds", id, transfer, options, revision, token, sourceRevision),
  onPasteProgress: (listener) => on<PasteProgress>("desktop.pasteProgress", listener),
  getSequenceTracks: (id, soundId) => host("getSequenceTracks", id, soundId),
  moveSoundDrag: (transfer, point) => hostOr("moveSoundDrag", undefined, transfer, point),
  dropSounds: (transfer, point) => hostOr("dropSounds", false, transfer, point),
  onSoundDragOver: (listener) => on<SoundDragOver | null>("desktop.soundDragOver", listener),
  onSoundsDropped: (listener) => on<SoundDrop>("desktop.soundsDropped", listener),
  // Dragging out into a file manager (pysar/ui/app/sound_drags.py, gui_lib/platforms/drag_out.py)
  dragSoundsOut: (archiveId, soundIds, label) => hostOr("dragSoundsOut", false, archiveId, soundIds, label),
  onSoundDragOutMove: (listener) => on<SoundDragPoint | null>("window.dragOutMoved", listener),
  onSoundDragOutEnd: (listener) => on<SoundDragOutEnd>("window.dragOutEnded", listener),
  onExportDropped: (listener) => on<ExportDrop>("desktop.exportDropped", listener),
  finishExportDrop: (token, ok) => hostOr("finishExportDrop", undefined, token, ok),

  // The sound list. soundQuery() turns the search text into the host's SoundQuery.
  getSoundPage: (id, offset, limit, query, types = 7) => host("getSoundPage", id, offset, limit, soundQuery(query, types)),
  getSoundFilters: (id) => hostOr("getSoundFilters", { players: [], banks: [], groups: [] }, id),
  getSoundRow: (id, soundId) => host("getSoundRow", id, soundId),
  onSoundRowsChanged: (listener) => on<{ id: string }>("desktop.soundRowsChanged", listener),

  // Entries
  getStreamDetails: (id, soundId) => host("getStreamDetails", id, soundId),
  editStreamEntry: (id, soundId, patch) => host("editStreamEntry", id, soundId, patch),
  exportStream: (id, soundId) => hostOr("exportStream", null, id, soundId),
  exportOpusStream: (id, soundId) => hostOr("exportOpusStream", null, id, soundId),
  replaceStreamAudio: (id, soundId, revision, codec) => hostOr("replaceStreamAudio", null, id, soundId, revision, codec),
  getWaveDetails: (id, soundId) => host("getWaveDetails", id, soundId),
  editWaveEntry: (id, soundId, patch) => host("editWaveEntry", id, soundId, patch),
  getSoundChanges: (id, soundId) => hostOr("getSoundChanges", null, id, soundId),
  discardSoundChanges: (id, soundId, revision) => host("discardSoundChanges", id, soundId, revision),

  // History and Problems
  getHistory: (id) => hostOr("getHistory", null, id),
  getVersions: (id) => hostOr("getVersions", null, id),
  onVersionsChanged: (listener) => on<{ id: string }>("desktop.versionsChanged", listener),
  restoreVersion: (id, version) => host("restoreVersion", id, version),
  renameVersion: (id, version, name) => host("renameVersion", id, version, name),
  getRecoveries: () => hostOr("getRecoveries", []),
  recover: (id) => host("recover", id),
  discardRecovery: (id) => host("discardRecovery", id),
  getVersionChanges: (id, version) => hostOr("getVersionChanges", null, id, version),
  compareVersions: (id, earlier, later) => host("compareVersions", id, earlier, later),
  getSoundVersions: (id, soundId) => hostOr("getSoundVersions", [], id, soundId),
  revertChange: (id, earlier, later, change) => host("revertChange", id, earlier, later, change),
  getBranches: (id) => hostOr("getBranches", null, id),
  createBranch: (id, name, at) => host("createBranch", id, name, at),
  switchBranch: (id, name) => host("switchBranch", id, name),
  renameBranch: (id, name, newName) => host("renameBranch", id, name, newName),
  deleteBranch: (id, name) => host("deleteBranch", id, name),
  exportPatch: (id) => host("exportPatch", id),
  choosePatch: (id) => host("choosePatch", id),
  applyPatch: (id) => host("applyPatch", id),
  cancelPatch: (id) => host("cancelPatch", id),
  onApplyPatchRequested: (listener) => on<{ id: string | null }>("desktop.applyPatchRequested", listener),
  onExportPatchRequested: (listener) => on<{ id: string | null }>("desktop.exportPatchRequested", listener),
  jumpToHistory: (id, position, revision) => host("jumpToHistory", id, position, ...(revision === undefined ? [] : [revision])),
  getProblems: (id) => hostOr("getProblems", null, id),
  onProblemsChanged: (listener) => on<{ id: string }>("desktop.problemsChanged", listener),

  // Sequences
  getSequenceDetails: (id, soundId) => host("getSequenceDetails", id, soundId),
  getSequenceOverview: (id, soundId, draft) =>
    hostOr("getSequenceOverview", null, id, soundId, ...(draft ? [draft] : [])),
  getSequenceScore: (id, soundId, draft) =>
    hostOr("getSequenceScore", null, id, soundId, ...(draft ? [draft] : [])),
  getSequenceSource: (id, soundId) => host("getSequenceSource", id, soundId),
  validateSequence: (id, soundId, source, focus) => host("validateSequence", id, soundId, source, focus),
  exportSequenceSource: (id, soundId, source, entryLabel) =>
    host("exportSequenceSource", id, soundId, source, ...(entryLabel ? [entryLabel] : [])),
  prepareSequencePreview: (id, soundId, request) => host("prepareSequencePreview", id, soundId, request),
  applySequence: (id, soundId, request) => host("applySequence", id, soundId, request),
  editSequenceEntry: (id, soundId, patch) => host("editSequenceEntry", id, soundId, patch),
  setSequenceDraft: (id, soundId, dirty) => host("setSequenceDraft", id, soundId, dirty),
  sequenceKeyboard: (id, soundId, request) => host("sequenceKeyboard", id, soundId, request),
  // The keyboard plays from Python (pysar/ui/playback/keyboard.py)
  pressKeyboardNote: (id, soundId, note) => host("pressKeyboardNote", id, soundId, note),
  releaseKeyboardNote: (voice) => host("releaseKeyboardNote", voice),
  releaseKeyboardNotes: () => host("releaseKeyboardNotes"),
  stopKeyboardNote: (voice) => host("stopKeyboardNote", voice),
  stopKeyboardNotes: (start) => host("stopKeyboardNotes", ...(start === undefined ? [] : [start])),

  // Banks view. Its keys play through the keyboard's voices.
  getBanks: (id) => hostOr("getBanks", null, id),
  getBank: (id, bankIndex) => hostOr("getBank", null, id, bankIndex),
  pressBankNote: (id, bankIndex, note) => host("pressBankNote", id, bankIndex, note),
  // MIDI input plays the keyboards from Python (pysar/ui/playback/midi_input.py)
  setPlayingTarget: (target, serial) => hostOr("setPlayingTarget", undefined, target, serial),
  getMidiInputs: () => hostOr<MidiInputs>("getMidiInputs", { available: false, devices: [] }),
  onMidiInputsChange: (listener) => on<MidiInputs>("desktop.midiInputs", listener),
  onMidiKeys: (listener) => on<{ keys: number[] }>("desktop.midiKeys", ({ keys }) => listener(keys)),
  exportBank: (id, bankIndex) => host("exportBank", id, bankIndex),
  importSoundFont: (id, bankIndex, paths) => host("importSoundFont", id, bankIndex, ...dropped(paths)),
  exportBankPrograms: (id, bankIndex, programs) => host("exportBankPrograms", id, bankIndex, programs),
  getBankUsage: (id, bankIndex) => hostOr("getBankUsage", null, id, bankIndex),
  editBankRegions: (id, bankIndex, program, revision, edits) => host("editBankRegions", id, bankIndex, program, revision, edits),
  setBankProgram: (id, bankIndex, program, revision, regions, action) => host("setBankProgram", id, bankIndex, program, revision, regions, action),
  moveBankProgram: (id, bankIndex, program, to, revision, copy) => host("moveBankProgram", id, bankIndex, program, to, revision, copy),
  addBankProgram: (id, bankIndex, revision, wave) => host("addBankProgram", id, bankIndex, revision, wave),
  editJAudioInstrument: (id, bankIndex, program, revision, change) => host("editJAudioInstrument", id, bankIndex, program, revision, change),
  snapBankEnvelope: (id, bankIndex, program, regions, envelope) => host("snapBankEnvelope", id, bankIndex, program, regions, envelope),
  getBankWaveChoices: (id, bankIndex) => host("getBankWaveChoices", id, bankIndex),
  setBankRegionsWave: (id, bankIndex, program, revision, regions, wave) => host("setBankRegionsWave", id, bankIndex, program, revision, regions, wave),
  importBankWave: (id, bankIndex, program, revision, regions, paths) => host("importBankWave", id, bankIndex, program, revision, regions, ...dropped(paths)),
  importBankKit: (id, bankIndex, program, revision, startKey, paths) => host("importBankKit", id, bankIndex, program, revision, startKey, ...dropped(paths)),
  importBankPrograms: (id, bankIndex, revision, paths, at) => host("importBankPrograms", id, bankIndex, revision, ...(paths || at !== undefined ? [paths ?? null, at ?? null] : [])),
  copyBankPrograms: (id, bankIndex, programs) => host("copyBankPrograms", id, bankIndex, programs),
  getBankClipboard: () => host("getBankClipboard"),
  pasteBankPrograms: (id, bankIndex, revision, at) => host("pasteBankPrograms", id, bankIndex, revision, at),
  readInstrumentFile: (id, paths) => host("readInstrumentFile", id, ...dropped(paths)),
  importInstrumentPreset: (id, bankIndex, revision, token, preset, at) => host("importInstrumentPreset", id, bankIndex, revision, token, preset, at),

  // Groups and Players views
  getGroups: (id) => hostOr("getGroups", null, id),
  getGroup: (id, groupIndex) => hostOr("getGroup", null, id, groupIndex),
  editGroup: (id, groupIndex, edit) => host("editGroup", id, groupIndex, edit),
  getPlayers: (id) => hostOr("getPlayers", null, id),
  getPlayer: (id, playerIndex) => hostOr("getPlayer", null, id, playerIndex),
  editPlayer: (id, playerIndex, patch, revision) =>
    host("editPlayer", id, playerIndex, patch, ...(revision === undefined ? [] : [revision])),

  // Waves view. Waves play as voices, like the keyboard's.
  getWaves: (id) => hostOr("getWaves", null, id),
  getWave: (id, archiveIndex, waveIndex) => hostOr("getWave", null, id, archiveIndex, waveIndex),
  getWavePreview: (id, archiveIndex, waveIndex) => hostOr("getWavePreview", null, id, archiveIndex, waveIndex),
  playWave: (id, archiveIndex, waveIndex) => hostOr("playWave", null, id, archiveIndex, waveIndex),
  stopWave: (token) => hostOr("stopWave", undefined, ...(token === undefined ? [] : [token])),
  getWavePlayback: () => hostOr("getWavePlayback", null),
  exportWave: (id, archiveIndex, waveIndex) => hostOr("exportWave", false, id, archiveIndex, waveIndex),
  replaceWave: (id, archiveIndex, waveIndex, revision) =>
    hostOr("replaceWave", null, id, archiveIndex, waveIndex, ...(revision === undefined ? [] : [revision])),

  // Playback runs in Python (pysar/ui/playback/previews.py)
  playSound: (id, soundId, position, loop, selection, paused) =>
    host("playSound", id, soundId, position, loop, selection, paused),
  pausePlayback: () => host("pausePlayback"),
  resumePlayback: () => host("resumePlayback"),
  seekPlayback: (position) => host("seekPlayback", position),
  stopPlayback: () => host("stopPlayback"),
  setPlaybackLoop: (enabled) => host("setPlaybackLoop", enabled),
  getPlaybackState: () => host("getPlaybackState"),
  onPlaybackState: (listener) => on<PlaybackState>("desktop.playbackState", listener),
  preparePlayback: (id, soundId) => host("preparePlayback", ...(id ? [id, soundId ?? null] : [])),
  getPreviewOptions: (id, soundId, sequenceDraft) =>
    host("getPreviewOptions", id, soundId, ...(sequenceDraft ? [sequenceDraft] : [])),
  onPreviewOptions: (listener) => on<PreviewOptionsUpdate>("desktop.previewOptions", listener),
  locatePreviewStream: (id, soundId, mode = "file") => host("locatePreviewStream", id, soundId, mode),
  getSoundDuration: (id, soundId) => host("getSoundDuration", id, soundId),
  getKnownSoundDuration: (id, soundId) => hostOr("getKnownSoundDuration", null, id, soundId),
  logPageError: (message) => hostOr("logPageError", undefined, message),

  // Exporting several sounds at once (pysar/ui/archives/sound_export.py)
  getSoundExportChoices: (id, soundIds) => host("getSoundExportChoices", id, soundIds),
  chooseSoundExportFolder: (id) => host("chooseSoundExportFolder", id),
  exportSounds: (id, soundIds, options, folder) => host("exportSounds", id, soundIds, options, folder),
  cancelSoundExport: (token) => hostOr("cancelSoundExport", undefined, token),
  onSoundExportProgress: (listener) => on<SoundExportProgress>("desktop.soundExportProgress", listener),
  revealSoundExport: (token) => host("revealSoundExport", token),
  onExportSoundsRequested: (listener) => on<{ id: string | null }>("desktop.exportSoundsRequested", listener),
};

window.desktop = desktop;
