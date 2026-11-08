// Handing a sound drag to the system once it leaves the window, for the Finder, Explorer or a
// file manager to take (desktop.dragSoundsOut).
//
// useSoundDrag asks for it on the drag's first move outside the window. While the system drag
// runs the page gets no pointer events. The host reports where the drag is and how it ended
// instead. A drop no other app took ends the page's drag at that point. A drop back on a
// Pysar window still pastes that way. A drop on a folder also comes back as desktop.onExportDropped
// (exportDrops.ts).
import type { SoundDragOutEnd } from "../../shared/dragging";
import type { SoundDragPoint, TransferSound } from "../../shared/pasting";

export interface DragOutHost {
  dragSoundsOut(archiveId: string, soundIds: number[], label: string): Promise<boolean>;
  onSoundDragOutMove(listener: (point: SoundDragPoint | null) => void): () => void;
  onSoundDragOutEnd(listener: (end: SoundDragOutEnd) => void): () => void;
}

export interface DragOutHandlers {
  /** Where the system drag is, null while the system can't say */
  moved(point: SoundDragPoint | null): void;
  ended(end: SoundDragOutEnd): void;
}

/** What the system drag shows next to the pointer. count is the total when sounds is cut short. */
export function dragOutLabel(sounds: readonly TransferSound[], count = sounds.length): string {
  const [only] = sounds;
  if (count === 1 && only) return only.name;
  return `${count.toLocaleString("en-US")} ${count === 1 ? "sound" : "sounds"}`;
}

type State = "asking" | "native" | "refused" | "over";

/** One drag's handoff. The system's events count from the moment it's asked for, since they
    can arrive before the host's answer. */
export class DragOut {
  private state: State = "asking";
  private readonly stops: (() => void)[];

  constructor(host: DragOutHost, archiveId: string, sounds: readonly TransferSound[], handlers: DragOutHandlers) {
    this.stops = [
      host.onSoundDragOutMove(point => { if (this.heard()) handlers.moved(point); }),
      host.onSoundDragOutEnd(end => {
        if (!this.heard()) return;
        this.close("over");
        handlers.ended(end);
      }),
    ];
    host.dragSoundsOut(archiveId, sounds.map(sound => sound.soundId), dragOutLabel(sounds))
      .catch(() => false)
      .then(began => {
        if (this.state !== "asking") return;
        if (began) this.state = "native";
        else this.close("refused");
      });
  }

  /** The system has the drag. The page ignores its pointer events until it ends. */
  get native(): boolean { return this.state === "native"; }

  /** Asked for or running. The page ignores losing the pointer or the focus meanwhile. */
  get pending(): boolean { return this.state === "asking" || this.state === "native"; }

  /** The page's drag ended without the system's */
  dispose() {
    if (this.state === "asking" || this.state === "native") this.close("over");
  }

  private heard(): boolean {
    if (this.state === "asking") this.state = "native";
    return this.state === "native";
  }

  private close(state: State) {
    this.state = state;
    for (const stop of this.stops.splice(0)) stop();
  }
}
