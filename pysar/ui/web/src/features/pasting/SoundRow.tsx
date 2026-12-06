import { type Dispatch, memo, type MouseEvent as ReactMouseEvent, type ReactNode, useId, useRef } from "react";
import type { PastePlan, PasteSoundPlan } from "../../../shared/pasting";
import { breakable } from "../../ui/details/InspectorParts";
import { CheckIcon, KindIcon, RenderIcon, SlashCircleIcon, WarningIcon } from "../../ui/icons";
import styles from "../../ui/sheet/Sheet.module.css";
import paste from "./PasteSheet.module.css";
import { type SoundChoice, soundWarnings } from "./pasteChoices";
import { kindLabel, kindsOf, renderHint } from "./pasteKinds";
import { freshPlayerName, type PlayerChoice, playerValue, suggestionFor } from "./pastePlayers";
import type { SheetAction } from "./pasteSheetModel";
import { includeLabel, newPlayerLabel, playerLabel, renamedTitle, typeLabel } from "./pasteWords";
import table from "./SoundTable.module.css";
import { StreamTracksPanel, TracksLine } from "./StreamTracksPanel";
import { laysOutTracks } from "./streamLayout";

/** Row status while pasting. */
export type RowStatus = "done" | "active" | "waiting" | "out";

interface SoundRowProps {
  plan: PastePlan;
  sound: PasteSoundPlan;
  choice: SoundChoice;

  /** Whether this is the only row. That row has no checkbox or selection. */
  single: boolean;
  editable: boolean;
  selected: boolean;

  /** New-player name problem, if any. */
  problem: string | null;

  /** No groups are chosen. */
  noGroups: boolean;

  /** The note with the last attempt's error, from earlierNote(). */
  earlier: string | null;
  status: RowStatus | undefined;

  /** Player menu items for the chosen type. */
  playerOptions: ReactNode;

  /**
   * For a sequence that becomes a stream. tracksOpen says whether the track
   * panel is open. prefetchTracks says whether to fetch the tracks early for
   * the loop note.
   */
  tracksOpen: boolean;
  prefetchTracks: boolean;
  onToggleTracks(soundId: number): void;
  onRowClick(event: ReactMouseEvent, soundId: number): void;
  dispatch: Dispatch<SheetAction>;
}

