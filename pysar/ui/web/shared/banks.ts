// The Banks view's data (src/views/BanksView.tsx, pysar/ui/views/banks_view.py). A bank's
// programs are the instruments sequences select by program number. Each program's regions map
// key and velocity ranges to one of the bank's waves.

/** A wave archive a bank plays from.

    index is null for the raw wave data the oldest Wii banks carry. name may be made up. own
    means the bank file carries its own wave archive (Wii). */
export interface BankWaveArchive { index: number | null; name: string; own: boolean }

/** A bank as the view lists it */
export interface BankRow {
  /** The host's key for the bank */
  index: number;
  /** Made up when named is false. The sound list's bank: chip can't find those. */
  name: string;
  named: boolean;
  /** Programs that play something. null when the file can't be read (see error). */
  programs: number | null;
  waveArchives: BankWaveArchive[];
  /** Sounds that use the bank */
  sounds: number;
  error: string | null;
}

/** An archive's banks at editRevision */
export interface BankList {
  editRevision: number;
  /** The console, like "DS", "Wii", "3DS", "Wii U" or "Switch" */
  platform: string;
  banks: BankRow[];
}

/** pysar_core's ProgramKind.

    The DS stores single, psg, noise, direct pcm, null, drum set or key split. Other platforms
    store single, key regions (drum set and key split aren't distinguished) or velocity split. */
export type ProgramKind = "single" | "psg" | "noise" | "direct pcm" | "null" | "drum set" | "key split" | "key regions" | "velocity split";

/** Each 0-127, higher is faster (src/sounds/envelope.ts) */
export interface BankEnvelope { attack: number; hold: number; decay: number; sustain: number; release: number }

/** A key and velocity range of a program and the wave it plays */
export interface BankRegion {
  /** Inclusive [low, high], 0-127, for keys and velocities */
  keys: [number, number];
  velocities: [number, number];
  /** Index into BankDetails.waves */
  wave: number;
  /** The key that plays the wave at its recorded pitch */
  rootKey: number;
  /** A pitch multiplier, 1 for none */
  tune: number;
  /** 0-127. 127 is full volume and 64 is pan center. */
  volume: number;
  pan: number;
  envelope: BankEnvelope;
  /** Plays to the wave's end regardless of note length */
  ignoresNoteOff: boolean;
  /** Notes in the same group cut each other off. 0 for none. */
  alternateAssign: number;
  /** DSP resampling: 0 polyphase, 1 linear, 2 none (DS) */
  interpolation: number;
  /** How far back the region is heard with surround sound: 0 front, 127 back */
  surroundPan: number;
  /** JAudio: the envelope is a table the settings only approximate. Edits other than the release replace it. */
  envelopeTable?: boolean;
  /** JAudio drum keys: the effects of the region's key */
  effects?: JAudioEffect[];
}

/** A program that plays something. JAudio programs keep their own stores and carry jaudio. */
export interface BankProgram { number: number; kind: ProgramKind | null; regions: BankRegion[]; stores?: BankStores; jaudio?: JAudioInstrument }

/** A point of a JAudio oscillator table, as the bank stores it.

    mode is the curve towards value: 0 linear, 1 square, 2 square root, 3 sample cell. An end
    point's mode is 13 to loop back to point value, 14 to hold or 15 to stop. time is in ticks of
    the oscillator clock, 600 a second at rate 1, 0-32767. value is -32768-32767, 32768 for a
    level of 1. */
export interface JAudioPoint { mode: number; time: number; value: number }

/** A table and the point it ends with */
export interface JAudioTable { points: JAudioPoint[]; end: JAudioPoint }

/** Targets of JAudio oscillators and effects: 0 volume, 1 pitch, 2 pan, 3 effect mix, 4 Dolby,
    5 vibrato depth and 6 tremolo depth */
export type JAudioTarget = number;

/** An oscillator of a JAudio instrument. Its level is the table's times width plus vertex.

    attack plays from the note's start. null holds level 1. release plays from the note's end
    unless releaseContinues, when attack goes on. null cuts the note off. */
export interface JAudioOscillator {
  target: JAudioTarget;
  /** The table's speed, 1 for 600 ticks a second */
  rate: number;
  width: number;
  vertex: number;
  attack: JAudioTable | null;
  release: JAudioTable | null;
  releaseContinues: boolean;
}

