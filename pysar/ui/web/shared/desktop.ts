import type { AltoEvents, AltoEvent, AltoEventPreview, AltoProperties, AltoLivePreview, AltoLiveStatus, AltoLiveUpdate } from "./altoEvents";
import type { AltoMixDetails, AltoMixList, AltoPackDetails, AltoPackList, AltoUnavailable, RecordingUses, SoundEventDetails, SoundEventList, SoundEventPreview } from "./altoStructure";
import type { SequenceDetails, SequenceError, SequenceSource, SequenceValidation, SequenceApplyRequest, SequenceApplyResult, SequenceEntryPatch, SequenceEditResult, SequenceOverview, SequenceScore, KeyboardRequest, KeyboardResult, KeyboardNoteRequest, KeyboardNoteResult } from "./sequences";
import type { ArchiveChange, ArchiveError, ArchiveState, SoundFilters, SoundPage, SoundRow, StreamDetails, StreamEntryPatch, StreamEditResult, TabDetach, TabDrop, TabHandoff, WaveDetails, WaveEntryPatch, WaveEditResult } from "./archives";
import type { StreamExport, StreamReplaceResult } from "./details";
import type { PlaybackState, PreviewOptions, PreviewOptionsUpdate, PreviewSelection, StreamLocationMode, StreamLocationResult } from "./playback";
import type { Settings } from "./settings";
import type { MidiInputs, PlayingTargetRequest } from "./playing";
import type { DiscardResult, SoundChanges } from "./changes";
import type { PasteOptions, PastePlan, PasteProgress, PasteResult, SequenceTracks, SoundDragOver, SoundDragPoint, SoundDrop, SoundTransfer } from "./pasting";
import type { ArchiveProblems, ArchiveVersion, Branches, EditHistory, HistoryJump, PatchExport, PatchOutcome, PatchPreview, Recovery, SoundVersion, VersionChange } from "./sidebar";
import type { ArchiveInfo, GameInfo } from "./archiveInfo";
import type { ExportDrop, SoundDragOutEnd } from "./dragging";
import type { SoundExportChoices, SoundExportOptions, SoundExportProgress, SoundExportResult } from "./exporting";
import type { SidebarLayoutReport } from "./sidebarLayout";
import type { BankClipboard, BankDetails, BankEnvelope, BankExport, BankImport, BankList, BankNoteRequest, BankProgramAdded, BankProgramsAdded, BankRegion, BankRegionEdit,
  BankRegionsEdited, BankUsage, BankWaveChoices, BankWavePick, InstrumentFile, JAudioInstrumentEdit } from "./banks";
import type { GroupDetails, GroupEdit, GroupEditResult, GroupList } from "./groups";
import type { PlayerDetails, PlayerEditResult, PlayerList, PlayerPatch } from "./players";
import type { ArchiveWave, WaveList, WavePlayback, WavePlaybackState, WavePreview, WaveReplaceResult } from "./waves";

export const TITLEBAR_HEIGHT = 38;
// Where FullscreenWindowControls draws its 14px traffic lights. Matches where gui_lib puts the native ones.
export const MAC_WINDOW_BUTTON_POSITION = { x: 12, y: (TITLEBAR_HEIGHT - 14) / 2 };

export interface WindowState {
  fullscreen: boolean;
  focused: boolean;
  trafficLightGap: number;
}

export interface MenuPosition {
  x: number;
  y: number;
}

/** An item of gui_lib's app menu (window.menu), or a separator.

    The id is the item's path, like "1.2" for the third item of the second item's submenu. */
export type MenuItem = { separator: true } | {
  separator?: undefined;
  id: string;
  title: string;
  enabled: boolean;
  /** Like "Ctrl+Shift+S" */
  shortcut: string | null;
  /** A gui_lib edit role ("undo", "copy", "selectAll" and other execCommand names). In a
      focused text field the page does it itself. Elsewhere the item runs the app's action by id. */
  role?: string;
  items?: MenuItem[];
};

export type CaptionButton = "minimize" | "maximize" | "close";

/** A newer Pysar on GitHub (pysar/ui/app/updates.py) */
export interface UpdateOffer {
  version: string;
  /** The running version */
  current: string;
  /** The release's page */
  url: string;
  /** The start of its release notes, Markdown as written on GitHub */
  notes: string;
}

/** What shows through the page's transparent parts: the window's color ("none") or the desktop ("clear") */
export type Backdrop = "none" | "clear";

