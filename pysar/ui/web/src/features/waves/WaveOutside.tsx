import type { ReactElement } from "react";
import { SidebarTakeover } from "../../ui/sidebar/Sidebar";
import { WaveInspector, type WaveInspectorProps } from "./WaveDetails";
import { WaveToolbarPlayer, type WaveToolbarPlayerProps } from "./WaveToolbarPlayer";

/**
 * What the Waves view shows outside its own area.
 *
 * Details in the right sidebar shows the selected wave, or why it can't, as
 * long as the view is in front. The toolbar's wave player plays the selected
 * wave.
 */
export function WaveOutside(props: WaveInspectorProps & WaveToolbarPlayerProps): ReactElement {
  return (
    <>
      <SidebarTakeover side="right" label="Details" title="Details">
        <WaveInspector
          archive={props.archive}
          selected={props.selected}
          playback={props.playback}
          actions={props.actions}
          deletion={props.deletion}
        />
      </SidebarTakeover>
      <WaveToolbarPlayer {...props} />
    </>
  );
}