/** A JAudio instrument effect.

    random multiplies the target by a value from base - range to base + range on each note. A
    pan moves by that minus 0.5. sense scales the target by the note's velocity (source 1) or key
    (2): start at 0, end at 127. With a pivot other than 0 or 127 it's 1 at the pivot. */
export type JAudioEffect = { kind: "random"; target: JAudioTarget; base: number; range: number }
  | { kind: "sense"; target: JAudioTarget; source: number; pivot: number; start: number; end: number };

/** A JAudio program's oscillators and effects. A drum set's are its keys' effects on BankRegion.effects. */
export interface JAudioInstrument {
  oscillators: JAudioOscillator[];
  effects: JAudioEffect[];
  /** Most oscillators, random and sense effects the program keeps. null for no limit.
      optionalTables: oscillators may go without an attack or release table (version 0 banks). */
  limits: { oscillators: number; random: number | null; sense: number | null; optionalTables: boolean };
  /** Why one envelope plays on all regions, or one pan and release on a drum key's velocities */
  hint: string;
}

/** desktop.editJAudioInstrument's change. Settings left out stay. A drum set changes the effects
    of the keys of regions (indexes into BankProgram.regions). envelope replaces an instrument's
    volume oscillator. Oscillators without it set the envelope they read as. */
export interface JAudioInstrumentEdit { envelope?: BankEnvelope; oscillators?: JAudioOscillator[]; effects?: JAudioEffect[]; regions?: number[] }

/** A wave from a wave archive, or on the DS a PSG square (duty 0-7) or noise.
    error says why the wave's format isn't known. */
export interface BankWave {
  number: number;
  kind: "wave" | "psg" | "noise";
  duty: number | null;
  waveArchive: BankWaveArchive | null;
  index: number | null;
  sampleRate: number | null;
  sampleCount: number | null;
  channels: number | null;
  loops: boolean | null;
  error: string | null;
}

/** A sequence that uses the bank. slot is its first bank slot holding this bank. */
export interface BankSound { soundId: number; name: string; soundType: string; slot: number }

export interface BankDetails {
  index: number;
  name: string;
  named: boolean;
  platform: string;
  editRevision: number;
  waveArchives: BankWaveArchive[];
  programs: BankProgram[];
  /** Indexed by BankRegion.wave */
  waves: BankWave[];
  /** At most 1000. soundCount is the total. */
  sounds: BankSound[];
  soundCount: number;
  /** Why its programs can't be read */
  error: string | null;
  /** The platform's bank file extension, also offered on export. null if the bank has no file. */
  fileExtension: string | null;
  /** Whether the bank file is in the archive. Importing DLS or SF2 needs that. */
  canImport: boolean;
  /** Which region settings the platform's banks keep */
  stores: BankStores;
  /** Why the regions can't be changed, null if they can (desktop.editBankRegions) */
  editProblem: string | null;
  /** JAudio: the program numbers instruments and drum sets may have, inclusive */
  programNumbers?: { instruments: [number, number]; drumSets: [number, number] };
  /** Indexes of the other banks that play the same file. Editing one changes them too. */
  sharesFileWith: number[];
}

/** Region settings a platform's banks keep beside the wave. The DS keeps no hold, volume, tune
    or velocities. Only 3DS, Wii U and Switch banks keep the interpolation and surround pan.

    JAudio programs keep their own (BankProgram.stores): no root key or play-out, an envelope per
    instrument, and a pan and release per drum key. Those fields are left out for other platforms,
    which keep them all per region. */
export interface BankStores {
  hold: boolean; volume: boolean; tune: boolean; velocities: boolean; alternateAssign: boolean; interpolation: boolean; surroundPan: boolean;
  pan?: boolean; rootKey?: boolean; playsToEnd?: boolean;
  /** false when a region that plays to the end keeps no release, like on the DS */
  releaseToEnd?: boolean;
  /** Where the envelope is kept: per region, once for the program, only a release, or not at all */
  envelope?: "region" | "program" | "release" | "none";
}

/** New settings for one region of a program. region indexes BankProgram.regions. Settings left
    out stay as they are. */