/** The window chrome as gui_lib describes it (window.chrome) */
export interface WindowChrome {
  /** gui_lib's platform name: "win32", "macos" or "gtk" */
  platform: string;
  chrome: "custom" | "native";
  /** Linux only. The caption buttons the desktop shows, per side. GNOME shows only close. */
  captionButtons?: { left: CaptionButton[]; right: CaptionButton[] };
  /** Always includes "none" */
  backdrops: Backdrop[];
}

/** window.desktop, implemented in src/desktop.ts.

    Methods reject with a HostError named after the Python exception (like ValueError). A method
    the host lacks rejects with NotAvailableError. The few the page can do without resolve to a
    fallback instead (hostOr in src/desktop.ts). `id` is an archive's id and `soundId` a sound's id in it. */
export interface Desktop {
  platform: string;
  /** Draws the app menu in the page. Resolves once it's closed. */
  showMenu(position: MenuPosition): Promise<void>;
  /** Empty where the system shows the menu itself (the macOS menu bar), or on error */
  getMenu(): Promise<MenuItem[]>;
  runMenuItem(id: string): Promise<void>;
  onMenuChange(listener: () => void): () => void;
  getWindowState(): Promise<WindowState>;
  getWindowChrome(): Promise<WindowChrome>;
  setBackdrop(backdrop: Backdrop): Promise<void>;
  onWindowStateChange(listener: (state: WindowState) => void): () => void;
  closeWindow(): Promise<void>;
  leaveFullScreen(): Promise<void>;
  /** null from a host without settings */
  getSettings(): Promise<Settings | null>;
  setSetting<K extends keyof Settings>(key: K, value: Settings[K]): Promise<void>;
  /** Tells the other windows about a setting while it changes, before it's saved */
  shareSetting<K extends keyof Settings>(key: K, value: Settings[K]): Promise<void>;
  /** Another window changed a setting */
  onSettingChanged(listener: (change: { key: keyof Settings; value: unknown }) => void): () => void;
  /** Opens the settings window or brings it to the front */
  openSettings(): Promise<void>;
  /** "main" for an archives window. Also "main" from a host that can't tell. */
  getWindowRole(): Promise<"main" | "settings">;
  getArchiveState(): Promise<ArchiveState>;
  onArchiveStateChange(listener: (state: ArchiveState) => void): () => void;
  /** Opening, saving or similar failed in the background. Host method calls still reject as usual. */
  onArchiveError(listener: (error: ArchiveError) => void): () => void;
  /** An archive was edited, or an edit was undone or redone.

      Fires after the archive state with the new editRevision. Anything that caches archive
      contents (inspector fields, the sequence editor's baseline) should reload on it. */
  onArchiveChange(listener: (change: ArchiveChange) => void): () => void;
  /** Routes the Edit menu's Undo and Redo to a focused part of the page with its own undo,
      like the sequence editor's score. Pass null when it loses focus. */
  setEditorUndo(state: { undo: boolean; redo: boolean } | null): Promise<void>;
  /** Tell Discord Rich Presence what the window shows. Only kinds go out, no names. */
  setActivity(view: string | null, soundType: string | null, platform: string | null, readOnly: boolean): Promise<void>;
  /** The tabs of the last run, if they weren't restored yet: how many, in how many windows */
  getLastSession(): Promise<{ tabs: number; windows: number } | null>;
  /** Opens the last run's tabs again. The first window's open in this one. */
  restoreLastSession(): Promise<void>;
  /** A newer release to offer, null without one or with update checks off */
  getUpdate(): Promise<UpdateOffer | null>;
  onUpdateChanged(listener: (offer: UpdateOffer | null) => void): () => void;
  /** Opens the offered release's page in the browser */
  openUpdate(): Promise<void>;
  /** Stops offering this release. A newer one is offered again. */
  skipUpdate(): Promise<void>;
  /** Undo or Redo for the part registered with setEditorUndo */
  onEditorUndo(listener: (request: { redo: boolean }) => void): () => void;
  openArchive(): Promise<void>;
  selectArchive(id: string): Promise<void>;
  /** The host asks about unsaved work first. Resolves to whether the archive closed. */
  closeArchive(id: string): Promise<boolean>;
  /** Moves a tab to index. This also sets the order for next and previous tab. */
  moveArchiveTab(id: string, index: number): Promise<void>;
  /** Closes the window's other tabs one by one until the user keeps one open. Resolves to whether all closed. */
  closeOtherArchives(id: string): Promise<boolean>;
  /** Moves a tab out of this window.

      With drop over another window's tab strip the tab joins that window. Otherwise it opens
      in a new window at the drop point, or just below this one. A window's only tab stays and
      resolves to "none". So does a host without detaching. */
  detachArchiveTab(id: string, handoff: TabHandoff, drop?: TabDrop): Promise<TabDetach>;
  /** The page has applied the handoff of a tab that came from another window (ArchiveDocument.handoff) */
  receivedArchiveTab(id: string): Promise<void>;
  /** Window > Move Tab to New Window. The page answers with detachArchiveTab. */
  onDetachTabRequested(listener: (request: { id: string }) => void): () => void;
  /** View > Reveal Selected Sound. id is the active archive's, or null. */
  onRevealSoundRequested(listener: (request: { id: string | null }) => void): () => void;
  /** Shows the archive's file in the file manager. For an archive inside a ROM that's the ROM. */
  revealArchive(id: string): Promise<void>;
  /** Sets a tab's display name, or resets it with null.

      The name is remembered per archive path across launches. The archive's files don't change. */
  renameArchiveTab(id: string, name: string | null): Promise<void>;
  /** The sidebar's Archive Info: file size, wave archives, sound sets, DS memory use.
      Reflects the current state. Ask again after onArchiveChange. null from a host without it. */
  getArchiveInfo(id: string): Promise<ArchiveInfo | null>;
  /** Game-side facts about a sound for the inspectors (stages, BGM layers, music states,
      event names). null from a host without it. */
  getGameInfo(id: string, soundId: number): Promise<GameInfo | null>;
  getAltoEvents(id: string): Promise<AltoEvents>;
  getAltoEvent(id: string, name: string, properties: AltoProperties, seed: number): Promise<AltoEvent>;
  prepareAltoEventPreview(id: string, name: string, properties: AltoProperties, seed: number): Promise<AltoEventPreview>;
  prepareAltoLivePreview(id: string, name: string, properties: AltoProperties, seed: number): Promise<AltoLivePreview>;
  updateAltoLivePreview(id: string, token: string, properties: AltoProperties): Promise<AltoLiveUpdate>;
  getAltoLivePreview(id: string, token: string): Promise<AltoLiveStatus>;
  /** Sound and BGM events whose key, user, group or recordings hold every word of query. At most
      limit rows. */
  getSoundEvents(id: string, query: string, limit: number): Promise<SoundEventList | AltoUnavailable>;
  getSoundEvent(id: string, index: number): Promise<SoundEventDetails | AltoUnavailable | { error: string }>;
  /** Picks a variation of a sound event. Play its token as selection.eventPreview with sound id -1. */
  prepareSoundEventPreview(id: string, index: number, seed: number): Promise<SoundEventPreview>;
  /** The events and BGM events that can play a recording */
  getRecordingUses(id: string, soundId: number): Promise<RecordingUses>;
  /** The Groups view of an Alto collection. null outside a game dump or from a host without it. */
  getAltoPacks(id: string): Promise<AltoPackList | null>;
  getAltoPack(id: string, index: number): Promise<AltoPackDetails | null>;
  /** The Players view of an Alto collection. null outside a game dump or from a host without it. */
  getAltoMix(id: string): Promise<AltoMixList | null>;
  getAltoMixItem(id: string, index: number): Promise<AltoMixDetails | null>;
  /** The window's sidebar layout, else the one saved last by any window.

      null when there is none or the host lacks layouts. The page then uses
      src/sidebar/sidebarState.ts' defaults. */
  getSidebarLayout(): Promise<unknown>;
  /** Saves the window's layout for new windows. The host also uses it to label View > Show/Hide Sidebar. */
  setSidebarLayout(layout: SidebarLayoutReport): Promise<void>;
  /** View > Show/Hide Sidebar. The page toggles it. */
  onSidebarToggleRequested(listener: () => void): () => void;
  /** Turning safe mode off asks the user in a native dialog. Resolves to whether it's now as requested. */
  setSafeMode(id: string, enabled: boolean): Promise<boolean>;
  /** One page of the sound list.

      @param query The search field's text: chips (players, banks, groups, ids) then words.
        See src/sounds/soundSearch.ts.
      @param types Bit mask. Kinds: SEQ=1, WAVE=2, STRM=4 (default 7, all). State bits keep
        only sounds with any of them: loops=8, holds=16, edited=32, missing=64, empty=128. */
  getSoundPage(id: string, offset: number, limit: number, query: string, types?: number): Promise<SoundPage | null>;
  /** The names search chips can use, for suggestions. Empty lists from a host without it. */
  getSoundFilters(id: string): Promise<SoundFilters>;
  /** A single list row in its current state, for refreshing one sound after an edit */
  getSoundRow(id: string, soundId: number): Promise<SoundRow | null>;
  /** The host learned more about an archive's rows (SoundRow.empty, say). Fetch them again. */
  onSoundRowsChanged(listener: (change: { id: string }) => void): () => void;
  getStreamDetails(id: string, soundId: number): Promise<StreamDetails | null>;
  editStreamEntry(id: string, soundId: number, patch: StreamEntryPatch): Promise<StreamEditResult | null>;
  /** Saves a stream as WAV with its loop, or as the platform's stream file, where the user picks.
      null from a host without it. */
  exportStream(id: string, soundId: number): Promise<StreamExport | null>;
  /** Encodes an Alto recording into a separate Opus BWAV, keeping its loop */
  exportOpusStream(id: string, soundId: number): Promise<StreamExport | null>;
  /** Replaces an Alto recording with a WAV or BWAV the user picks, encoded like the old one. codec is a
      RecordingInfo.codecs value, null to keep the recording's. null from a host without it. */
  replaceStreamAudio(id: string, soundId: number, revision: number, codec: number | null): Promise<StreamReplaceResult | null>;
  getWaveDetails(id: string, soundId: number): Promise<WaveDetails | null>;
  editWaveEntry(id: string, soundId: number, patch: WaveEntryPatch): Promise<WaveEditResult | null>;
  /** What changed in a sound since the last save, for Discard changes. null where the host can't tell. */
  getSoundChanges(id: string, soundId: number): Promise<SoundChanges | null>;
  /** Reverts a sound to its last saved state as one undoable edit.

      revision is the editRevision the changes were fetched at. The host refuses if the archive changed since. */
  discardSoundChanges(id: string, soundId: number, revision: number): Promise<DiscardResult | null>;
  /** The sidebar's History: edits oldest first, the current and saved positions, and sounds
      changed since the save. null where the host can't list them. */
  getHistory(id: string): Promise<EditHistory | null>;
  /** The archive file's versions, the newest first. null while they're not known yet. */
  getVersions(id: string): Promise<ArchiveVersion[] | null>;
  onVersionsChanged(listener: (change: { id: string }) => void): () => void;
  /** Opens a version in place of the archive's tab as unsaved work. The host asks first when the tab has unsaved
      changes. Resolves to whether it opened. */
  restoreVersion(id: string, version: string): Promise<boolean>;
  /** Names a version. null or a blank name takes the name away. */
  renameVersion(id: string, version: string, name: string | null): Promise<void>;
  getRecoveries(): Promise<Recovery[]>;
  /** Opens recovered unsaved work in a tab. Resolves to whether it opened. */
  recover(id: string): Promise<boolean>;
  discardRecovery(id: string): Promise<void>;
  /** What a version changed compared with the one before it. null for the original. */
  getVersionChanges(id: string, version: string): Promise<VersionChange[] | null>;
  /** What changed from one version to another. A later of null is the archive as it is, unsaved work too. */
  compareVersions(id: string, earlier: string, later: string | null): Promise<VersionChange[]>;
  /** The saved versions that changed a sound, the newest first, back to the one that added it */
  getSoundVersions(id: string, soundId: number): Promise<SoundVersion[]>;
  /** Undoes one change a saved version made (one of compareVersions(id, earlier, later)) as a new edit */
  revertChange(id: string, earlier: string, later: string, change: VersionChange): Promise<PatchOutcome[]>;
  /** null while the versions aren't known yet */
  getBranches(id: string): Promise<Branches | null>;
  /** Makes a branch at a version, null for the current branch's newest, and switches to it. The host asks about
      unsaved changes when the file has to switch. Resolves to whether it was made. */
  createBranch(id: string, name: string, at: string | null): Promise<boolean>;
  /** Writes a branch's newest version to the file and opens it in the tab. The host asks about unsaved changes
      first. Resolves to whether it switched. The tab's archive gets a new id. */
  switchBranch(id: string, name: string): Promise<boolean>;
  renameBranch(id: string, name: string, newName: string): Promise<void>;
  /** The host asks first. Resolves to whether it was deleted. */
  deleteBranch(id: string, name: string): Promise<boolean>;
  /** Asks where to save the archive's changes since its original as a patch. null if the user cancels. */
  exportPatch(id: string): Promise<PatchExport | null>;
  /** Asks for a patch and checks what of it applies to the archive. null if the user cancels. */
  choosePatch(id: string): Promise<PatchPreview | null>;
  /** Applies the patch choosePatch checked as one undoable edit */
  applyPatch(id: string): Promise<PatchOutcome[]>;
  cancelPatch(id: string): Promise<void>;
  /** File > Apply patch… and Export patch… for id, the active archive */
  onApplyPatchRequested(listener: (request: { id: string | null }) => void): () => void;
  onExportPatchRequested(listener: (request: { id: string | null }) => void): () => void;
  /** Undoes or redoes until position edits are applied (HistoryStep.index, 0 for none).

      Counts as one undo or redo for onArchiveChange. It always moves the archive's history,
      even while setEditorUndo is active. With revision the host refuses if the archive changed since. */
  jumpToHistory(id: string, position: number, revision?: number): Promise<HistoryJump>;
  /** The sidebar's Problems, as far as the host knows yet. Asking starts the remaining checks.
      null where the host can't tell. */
  getProblems(id: string): Promise<ArchiveProblems | null>;
  /** The host rechecked an archive. getProblems has the new result. */
  onProblemsChanged(listener: (change: { id: string }) => void): () => void;
  getSequenceDetails(id: string, soundId: number): Promise<SequenceDetails | null>;
  /** What a sequence plays over time, for the inspector's overview.

      With draft it's the editor's MML, played from its focusLabel or else its entryLabel.
      Cached per archive state. Ask again after onArchiveChange. Only the latest request is
      answered: an earlier one resolves to null. So do a gone archive or sound and a host without overviews. */
  getSequenceOverview(id: string, soundId: number, draft?: SequenceApplyRequest): Promise<SequenceOverview | { error: string } | null>;
  /** Every note of one pass with the MML line that played it, for the editor's lanes.

      Lines refer to getSequenceSource's source, or to draft.source with draft. Same pass and
      null rules as getSequenceOverview. A draft error starts with its line ("Line 3: …"). */
  getSequenceScore(id: string, soundId: number, draft?: SequenceApplyRequest): Promise<SequenceScore | { error: string } | null>;
  /** The sequence's MML, or why the editor can't open it */
  getSequenceSource(id: string, soundId: number): Promise<SequenceSource | SequenceError | null>;
  /** focus is the label the cursor is in, like "SEQ::_local". The result says what runs from it. */
  validateSequence(id: string, soundId: number, source: string, focus?: string): Promise<SequenceValidation | null>;
  /** Saves the MML, or MIDI, or the platform's sequence file, by the extension the user picks.

      MIDI plays from entryLabel, else from the sound's start. Resolves to whether it was saved. */
  exportSequenceSource(id: string, soundId: number, source: string, entryLabel?: string): Promise<boolean>;
  prepareSequencePreview(id: string, soundId: number, request: SequenceApplyRequest): Promise<{ token: string } | { error: string } | null>;
  applySequence(id: string, soundId: number, request: SequenceApplyRequest): Promise<SequenceApplyResult | null>;
  editSequenceEntry(id: string, soundId: number, patch: SequenceEntryPatch): Promise<SequenceEditResult | null>;
  setSequenceDraft(id: string, soundId: number, dirty: boolean): Promise<void>;
  /** The banks and programs a label's keyboard plays */
  sequenceKeyboard(id: string, soundId: number, request: KeyboardRequest): Promise<KeyboardResult | null>;
  /** Plays a note from soundId's banks until releaseKeyboardNote */
  pressKeyboardNote(id: string, soundId: number, note: KeyboardNoteRequest): Promise<KeyboardNoteResult | null>;
  releaseKeyboardNote(voice: string): Promise<void>;
  releaseKeyboardNotes(): Promise<void>;
  /** Silences a note with a short fade, held or releasing. A press still in flight then plays nothing. */
  stopKeyboardNote(voice: string): Promise<void>;
  /** Silences all notes, or those whose voice starts with start. Includes presses in flight. */
  stopKeyboardNotes(start?: string): Promise<void>;
  /** The Banks view's list. Reflects the current state. Ask again after onArchiveChange.
      null from a host without it. */
  getBanks(id: string): Promise<BankList | null>;
  /** A bank by BankRow.index: programs, regions, waves and the sounds using it. null from a host without it. */
  getBank(id: string, bankIndex: number): Promise<BankDetails | null>;
  /** Plays a note of a bank's program until releaseKeyboardNote */
  pressBankNote(id: string, bankIndex: number, note: BankNoteRequest): Promise<KeyboardNoteResult | null>;
  /** MIDI input plays target's program until it's replaced or null. serial orders the page's calls.
      Input starts with the first target. */
  setPlayingTarget(target: PlayingTargetRequest | null, serial: number): Promise<void>;
  /** The MIDI input devices. Starts listening to them. */
  getMidiInputs(): Promise<MidiInputs>;
  onMidiInputsChange(listener: (inputs: MidiInputs) => void): () => void;
  /** The keys MIDI input holds in this window's target, sustained ones included */
  onMidiKeys(listener: (keys: number[]) => void): () => void;
  /** Saves a bank as DLS, SF2 or the platform's bank file, by the extension picked. null if cancelled. */
  exportBank(id: string, bankIndex: number): Promise<BankExport | null>;
  /** Replaces a bank's instruments with a DLS or SF2 file, as one undoable edit. Asks for the file
      unless paths (dropped files) has it. null if cancelled. */
  importSoundFont(id: string, bankIndex: number, paths?: string[]): Promise<BankImport | null>;
  /** Saves programs of a bank as DLS, SF2 or the platform's bank file, by the extension picked. null if cancelled. */
  exportBankPrograms(id: string, bankIndex: number, programs: number[]): Promise<BankExport | null>;
  /** Which keys of which programs the bank's sequences play. Can take a while for big archives. */
  getBankUsage(id: string, bankIndex: number): Promise<BankUsage | null>;
  /** Changes settings of a program's regions as one edit. revision is the details' editRevision. */
  editBankRegions(id: string, bankIndex: number, program: number, revision: number, edits: BankRegionEdit[]): Promise<BankRegionsEdited>;
  /** Replaces a program's regions as one edit, or clears the program for null. action names the
      edit in the history, like "Split a region". */
  setBankProgram(id: string, bankIndex: number, program: number, revision: number, regions: BankRegion[] | null, action: string): Promise<BankRegionsEdited>;
  /** Moves a program to an empty number as one edit, or copies it there if copy is set. */
  moveBankProgram(id: string, bankIndex: number, program: number, to: number, revision: number, copy: boolean): Promise<BankRegionsEdited>;
  /** Adds a program playing a bank wave on all keys at the lowest free number, as one edit. */
  addBankProgram(id: string, bankIndex: number, revision: number, wave: number): Promise<BankProgramAdded>;
  /** Changes a JAudio program's envelope, oscillators or effects, or a drum key's effects, as one edit */
  editJAudioInstrument(id: string, bankIndex: number, program: number, revision: number, change: JAudioInstrumentEdit): Promise<BankRegionsEdited>;
  /** The envelope a JAudio program's regions read as once they store envelope. regions null for the whole program. */
  snapBankEnvelope(id: string, bankIndex: number, program: number, regions: number[] | null, envelope: BankEnvelope): Promise<{ envelope: BankEnvelope }>;
  /** Every wave of the bank's wave archives it could play */
  getBankWaveChoices(id: string, bankIndex: number): Promise<BankWaveChoices>;
  /** Makes regions of a program play a wave, numbering it in the bank first if needed, as one edit */
  setBankRegionsWave(id: string, bankIndex: number, program: number, revision: number, regions: number[], wave: BankWavePick): Promise<BankRegionsEdited>;
  /** Adds a WAV file to the bank's wave archive and makes regions of a program play it, as one edit.
      Asks for the file unless paths (dropped files) has it. null when cancelled. */
  importBankWave(id: string, bankIndex: number, program: number, revision: number, regions: number[], paths?: string[]): Promise<BankRegionsEdited | null>;
  /** Adds a one-key region per WAV file from startKey on, like a drum kit, to a program or (program null) to a new one.
      Asks for the files unless paths (dropped files) has them. null when cancelled. */
  importBankKit(id: string, bankIndex: number, program: number | null, revision: number, startKey: number, paths?: string[]): Promise<BankProgramsAdded | null>;
  /** Adds a program per WAV file at the lowest free numbers, from at on if given.
      Asks for the files unless paths (dropped files) has them. null when cancelled. */
  importBankPrograms(id: string, bankIndex: number, revision: number, paths?: string[], at?: number): Promise<BankProgramsAdded | null>;
  /** Copies programs with their waves to the app-wide program clipboard */
  copyBankPrograms(id: string, bankIndex: number, programs: number[]): Promise<BankClipboard | { error: string }>;
  /** What the program clipboard holds, null when empty */
  getBankClipboard(): Promise<BankClipboard | null>;
  /** Pastes the clipboard's programs from at on (null: the lowest free numbers), their waves added to the bank's wave archive, as one edit */
  pasteBankPrograms(id: string, bankIndex: number, revision: number, at: number | null): Promise<BankProgramsAdded>;
  /** Lists the presets of a DLS file or SoundFont. Asks for it unless paths (a dropped file) has it. null when cancelled. */
  readInstrumentFile(id: string, paths?: string[]): Promise<InstrumentFile | null>;
  /** Imports one preset of a file readInstrumentFile read as a program at at (null: the lowest free number), as one edit */
  importInstrumentPreset(id: string, bankIndex: number, revision: number, token: string, preset: number, at: number | null): Promise<BankProgramsAdded>;
  /** The Groups view's list. Reflects the current state. Ask again after onArchiveChange.
      null from a host without it. */
  getGroups(id: string): Promise<GroupList | null>;
  /** A group by GroupRow.index: files, load flags where the format has them, sounds, and DS memory use */
  getGroup(id: string, groupIndex: number): Promise<GroupDetails | null>;
  /** Applies one undoable group edit (rename, remove a file, change what it loads).

      The result is a refusal with a reason when safe mode protects the group, or the archive
      changed since edit.revision. */
  editGroup(id: string, groupIndex: number, edit: GroupEdit): Promise<GroupEditResult>;
  /** The Players view's list. null from a host without it. */
  getPlayers(id: string): Promise<PlayerList | null>;
  /** A player by PlayerRow.index: settings, sounds, and what they need that it lacks (heap,
      DS channels). Slow for players with many sounds. */
  getPlayer(id: string, playerIndex: number): Promise<PlayerDetails | null>;
  /** Applies all of patch as one undoable edit, validated like saving.

      The result is a refusal with a reason when safe mode protects the setting (game player
      names), or the archive changed since revision. */
  editPlayer(id: string, playerIndex: number, patch: PlayerPatch, revision?: number): Promise<PlayerEditResult>;
  /** The Waves view's list, read from the wave archive headers. Cached per archive state. Ask
      again after onArchiveChange. null from a host without it. */
  getWaves(id: string): Promise<WaveList | null>;
  /** A wave by WaveRow.archive and WaveRow.index. null for a missing wave or a host without it. */
  getWave(id: string, archiveIndex: number, waveIndex: number): Promise<ArchiveWave | null>;
  /** A wave's header fields and peaks, reading only that wave. null if the archive doesn't have it. */
  getWavePreview(id: string, archiveIndex: number, waveIndex: number): Promise<WavePreview | null>;
  /** Plays one wave, replacing any wave already playing. Looping waves loop until stopped or WavePlayback.limit. */
  playWave(id: string, archiveIndex: number, waveIndex: number): Promise<WavePlayback | { error: string } | null>;
  /** Stops the wave of token, or any wave, with a short fade */
  stopWave(token?: string): Promise<void>;
  /** The last wave played and whether it's still playing. Poll while one plays. */
  getWavePlayback(): Promise<WavePlaybackState | null>;
  /** Saves a wave as WAV with its loop, or as the platform's wave file. Resolves to whether it was saved. */
  exportWave(id: string, archiveIndex: number, waveIndex: number): Promise<boolean>;
  /** Replaces a wave with a WAV or platform wave file the user picks, as one undoable edit.

      The audio is encoded like the original. It keeps the file's loop, or the host asks about
      one if the wave loops. Refused if the archive changed since revision (WaveList.editRevision).
      null from a host without it. */
  replaceWave(id: string, archiveIndex: number, waveIndex: number, revision?: number): Promise<WaveReplaceResult | null>;
  saveArchive(id: string, saveAs?: boolean): Promise<boolean>;
  /** Edit > Copy outside a text field. The page calls copySounds with the selection. id is the active archive's. */
  onCopySoundsRequested(listener: (request: { id: string | null }) => void): () => void;
  /** Edit > Paste outside a text field. The page plans a paste of getCopiedSounds() into id, the active archive. */
  onPasteSoundsRequested(listener: (request: { id: string | null }) => void): () => void;
  /** Replaces the app-wide sound clipboard, shared by all windows */
  copySounds(transfer: SoundTransfer): Promise<void>;
  /** null if nothing was copied or its archive has closed */
  getCopiedSounds(): Promise<SoundTransfer | null>;
  /** What a paste would do, for the paste sheet */
  planPaste(id: string, transfer: SoundTransfer): Promise<PastePlan | { error: string }>;
  /** Pastes as one undoable edit and selects the result.

      Refused if the archive changed since revision (PastePlan.editRevision) or the source
      changed since sourceRevision. Progress arrives on onPasteProgress for token. */
  pasteSounds(id: string, transfer: SoundTransfer, options: PasteOptions, revision: number, token: string, sourceRevision: number): Promise<PasteResult>;
  onPasteProgress(listener: (progress: PasteProgress) => void): () => void;
  /** A sequence's tracks and loop, for laying out the stream a paste turns it into.
      Cached per archive state (SequenceTracks.revision). */
  getSequenceTracks(id: string, soundId: number): Promise<SequenceTracks | { error: string }>;
  /** Reports a sound drag outside this window. The host forwards it to the window under the
      pointer (onSoundDragOver). Pass point null when the drag ends. */
  moveSoundDrag(transfer: SoundTransfer, point: SoundDragPoint | null): Promise<void>;
  /** Drops sounds outside this window. Another Pysar window under the point comes to the front
      and gets onSoundsDropped. Resolves to whether one did. */
  dropSounds(transfer: SoundTransfer, point: SoundDragPoint): Promise<boolean>;
  /** A drag from another window is over this one, or left it (null) */
  onSoundDragOver(listener: (over: SoundDragOver | null) => void): () => void;
  /** Sounds dragged from another window were dropped on this one */
  onSoundsDropped(listener: (drop: SoundDrop) => void): () => void;
  /** Hands a sound drag that left the window to the system, for a file manager to take.
      Resolves to whether the system drag began. Its moves and end then come from
      onSoundDragOutMove and onSoundDragOutEnd. */
  dragSoundsOut(archiveId: string, soundIds: number[], label: string): Promise<boolean>;
  /** Where the system drag is, in this page's CSS px. null while the system can't say. */
  onSoundDragOutMove(listener: (point: SoundDragPoint | null) => void): () => void;
  onSoundDragOutEnd(listener: (end: SoundDragOutEnd) => void): () => void;
  /** Sounds dropped on a folder. The window comes to the front. Answer with finishExportDrop. */
  onExportDropped(listener: (drop: ExportDrop) => void): () => void;
  /** Whether the dropped sounds were written. The Finder hears back, and a cancel leaves nothing behind. */
  finishExportDrop(token: string, ok: boolean): Promise<void>;
  /** Plays a sound from position, or cues it there with paused.
      Resolves to the revision of the onPlaybackState updates for this play. */
  playSound(id: string, soundId: number, position: number, loop: boolean, selection: PreviewSelection, paused: boolean): Promise<{ revision: number } | null>;
  pausePlayback(): Promise<void>;
  resumePlayback(): Promise<void>;
  /** Restarts from position. Stays paused if it was paused or had ended. */
  seekPlayback(position: number): Promise<{ revision: number } | null>;
  stopPlayback(): Promise<void>;
  setPlaybackLoop(enabled: boolean): Promise<void>;
  getPlaybackState(): Promise<PlaybackState | null>;
  onPlaybackState(listener: (state: PlaybackState) => void): () => void;
  /** Opens the output device early, and with a sound has the host read it ahead of the play click */
  preparePlayback(id?: string, soundId?: number): Promise<void>;
  /** The tracks and variations a sound can play, or those of a sequence editor draft by its token */
  getPreviewOptions(id: string, soundId: number, sequenceDraft?: string): Promise<PreviewOptions | null>;
  onPreviewOptions(listener: (update: PreviewOptionsUpdate) => void): () => void;
  locatePreviewStream(id: string, soundId: number | null, mode?: StreamLocationMode): Promise<StreamLocationResult>;
  getSoundDuration(id: string, soundId: number): Promise<number | null>;
  /** A duration the host already knows, else null. Never times the sound, unlike getSoundDuration(). */
  getKnownSoundDuration(id: string, soundId: number): Promise<number | null>;
  /** Writes a page error to Pysar's log file */
  logPageError(message: string): Promise<void>;
  /** What the sounds can export to, for the export sheet. Sounds the archive no longer has are left out. */
  getSoundExportChoices(id: string, soundIds: number[]): Promise<SoundExportChoices>;
  /** Asks for a folder to export to. null if the user cancels. */
  chooseSoundExportFolder(id: string): Promise<string | null>;
  /** Exports the sounds as options chose and resolves once done, failed or cancelled.

      With folder null the host asks for one first and resolves to null if the user cancels.
      Progress arrives on onSoundExportProgress for options.token. */
  exportSounds(id: string, soundIds: number[], options: SoundExportOptions, folder: string | null): Promise<SoundExportResult | null>;
  cancelSoundExport(token: string): Promise<void>;
  onSoundExportProgress(listener: (progress: SoundExportProgress) => void): () => void;
  /** Shows what a finished export wrote in the file manager */
  revealSoundExport(token: string): Promise<void>;
  /** File > Export sounds… for id, the active archive. The page exports the list's selection. */
  onExportSoundsRequested(listener: (request: { id: string | null }) => void): () => void;
}
