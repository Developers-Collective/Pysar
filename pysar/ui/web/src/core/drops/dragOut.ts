import type { SoundDragOutEnd } from "../../../shared/dragging";
import type { SoundDragPoint, TransferSound } from "../../../shared/pasting";
import { plural } from "../wording/words";

/** Host operations needed to hand one sound drag to the system. */
export interface DragOutHost {
  dragSoundsOut(archiveId: string, soundIds: number[], label: string): Promise<boolean>;
  onSoundDragOutMove(listener: (point: SoundDragPoint | null) => void): () => void;
  onSoundDragOutEnd(listener: (end: SoundDragOutEnd) => void): () => void;
}

/** Page callbacks while the system owns the pointer. */
export interface DragOutHandlers {
  /** Report the drag position, or null while the system cannot provide it. */
  moved(point: SoundDragPoint | null): void;
  ended(end: SoundDragOutEnd): void;
}

/**
 * Format the badge label shown next to the pointer when dragging sounds out.
 *
 * One sound shows its name, like "SE_JUMP". Several sounds show their count,
 * like "12 sounds".
 *
 * Pass count when sounds holds only a preview slice of the selection so the
 * badge still shows the full count.
 */
export function dragOutLabel(sounds: readonly TransferSound[], count = sounds.length): string {
  const [only] = sounds;
  if (count === 1 && only) {
    return only.name;
  }

  return plural(count, "sound");
}

type State = "asking" | "native" | "refused" | "over";

/**
 * The handoff of one sound drag to the system. The system's events count from
 * the moment the page asks for the handoff. They can arrive before the host
 * answers.
 */
export class DragOut {
  private state: State = "asking";
  private readonly stops: (() => void)[];

  constructor(host: DragOutHost, archiveId: string, sounds: readonly TransferSound[], handlers: DragOutHandlers) {
    this.stops = [
      host.onSoundDragOutMove(point => {
        if (this.heard()) {
          handlers.moved(point);
        }
      }),
      host.onSoundDragOutEnd(end => {
        if (!this.heard()) {
          return;
        }

        this.close("over");
        handlers.ended(end);
      }),
    ];

    const soundIds = sounds.map(sound => sound.soundId);
    host
      .dragSoundsOut(archiveId, soundIds, dragOutLabel(sounds))
      .catch(() => false)
      .then(began => {
        if (this.state !== "asking") {
          return;
        }

        if (began) {
          this.state = "native";
        } else {
          this.close("refused");
        }
      });
  }

  /**
   * Whether the system has the drag. The page then ignores its own pointer
   * events until the drag ends.
   */
  get native(): boolean {
    return this.state === "native";
  }

  /**
   * Whether the handoff was asked for or is running. Meanwhile the page
   * ignores losing the pointer or the focus.
   */
  get pending(): boolean {
    return this.state === "asking" || this.state === "native";
  }

  /** End a pending or active handoff when the page cancels its drag. */
  dispose(): void {
    if (this.state === "asking" || this.state === "native") {
      this.close("over");
    }
  }

  private heard(): boolean {
    if (this.state === "asking") {
      this.state = "native";
    }

    return this.state === "native";
  }

  private close(state: State): void {
    this.state = state;
    for (const stop of this.stops.splice(0)) {
      stop();
    }
  }
}