export interface BankRegionEdit {
  region: number;
  rootKey?: number;
  tune?: number;
  volume?: number;
  pan?: number;
  envelope?: Partial<BankEnvelope>;
  ignoresNoteOff?: boolean;
  alternateAssign?: number;
  interpolation?: number;
  surroundPan?: number;
  /** JAudio drum keys: the key's effects, for all its velocities */
  effects?: JAudioEffect[];
}

/** desktop.editBankRegions's result. notes say what the bank stores differently from the edit asked
    for, like a DS key split past 8 ranges stored as a drum set. protected marks a safe mode refusal. */
export type BankRegionsEdited = { changed: boolean; dirty: boolean; editRevision: number; notes?: string[] }
  | { error: string; protected?: boolean };

/** desktop.addBankProgram's result: the edit fields and the new program's number, or an error */
export type BankProgramAdded = { changed: boolean; dirty: boolean; editRevision: number; number: number } | { error: string; protected?: boolean };

/** A wave a bank can play: one of its wave archives' waves, or on the DS a PSG square or the noise.

    number is its bank wave number (BankRegion.wave), null while the bank doesn't number it yet:
    3DS, Wii U and Switch banks list the waves they play and a DS bank holds four wave archives.
    Choosing it numbers it (desktop.setBankRegionsWave). */
export interface BankWaveChoice {
  number: number | null;
  kind: "wave" | "psg" | "noise";
  duty: number | null;
  waveArchive: BankWaveArchive | null;
  index: number | null;
  sampleRate: number | null;
  sampleCount: number | null;
  channels: number | null;
  loops: boolean | null;
  error: string | null;
}

/** desktop.getBankWaveChoices's answer: the waves of the bank's wave archives, by archive then index */
export interface BankWaveChoices { editRevision: number; waves: BankWaveChoice[] }

/** A wave to play, by its wave archive (index null for the bank file's own) and its index there.
    PSG squares and the noise are picked by number, which they always have. */
export type BankWavePick = { number: number } | { waveArchive: number | null; index: number };

/** Result of an edit that adds programs: the edit fields and the new programs' numbers, or an
    error. notes say what plays differently, like settings the bank can't store. null when a
    file dialog was cancelled. */
export type BankProgramsAdded = { changed: boolean; dirty: boolean; editRevision: number; numbers: number[]; notes: string[] }
  | { error: string; protected?: boolean };

/** What the app-wide program clipboard holds (desktop.getBankClipboard) */
export interface BankClipboard {
  /** Program numbers as copied */
  programs: number[];
  /** Like BANK_SE of New Super Mario Bros. Wii */
  source: string;
  platform: string;
}

/** A preset of a DLS file or SoundFont, to import as one program */
export interface InstrumentPreset { index: number; name: string; bank: number; program: number; regions: number }

/** desktop.readInstrumentFile's answer: the file's presets, under token for importInstrumentPreset */
export type InstrumentFile = { token: string; file: string; presets: InstrumentPreset[] } | { error: string };

/** desktop.exportBank's result: the files written, or why it failed */
export type BankExport = { paths: string[] } | { error: string };

/** desktop.importSoundFont's result.

    warnings describe where the bank will sound different from the file. protected marks a
    safe mode refusal. Turning safe mode off allows it. */
export type BankImport = { changed: boolean; warnings: string[]; file: string; dirty: boolean; editRevision: number }
  | { error: string; protected?: boolean };

/** desktop.pressBankNote's note. voice names the press, as with the sequence keyboard. */
export interface BankNoteRequest { voice: string; program: number; key: number; velocity: number }

/** How often the bank's sequences play a key of a program, at the velocities they play it with */
export interface BankKeyUse { key: number; velocities: [number, number]; notes: number }

/** The sounds that play a program and the keys they play. complete is false when some of their
    notes have keys the code doesn't tell, so keys missing from keys may still play. */
export interface BankProgramUse { sounds: string[]; keys: BankKeyUse[]; complete: boolean }

/** desktop.getBankUsage's result, by program number. complete is false when some sequences using
    the bank couldn't be read or play it with programs their code doesn't tell. Programs and keys
    missing from it may still play then.

    uncertain names the sounds with notes whose bank the code doesn't tell, like ones that take it
    from the game. They may also play this bank, even when complete is true. */
export interface BankUsage { programs: Record<string, BankProgramUse>; complete: boolean; uncertain: string[] }