/** One table row. Memoized so a change to one row of hundreds stays fast. */
export const SoundRow = memo(function SoundRow({
  plan,
  sound,
  choice,
  single,
  editable,
  selected,
  problem,
  noGroups,
  earlier,
  status,
  playerOptions,
  tracksOpen,
  prefetchTracks,
  onToggleTracks,
  onRowClick,
  dispatch,
}: SoundRowProps) {
  const fieldId = useId();

  // Remember the last new-player name in case the user switches back to a new
  // player.
  const lastNew = useRef<string | null>(null);
  const kinds = kindsOf(sound);
  const blocked = sound.blocked !== null;
  const included = !blocked && choice.include;

  // Excluded sounds load nothing, so skip the load warnings.
  const warnings = blocked ? [] : soundWarnings(sound, choice, noGroups && included);
  const renamed = !blocked && sound.newName !== sound.name;
  const newName = typeof choice.player === "number" ? null : choice.player.newName;
  if (newName !== null) {
    lastNew.current = newName;
  }
  const changesType = included && choice.kind !== sound.soundType;
  const laysOut = !blocked && laysOutTracks(sound, choice);
  const choose = (player: PlayerChoice) => dispatch({ type: "player", sounds: [sound.soundId], player });

  function onPlayer(value: string) {
    if (value === "new") {
      choose({
        newName:
          lastNew.current ?? suggestionFor(sound, choice.kind).newPlayer ?? sound.newPlayer ?? freshPlayerName(plan),
      });
    } else {
      choose(Number(value));
    }
  }

  const mark =
    status === "done" ? (
      <CheckIcon className={`${paste.tick} ${table.mark}`} />
    ) : status === "active" ? (
      <span className={`${styles.busy} ${table.mark}`} />
    ) : null;
  return (
    <>
      <tr
        className={table.row}
        data-kind={sound.soundType}
        data-blocked={blocked || undefined}
        data-out={(!blocked && !included) || undefined}
        data-selected={selected || undefined}
        data-status={status}
        aria-selected={single ? undefined : selected}
        onClick={single ? undefined : event => onRowClick(event, sound.soundId)}
      >
        {!single && (
          <td className={table.includeCell}>
            {mark ?? (
              <input
                type="checkbox"
                className={styles.box}
                checked={included}
                disabled={!editable || blocked}
                aria-label={includeLabel(sound.name)}
                onChange={event =>
                  dispatch({
                    type: "include",
                    sounds: [sound.soundId],
                    include: event.target.checked,
                  })
                }
              />
            )}
          </td>
        )}
        {/* The labels show when the sheet has one sound and reads as a form */}
        <td data-label="Sound">
          <span className={table.nameLine}>
            <KindIcon kind={sound.soundType} className={paste.rowIcon} />
            <span className={`${styles.name} ${table.soundName}`} title={sound.name}>
              {breakable(sound.name)}
            </span>
            {renamed && (
              <span className={table.renamed} title={renamedTitle(plan.target.title, sound.name, sound.newName)}>
                → {breakable(sound.newName)}
              </span>
            )}
            {single && mark}
          </span>
          {sound.blocked && (
            <p className={paste.rowNote} data-tone="blocked">
              <SlashCircleIcon />
              <span>{sound.blocked}</span>
            </p>
          )}
          {earlier && (
            <p className={paste.rowNote} data-tone="warning">
              <WarningIcon />
              <span className={paste.selectable}>{earlier}</span>
            </p>
          )}
          {warnings.map(warning => (
            <p key={warning} className={paste.rowNote} data-tone="warning">
              <WarningIcon />
              <span>{warning}</span>
            </p>
          ))}
          {changesType && (
            <p className={paste.rowNote} data-tone="render">
              <RenderIcon />
              <span>{renderHint(choice.kind)}</span>
            </p>
          )}
          {laysOut && (
            <div className={table.tracksLine}>
              <TracksLine
                plan={plan}
                sound={sound}
                choice={choice}
                open={tracksOpen}
                panelId={`${fieldId}-tracks`}
                prefetch={prefetchTracks}
                editable={editable}
                onToggle={() => onToggleTracks(sound.soundId)}
                dispatch={dispatch}
              />
            </div>
          )}
        </td>
        <td data-label="Type">
          {blocked ? null : kinds.length > 1 ? (
            <select
              className={table.cellSelect}
              value={choice.kind}
              disabled={!editable}
              aria-label={typeLabel(sound.name)}
              onChange={event => dispatch({ type: "kind", sounds: [sound.soundId], kind: event.target.value })}
            >
              {kinds.map(kind => (
                <option key={kind} value={kind}>
                  {kindLabel(kind, sound.soundType)}
                </option>
              ))}
            </select>
          ) : (
            <span className={table.fixed}>{kindLabel(kinds[0] ?? sound.soundType, sound.soundType)}</span>
          )}
        </td>
        <td data-label="Player">
          {blocked ? (
            <span className={table.leftOut}>Left out</span>
          ) : (
            <>
              <select
                className={table.cellSelect}
                value={playerValue(choice.player)}
                disabled={!editable}
                aria-label={playerLabel(sound.name)}
                data-new={newName !== null || undefined}
                onChange={event => onPlayer(event.target.value)}
              >
                {playerOptions}
                {plan.newPlayers !== false && <option value="new">New player…</option>}
              </select>
              {newName !== null && (
                <>
                  <input
                    id={fieldId}
                    type="text"
                    className={table.nameField}
                    value={newName}
                    disabled={!editable}
                    aria-label={newPlayerLabel(sound.name)}
                    aria-invalid={problem !== null}
                    aria-describedby={problem ? `${fieldId}-problem` : undefined}
                    placeholder="Name"
                    spellCheck={false}
                    autoCapitalize="off"
                    autoCorrect="off"
                    autoComplete="off"
                    onChange={event => choose({ newName: event.target.value })}
                  />
                  {problem && (
                    <p id={`${fieldId}-problem`} className={table.fieldProblem}>
                      {problem}
                    </p>
                  )}
                </>
              )}
            </>
          )}
        </td>
      </tr>
      {laysOut && tracksOpen && (
        <tr className={table.panelRow} data-single={single || undefined} data-out={!included || undefined}>
          <td colSpan={single ? 3 : 4}>
            <StreamTracksPanel
              id={`${fieldId}-tracks`}
              plan={plan}
              sound={sound}
              choice={choice}
              editable={editable}
              dispatch={dispatch}
            />
          </td>
        </tr>
      )}
    </>
  );
});
