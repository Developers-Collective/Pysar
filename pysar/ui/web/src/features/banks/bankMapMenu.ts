// Context menu actions for a program's region map and its region table.
// Existing regions can be played, given other audio, split or deleted. Empty
// key ranges offer to add a region.

import type { BankDetails, BankProgram, BankWave } from "../../../shared/banks";
import type { ContextMenuItem } from "../../ui/menus/ContextMenu";
import { removeRegions, splitAtKey, splitAtVelocity } from "./bankEdits";
import { type BankCommands, storesOf } from "./bankInspectorModel";
import { noteName } from "./banksModel";
import { deleteRegionsLabel, SPLIT_VELOCITY_ACTION, splitAtKeyLabel } from "./banksWords";

/**
 * Where the map was right-clicked: on a region by its index, or on keys that
 * no region plays with region null. key is the key under the pointer. x and y
 * are the pointer's place in the window, in px.
 */
export interface MapTarget {
  region: number | null;
  key: number;
  x: number;
  y: number;
}

/**
 * The menu's items for target. commands is null while the bank can't be
 * changed. Only Play is offered then.
 *
 * Choosing audio acts on the picked regions, so pick the right-clicked region
 * before the menu opens. Delete removes all picked regions when the menu is
 * for one of them, and the right-clicked region alone otherwise.
 *
 * onPlay plays a region on its own. onAdd adds a region at a key.
 */
export function mapMenuItems({
  target,
  program,
  details,
  picked,
  waves,
  commands,
  onPlay,
  onAdd,
}: {
  target: MapTarget;
  program: BankProgram;
  details: BankDetails;
  picked: readonly number[];
  waves: ReadonlyMap<number, BankWave>;
  commands: BankCommands | null;
  onPlay(region: number): void;
  onAdd(key: number): void;
}): ContextMenuItem[] {
  const { region: index, key } = target;
  if (index === null) {
    return commands ? [{ title: "Add a region here", run: () => onAdd(key) }] : [];
  }

  const region = program.regions[index];
  if (!region) {
    return [];
  }

  const items: ContextMenuItem[] = [{ title: "Play", run: () => onPlay(index) }];
  if (!commands) {
    return items;
  }

  const wave = waves.get(region.wave);
  const deleted = picked.includes(index) ? [...picked] : [index];
  const middle = Math.round((region.velocities[0] + region.velocities[1] + 1) / 2);
  const velocities = storesOf(details, program).velocities && region.velocities[1] > region.velocities[0];
  items.push({ separator: true }, { title: "Choose audio…", run: () => commands.importWave() });
  if (wave?.kind === "wave" && wave.waveArchive) {
    items.push({ title: "Replace audio…", run: () => commands.replaceAudio(wave) });
  }

  items.push(
    { separator: true },
    {
      title: splitAtKeyLabel(noteName(key)),
      enabled: key > region.keys[0] && key <= region.keys[1],
      run: () => commands.change(splitAtKey(program, index, key, details.platform), "Split a region"),
    },
    {
      title: "Split velocities in half",
      enabled: velocities,
      run: () =>
        commands.change(splitAtVelocity(program, index, middle, storesOf(details, program)), SPLIT_VELOCITY_ACTION),
    },
    { separator: true },
    {
      title: deleteRegionsLabel(deleted.length),
      run: () =>
        commands.change(removeRegions(program, deleted), deleted.length > 1 ? "Delete regions" : "Delete a region"),
    },
  );

  return items;
}
