/** A sound as the list showed it when it was copied or dragged. */
export interface TransferSound {
  soundId: number;
  name: string;

  /** "SEQ", "WAVE" or "STRM". */
  soundType: string;
}

/**
 * Sounds from one archive. The host looks each up by id, or by name if the ids
 * shifted since.
 */
export interface SoundTransfer {
  sourceId: string;
  sounds: TransferSound[];

  /**
   * The total number of sounds when sounds contains only part of the selection.
   * Drag moves carry only the sounds shown in the drag preview. The drop
   * carries every sound.
   */
  count?: number;
}

/**
 * The drag pointer in CSS pixels from the source page's top left. The position
 * can lie outside that page.
 */
export interface SoundDragPoint {
  x: number;
  y: number;
}

/**
 * A drag from another window over this page, sent by desktop.onSoundDragOver.
 * The x and y coordinates are CSS pixels from this page's top left.
 */
export interface SoundDragOver {
  transfer: SoundTransfer;

  /** Source archive platform, for the ghost's badge. */
  platform: string;

  /** File family like JAudio2. A copy needs the target tab to share it. */
  family?: string;
  x: number;
  y: number;
}

/**
 * A drop from another window, sent by desktop.onSoundsDropped. The page pastes
 * into the tab under x and y or otherwise the active tab.
 */
export interface SoundDrop {
  transfer: SoundTransfer;
  x: number;
  y: number;
}
