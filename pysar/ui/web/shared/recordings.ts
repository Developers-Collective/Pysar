/**
 * A Switch recording's metadata and replacement formats for Details. The
 * recording's loop is supplied separately.
 */
export interface RecordingInfo {
  /**
   * Encodings a replacement can use, as BWAV codec numbers. Opus only where
   * the game uses it.
   */
  codecs: { value: number; label: string }[];

  /**
   * The BARS keeps a prefetch copy and the full recording streams from its own
   * file.
   */
  streamed: boolean;

  /** BARS resources that store or prefetch the recording. */
  resources: string[];

  /** Sounds playing the recording, including this sound. */
  sounds: number;

  /** Where saving writes the mod, or null before the first save. */
  modFolder: string | null;

  /**
   * The AMTA record of the sound's BARS entry. Null when the recording has no
   * BARS entry.
   */
  metadata: RecordingMetadata | null;

  /**
   * Path inside the romfs to the table storing this voice line's length and
   * encoding. Null when the voice line has no table.
   */
  voiceTable: string | null;
}

/**
 * A named position in a recording from which interactive music or lip sync can
 * start.
 */
export interface RecordingMarker {
  id: number;
  name: string;

  /** Start position in samples. */
  start: number;

  /** Length in samples. Zero marks a point. */
  length: number;
}

/** Recording metadata stored in a BARS entry's AMTA record. */
export interface RecordingMetadata {
  /** Path to the containing BARS, relative to the opened folder. */
  resource: string;
  loops: boolean;
  streamed: boolean;

  /** The highest sample as a fraction of full scale. */
  peak: number | null;

  /** The highest momentary loudness, in LUFS. */
  momentary: number | null;

  /** The integrated loudness, in LUFS. */
  integrated: number | null;
  markers: RecordingMarker[];
}
