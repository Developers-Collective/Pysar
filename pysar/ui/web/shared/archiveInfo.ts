// The Archive Info view's data beyond what ArchiveDocument already has
// (pysar/ui/archives/archive_info.py, src/views/ArchiveInfoView.tsx).

export interface ArchiveInfo {
  /** The opened file: the archive itself, or the ROM or container it's in. size is in bytes,
      modified in ms since the epoch. Both null if the file is gone. */
  file: { size: number | null; modified: number | null };
  waveArchives: number;
  /** Sets of sounds whose files the game loads together. On the DS these are its sequence archives. */
  soundSets: number;
  /** DS only, null elsewhere */
  dsMemory: DsMemory | null;
  /** JAudio games' extra tables, like Super Mario Galaxy's AudioRes/Info. Absent for other
      archives and from a host without it. */
  game?: GameSection[];
}

/** One section of game-side facts from pysar_core's game_side.py */
export interface GameSection {
  title: string;
  facts: { label: string; value: string }[];
  /** Free-form lines, like the stages that play a piece of music */
  lines: string[];
}

/** desktop.getGameInfo's answer */
export interface GameInfo {
  /** What the game's events call the sound, like "BGM 0: Demo_FirstMon_27" */
  name: string | null;
  sections: GameSection[];
  error?: string;
}

/** How much more DS game memory the archive needs than when it was opened, as it would save now.

    DS games size their sound memory for the shipped archive, so growth may not load in the
    game. It may still fit: Pysar can't know how much room the game has left. */
export interface DsMemory {
  /** Files that grew, by the first item the game loads each for. At most 20. */
  files: MemoryGrowth[];
  /** How many more grew beyond those */
  moreFiles: number;
  /** Groups whose files grew in total. At most 20. */
  groups: MemoryGrowth[];
  moreGroups: number;
  /** INFO and FAT together. The game keeps them in memory too. null unless they grew. */
  tables: { loaded: number; size: number } | null;
  /** The heaps of players that have one */
  heaps: { name: string; size: number }[];
  /** Why growth can't be worked out, like for an archive that can't be saved as it is */
  error?: string;
}

/** Bytes at open time (loaded) and as it would save now (size) */
export interface MemoryGrowth { name: string; loaded: number; size: number }
