/**
 * Parts of a stream the game plays on their own and picks by number, from 0.
 * Switch games also find them by name.
 */
export interface StreamRegions {
  /**
   * In samples per channel. end is exclusive: the game moves on when it gets
   * there. name is "" for none.
   */
  items: StreamRegion[];

  /** Whether the game supports named regions, as Switch games do. */
  named: boolean;

  /** The file's version can hold regions. False for older 3DS streams. */
  supported: boolean;

  /**
   * 1 where touching regions leave a sample between them, as Nintendo's tools
   * write them.
   */
  touchGap: number;

  /** The maximum number of regions the stream can store. */
  limit: number;
}

/** desktop.editStreamRegions' change. Samples count per channel. */
export type StreamRegionEdit =
  | { kind: "split"; sample: number }
  | { kind: "merge"; index: number }
  | { kind: "delete"; index: number }
  | {
      kind: "move";
      index: number;
      edge: "start" | "end";
      sample: number;
    }

  /** An empty name removes the region's name. */
  | {
      kind: "rename";
      index: number;
      name: string;
    }
  | { kind: "set"; regions: [number, number][] };

/** A named sample range. The end is exclusive and an empty name is unnamed. */
export interface StreamRegion {
  start: number;
  end: number;
  name: string;
}
