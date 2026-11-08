// The Waves view's data (src/views/WavesView.tsx, pysar/ui/views/waves_view.py): every wave in
// the archive's wave archives, plus one wave's details for playing, exporting and replacing.
//
// Banks and wave sound data refer to a wave by its wave archive and index. The DS stores waves
// in SWARs, the Wii in RWARs next to the banks and wave sound data (older files in raw wave
// data), the 3DS and Wii U in CWARs and FWARs. The host lists all of them as wave archives in order.

export interface WaveArchiveSummary {
  index: number;
  /** null when unnamed, as on the Wii and in many newer games */
  name: string | null;
  /** name, else the owning bank or wave sound plus a count ("BANK_SE +2"), else "Wave archive 12" */
  label: string;
  /** Unnamed archives only: what plays from it. Banks include groups' copies ("BANK_SE · GROUP_W1"). */
  owner: "bank" | "waveSounds" | null;
  /** The first few owners. ownerCount is the total. */
  owners: string[];
  ownerCount: number;
  /** null when the waves can't be read, like ones held by a group file next to the archive (see error) */
  count: number | null;
  error: string | null;
}

/** A wave's header facts, read without decoding, and its usage counts */
export interface WaveRow {
  /** WaveArchiveSummary.index. index is the wave's position in it. */
  archive: number;
  index: number;
  /** The first wave sound by id that plays it. null for none. */
  name: string | null;
  /** "DSP-ADPCM", "IMA-ADPCM", "PCM16" or "PCM8". Empty if unreadable. */
  codec: string;
  /** The file's raw sample format code */
  code: number | null;
  channels: number;
  sampleRate: number;
  samples: number;
  /** In samples, end exclusive. null for a one-shot. */
  loop: [number, number] | null;
  /** Bytes in its wave archive */
  size: number;
  /** Bank programs that play it, counting groups' copies of banks */
  instruments: number;
  sounds: number;
  /** Why it can't be read. The other fields are zeros then. */
  error?: string;
}

export interface WaveList {
  /** ArchiveDocument.editRevision at the time of the list */
  editRevision: number;
  /** "DS", "Wii", "3DS" or "Wii U" */
  platform: string;
  /** Like ".bcwav" */
  extension: string;
  archives: WaveArchiveSummary[];
  /** Sorted by wave archive, then index */
  waves: WaveRow[];
}

/** Inclusive key and velocity ranges a region plays the wave on. 0-127 covers all. */
export interface WaveRegionUse { keys: [number, number]; velocities: [number, number] }

/** A bank program that plays the wave. bankId is the bank's index in the archive. */
export interface WaveInstrumentUse {
  bankId: number;
  /** The bank's name, or "Bank 3" if unnamed */
  bank: string;
  program: number;
  /** Set for a group's copy of the bank file. Some games load that instead. null for the bank's own. */
  group: string | null;
  regions: WaveRegionUse[];
}

/** A wave sound that plays the wave directly */
export interface WaveSoundUse { soundId: number; name: string; type: "WAVE" }

/** A bank whose instruments play the wave. sounds counts the sequences using the bank. */
export interface WaveBankUse {
  bankId: number;
  /** null when unnamed. The search's bank: chip can't find those. */
  name: string | null;
  sounds: number;
}

/** Per-slice min and max over all channels, from -1 to 1. Both arrays have the same length, at most 600. */
export interface WavePeaks { min: number[]; max: number[] }

/** desktop.getWave's result at editRevision */
export interface ArchiveWave {
  editRevision: number;
  platform: string;
  extension: string;
  archive: WaveArchiveSummary;
  row: WaveRow;
  /** The wave file format's version, like "1.2". null if unknown. */
  version: string | null;
  /** Seconds */
  duration: number;
  /** null if the wave can't be decoded */
  peaks: WavePeaks | null;
  instruments: WaveInstrumentUse[];
  sounds: WaveSoundUse[];
  banks: WaveBankUse[];
}

/** desktop.getWavePreview's result: what a waveform needs of a wave, without what plays it */
export interface WavePreview {
  row: Pick<WaveRow, "codec" | "code" | "channels" | "sampleRate" | "samples" | "loop" | "size" | "error">;
  peaks: WavePeaks | null;
}

/** desktop.playWave's result. The wave plays until it ends, is stopped, or another wave starts. */
export interface WavePlayback {
  /** Identifies it to desktop.stopWave and desktop.getWavePlayback */
  token: string;
  /** Seconds. loop is in seconds too. */
  duration: number;
  loop: { start: number; end: number } | null;
  /** Max play time in seconds for a looping wave. null for a one-shot. */
  limit: number | null;
}

/** desktop.getWavePlayback's result for the last wave played */
export interface WavePlaybackState {
  token: string | null;
  playing: boolean;
  /** Seconds sent to the output so far, counting every loop pass */
  elapsed: number;
}

/** desktop.replaceWave's result. replaced is false when cancelled. */
export type WaveReplaceResult = { replaced: boolean; editRevision?: number; dirty?: boolean } | { error: string };
