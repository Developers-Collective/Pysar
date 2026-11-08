import { useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { TabMenu } from "../shell/TabMenu";
import { selectedSounds } from "../sounds/soundSelection";
import { openSoundExport } from "./soundExport";

/** The sound list's context menu. open() shows it at the pointer for the list's selection.

    The list selects the row under the pointer first. The selection is read when an item runs. */
export function useSoundMenu(archiveId: string): [(event: ReactMouseEvent) => void, ReactNode] {
  const [place, setPlace] = useState<{ x: number; y: number } | null>(null);

  function open(event: ReactMouseEvent) {
    event.preventDefault();
    setPlace({ x: event.clientX, y: event.clientY });
  }

  const menu = place && <TabMenu x={place.x} y={place.y} label="Sounds" onClose={() => setPlace(null)} items={[{
    title: "Export…",
    run: () => openSoundExport({ archiveId, soundIds: selectedSounds(archiveId).map(sound => sound.soundId) }),
  }]} />;
  return [open, menu];
}
