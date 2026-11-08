import { memo, useId, useRef, type Dispatch, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import type { PastePlan, PasteSoundPlan } from "../../shared/pasting";
import { CheckIcon, KindIcon, RenderIcon, SlashCircleIcon, WarningIcon } from "../icons";
import { breakable } from "../sounds/InspectorParts";
import { soundWarnings, type SoundChoice } from "./pasteChoices";
import { kindLabel, kindsOf, renderHint } from "./pasteKinds";
import { freshPlayerName, playerValue, suggestionFor, type PlayerChoice } from "./pastePlayers";
import type { SheetAction } from "./pasteSheetModel";
import { laysOutTracks } from "./streamLayout";
import { StreamTracksPanel, TracksLine } from "./StreamTracksPanel";
import styles from "./PasteSheet.module.css";

/** Row status while pasting. */
export type RowStatus = "done" | "active" | "waiting" | "out";

interface SoundRowProps {
  plan: PastePlan;
  sound: PasteSoundPlan;
  choice: SoundChoice;
  /** The only row. No checkbox or row selection. */
  single: boolean;
  editable: boolean;
  selected: boolean;
  /** New-player name problem, if any. */
  problem: string | null;
  /** No groups are chosen. */
  noGroups: boolean;
  /** See earlierNote. */
  earlier: string | null;
  status: RowStatus | undefined;
  /** Player menu items for the chosen type. */
  playerOptions: ReactNode;
  /** For a sequence becoming a stream: panel open, and whether to prefetch tracks for the loop note. */
  tracksOpen: boolean;
  prefetchTracks: boolean;
  onToggleTracks(soundId: number): void;
  onRowClick(event: ReactMouseEvent, soundId: number): void;
  dispatch: Dispatch<SheetAction>;
}

/** One table row. Memoized so a change to one row of hundreds stays fast. */
export const SoundRow = memo(function SoundRow({
  plan, sound, choice, single, editable, selected, problem, noGroups, earlier, status, playerOptions, tracksOpen, prefetchTracks, onToggleTracks,
  onRowClick, dispatch,
}: SoundRowProps) {
  const fieldId = useId();
  // Remember the last new-player name in case the user switches back to a new player.
  const lastNew = useRef<string | null>(null);
  const kinds = kindsOf(sound);
  const blocked = sound.blocked !== null;
  const included = !blocked && choice.include;
  // Excluded sounds load nothing, so skip the load warnings.
  const warnings = blocked ? [] : soundWarnings(sound, choice, noGroups && included);
  const renamed = !blocked && sound.newName !== sound.name;
  const newName = typeof choice.player === "number" ? null : choice.player.newName;
  if (newName !== null) lastNew.current = newName;
  const changesType = included && choice.kind !== sound.soundType;
  const laysOut = !blocked && laysOutTracks(sound, choice);
  const choose = (player: PlayerChoice) => dispatch({ type: "player", sounds: [sound.soundId], player });

  function onPlayer(value: string) {
    if (value === "new") choose({ newName: lastNew.current ?? suggestionFor(sound, choice.kind).newPlayer ?? sound.newPlayer ?? freshPlayerName(plan) });
    else choose(Number(value));
  }

  const mark = status === "done" ? <CheckIcon className={styles.tick} /> : status === "active" ? <span className={styles.busy} /> : null;
  return (<>
    <tr className={styles.row} data-kind={sound.soundType} data-blocked={blocked || undefined} data-out={(!blocked && !included) || undefined}
      data-selected={selected || undefined} data-status={status} aria-selected={single ? undefined : selected}
      onClick={single ? undefined : event => onRowClick(event, sound.soundId)}>
      {!single && (
        <td className={styles.includeCell}>
          {mark ?? (
            <input type="checkbox" className={styles.box} checked={included} disabled={!editable || blocked}
              aria-label={`Include ${sound.name}`}
              onChange={event => dispatch({ type: "include", sounds: [sound.soundId], include: event.target.checked })} />
          )}
        </td>
      )}
      <td>
        <span className={styles.nameLine}>
          <KindIcon kind={sound.soundType} className={styles.rowIcon} />
          <span className={styles.name} title={sound.name}>{breakable(sound.name)}</span>
          {renamed && (
            <span className={styles.renamed} title={`${plan.target.title} has something called ${sound.name} already: it's called ${sound.newName} there`}>
              → {breakable(sound.newName)}
            </span>
          )}
          {single && mark}
        </span>
        {sound.blocked && <p className={styles.rowNote} data-tone="blocked"><SlashCircleIcon /><span>{sound.blocked}</span></p>}
        {earlier && <p className={styles.rowNote} data-tone="warning"><WarningIcon /><span className={styles.selectable}>{earlier}</span></p>}
        {warnings.map(warning => <p key={warning} className={styles.rowNote} data-tone="warning"><WarningIcon /><span>{warning}</span></p>)}
        {changesType && <p className={styles.rowNote} data-tone="render"><RenderIcon /><span>{renderHint(choice.kind)}</span></p>}
        {laysOut && (
          <div className={styles.tracksLine}>
            <TracksLine plan={plan} sound={sound} choice={choice} open={tracksOpen} panelId={`${fieldId}-tracks`} prefetch={prefetchTracks}
              editable={editable} onToggle={() => onToggleTracks(sound.soundId)} dispatch={dispatch} />
          </div>
        )}
      </td>
      <td>
        {blocked ? null : kinds.length > 1 ? (
          <select className={styles.cellSelect} value={choice.kind} disabled={!editable} aria-label={`Type of ${sound.name}`}
            onChange={event => dispatch({ type: "kind", sounds: [sound.soundId], kind: event.target.value })}>
            {kinds.map(kind => <option key={kind} value={kind}>{kindLabel(kind, sound.soundType)}</option>)}
          </select>
        ) : (
          <span className={styles.fixed}>{kindLabel(kinds[0] ?? sound.soundType, sound.soundType)}</span>
        )}
      </td>
      <td>
        {blocked ? <span className={styles.leftOut}>Left out</span> : <>
          <select className={styles.cellSelect} value={playerValue(choice.player)} disabled={!editable} aria-label={`Player of ${sound.name}`}
            data-new={newName !== null || undefined} onChange={event => onPlayer(event.target.value)}>
            {playerOptions}
            {plan.newPlayers !== false && <option value="new">New player…</option>}
          </select>
          {newName !== null && <>
            <input id={fieldId} type="text" className={styles.nameField} value={newName} disabled={!editable}
              aria-label={`New player's name for ${sound.name}`} aria-invalid={problem !== null}
              aria-describedby={problem ? `${fieldId}-problem` : undefined} placeholder="Name"
              spellCheck={false} autoCapitalize="off" autoCorrect="off" autoComplete="off"
              onChange={event => choose({ newName: event.target.value })} />
            {problem && <p id={`${fieldId}-problem`} className={styles.fieldProblem}>{problem}</p>}
          </>}
        </>}
      </td>
    </tr>
    {laysOut && tracksOpen && (
      <tr className={styles.panelRow} data-single={single || undefined} data-out={!included || undefined}>
        <td colSpan={single ? 3 : 4}>
          <StreamTracksPanel id={`${fieldId}-tracks`} plan={plan} sound={sound} choice={choice} editable={editable} dispatch={dispatch} />
        </td>
      </tr>
    )}
  </>);
});
