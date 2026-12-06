/** File facts and game metadata beyond the archive tab summary. */
export interface ArchiveInfo {
  file: { size: number | null; modified: number | null };
  waveArchives: number;
  soundSets: number;

  /**
   * JAudio games' extra tables, like Super Mario Galaxy's AudioRes/Info. Absent
   * for other archives and when the host cannot supply them.
   */
  game?: GameSection[];
}

/** One section of metadata read from the game's tables. */
export interface GameSection {
  title: string;
  facts: { label: string; value: string }[];

  /** Free-form entries, such as stages that play a piece of music. */
  lines: string[];
}

/** Game-specific facts about a sound and the name its events use. */
export interface GameInfo {
  /** Event name for the sound, such as "BGM 0: Demo_FirstMon_27". */
  name: string | null;
  sections: GameSection[];
  error?: string;
}
