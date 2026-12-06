import type { ReactElement } from "react";
import { RevealSoundContext } from "../core/workspace/revealSound";
import type { ArchiveTab } from "../core/workspace/tabState";
import { ArchiveInspector } from "../features/details/ArchiveInspector";
import { SequenceInspector } from "../features/details/sequence/SequenceInspector";
import { StreamInspector } from "../features/details/stream/StreamInspector";
import { WaveInspector } from "../features/details/wave/WaveInspector";
import type { SoundPlayer } from "../features/player/SoundPlayer";
import { InspectedSoundContext } from "../features/soundList/soundStates";
import { Sidebar } from "../ui/sidebar/Sidebar";
import { ViewBoundary } from "../ui/ViewBoundary";
import { type Archives, NO_SOUND_SELECTED } from "./appModel";
import type { AppLayout } from "./useAppLayout";
import type { Inspector } from "./useInspector";
import type { WorkspaceActions } from "./useWorkspaceActions";

interface InspectorProps {
  archives: Archives;
  player: SoundPlayer;
  inspector: Inspector;
  layout: AppLayout;
  showInList: WorkspaceActions["showInList"];
}

/** Share Details between the archive, selected sound and a view's sidebar. */
export function AppInspector({ archives, player, inspector, layout, showInList }: InspectorProps): ReactElement {
  const { widths, setResizing } = layout;
  const { active } = archives;
  const { open, showsArchive } = inspector;
  const resetKeys = [active?.id, active?.inspected?.sound_id, active?.inspected?.sound_type, open, showsArchive];

  return (
    <Sidebar
      id="inspector-sidebar"
      side="right"
      title="Details"
      open={open}
      onClose={inspector.close}
      place={inspector.archiveAsked ? undefined : inspector.place}
      width={widths.widths.right}
      min={widths.min.right}
      max={widths.max.right}
      onResize={width => widths.resize("right", width)}
      onReset={() => widths.reset("right")}
      onResizeActiveChange={setResizing}
    >
      <RevealSoundContext.Provider value={showInList}>
        <InspectedSoundContext.Provider value={active?.inspected ?? null}>
          <ViewBoundary name="inspector" resetKeys={resetKeys}>
            {showsArchive && active ? (
              <ArchiveInspector archive={active} onReveal={archives.reveal} onOpenView={archives.setView} />
            ) : (
              <SoundInspector archive={open ? active : undefined} player={player} onOpen={archives.openSequence} />
            )}
          </ViewBoundary>
        </InspectedSoundContext.Provider>
      </RevealSoundContext.Provider>
    </Sidebar>
  );
}

interface SoundInspectorProps {
  archive: ArchiveTab | undefined;
  player: SoundPlayer;
  onOpen: Archives["openSequence"];
}

function SoundInspector({ archive, player, onOpen }: SoundInspectorProps): ReactElement {
  const sound = archive?.inspected;
  if (!archive || !sound) {
    return <p>{NO_SOUND_SELECTED}</p>;
  }

  const key = `${archive.id}/${sound.sound_id}`;
  if (sound.sound_type === "STRM") {
    return <StreamInspector key={key} archive={archive} sound={sound} player={player} />;
  }

  if (sound.sound_type === "WAVE") {
    return <WaveInspector key={key} archive={archive} sound={sound} player={player} />;
  }

  if (sound.sound_type === "SEQ") {
    return <SequenceInspector key={key} archive={archive} sound={sound} player={player} onOpen={() => onOpen(sound)} />;
  }

  return <p>{NO_SOUND_SELECTED}</p>;
}
