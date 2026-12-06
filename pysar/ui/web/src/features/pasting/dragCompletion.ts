import { ghostTransform } from "./DragGhost";
import { NO_HIGHLIGHT, setDropHighlight } from "./dropTarget";
import { dropSounds } from "./pasteHost";
import type { SoundDrag } from "./SoundDrag";
import { NOWHERE } from "./soundDragModel";

/**
 * End the local sound drag of controller.
 *
 * With commit, the sounds drop on what is under the pointer: a tab, a list
 * or a Pysar window. If none of those takes the sounds, the ghost flies back
 * to where the drag started. Without commit, the ghost always flies back.
 *
 * Pass gone when another app took the sounds. The ghost then vanishes.
 */
export function completeSoundDrag(controller: SoundDrag, commit: boolean, gone = false) {
  const drag = controller.drag;
  if (!drag) {
    return;
  }

  controller.drag = null;
  drag.out?.dispose();
  controller.unlisten();
  try {
    if (document.body.hasPointerCapture(drag.pointerId)) {
      document.body.releasePointerCapture(drag.pointerId);
    }
  } catch {
    /* The pointer is gone already. */
  }
  cancelAnimationFrame(controller.frame);
  controller.frame = 0;
  controller.native.stopTelling();
  controller.spring.cancel();
  setDropHighlight(NO_HIGHLIGHT);
  delete document.documentElement.dataset.soundDrag;
  if (controller.ghost) {
    controller.ghost.style.transform = ghostTransform(drag.x, drag.y);
  }
  const key = controller.view?.key ?? -1;
  if (gone) {
    if (drag.told) {
      controller.native.tell(drag.preview, null);
    }
    controller.finish(key);
    return;
  }

  // Show the ghost again if the system drew the drag. The ghost still has to
  // fly back or into the target.
  controller.show({ status: controller.view?.status ?? NOWHERE, outside: controller.view?.outside ?? false });
  if (commit && drag.outside) {
    // If no other Pysar window takes the sounds, the ghost flies back in from
    // the edge where the pointer left.
    const point = { x: drag.x, y: drag.y };
    controller.landing = () => controller.finish(key);
    controller.native.hostCalls = controller.native.hostCalls
      .then(() => dropSounds(drag.transfer, point))
      .then(taken => {
        if (drag.told) {
          controller.native.tell(drag.preview, null);
        }
        if (controller.view?.key !== key) {
          return;
        }

        if (taken) {
          controller.finish(key);
        } else {
          controller.goBack(drag, {
            x: Math.max(0, Math.min(innerWidth, point.x)),
            y: Math.max(0, Math.min(innerHeight, point.y)),
          });
        }
      })
      .catch(() => controller.finish(key));
    return;
  }
  if (drag.told) {
    controller.native.tell(drag.preview, null);
  }
  if (commit && drag.aim) {
    controller.land(drag, drag.aim);
  } else {
    controller.goBack(drag, { x: drag.x, y: drag.y });
  }
}
