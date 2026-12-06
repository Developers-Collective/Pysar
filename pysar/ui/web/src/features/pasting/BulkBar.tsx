import { type Dispatch, useEffect, useId, useRef } from "react";
import type { PastePlan } from "../../../shared/pasting";
import { CloseIcon } from "../../ui/icons";
import styles from "../../ui/sheet/Sheet.module.css";
import {
  bulkNewName,
  bulkPlayers,
  bulkState,
  kindSkips,
  playerSkips,
  skippedNote,
  skippedPlayerNote,
} from "./bulkChoices";
import paste from "./PasteSheet.module.css";
import type { SheetChoices } from "./pasteChoices";
import { kindLabel } from "./pasteKinds";
import { newPlayerProblem, playerLabel } from "./pastePlayers";
import type { SheetAction } from "./pasteSheetModel";
import { chosenCount, chosenLabel } from "./pasteWords";
import table from "./SoundTable.module.css";

/**
 * The bar whose controls change all selected rows of the paste sheet's
 * sound table at once: whether they're pasted, their type and their player.
 *
 * A sound that a choice doesn't fit stays as it was. The bar then shows a
 * note like "3 of them can't become a stream and stay as before".
 */
export function BulkBar({
  plan,
  choices,
  ids,
  note,
  onNote,
  onClear,
  dispatch,
}: {
  plan: PastePlan;
  choices: SheetChoices;
  ids: ReadonlySet<number>;
  note: string | null;
  onNote(note: string | null): void;
  onClear(): void;
  dispatch: Dispatch<SheetAction>;
}) {
  const id = useId();
  const box = useRef<HTMLInputElement>(null);
  const shared = bulkState(plan, choices, ids);
  const offered = bulkPlayers(plan, choices, ids);
  const sounds = [...ids];
  const problem = shared.newName !== null ? newPlayerProblem(plan, shared.newName) : null;

  useEffect(() => {
    if (box.current) {
      box.current.indeterminate = shared.include === "some";
    }
  }, [shared.include]);

  function onKind(value: string) {
    const kind = value === "own" ? null : value;
    dispatch({ type: "kind", sounds, kind });
    onNote(kind === null ? null : skippedNote(kindSkips(plan, choices, ids, kind), kind));
  }

  function onPlayer(value: string) {
    if (value === "suggested") {
      dispatch({ type: "player", sounds, player: null });
    } else if (value === "new") {
      dispatch({
        type: "player",
        sounds,
        player: { newName: bulkNewName(plan, choices, ids) },
      });
    } else {
      const player = Number(value);
      dispatch({ type: "player", sounds, player });
      onNote(skippedPlayerNote(playerSkips(plan, choices, ids, player), playerLabel(plan, player)));
      return;
    }
    onNote(null);
  }

  return (
    <div className={paste.bulk} role="group" aria-label={chosenLabel(shared.count)}>
      <label className={paste.bulkField}>
        <input
          ref={box}
          type="checkbox"
          className={styles.box}
          checked={shared.include === true}
          onChange={event => dispatch({ type: "include", sounds, include: event.target.checked })}
        />
        <span className={paste.bulkCount}>{chosenCount(shared.count)}</span>
      </label>
      <label className={paste.bulkField}>
        <span>Type</span>
        <select className={table.cellSelect} value={shared.kind ?? ""} onChange={event => onKind(event.target.value)}>
          {shared.kind === null && (
            <option value="" disabled>
              Mixed
            </option>
          )}
          <option value="own">Original type</option>
          {shared.kinds.map(kind => (
            <option key={kind} value={kind}>
              {kindLabel(kind, null)}
            </option>
          ))}
        </select>
      </label>
      <label className={paste.bulkField}>
        <span>Player</span>
        <select className={table.cellSelect} value={shared.player} onChange={event => onPlayer(event.target.value)}>
          {shared.player === "" && (
            <option value="" disabled>
              Mixed
            </option>
          )}
          <option value="suggested">Suggested player</option>
          {offered.map(player => (
            <option key={player.index} value={player.index}>
              {player.name}
            </option>
          ))}
          {plan.newPlayers !== false && <option value="new">New player…</option>}
        </select>
      </label>
      {shared.newName !== null && (
        <input
          type="text"
          className={table.nameField}
          value={shared.newName}
          aria-label="New player name"
          aria-invalid={problem !== null}
          aria-describedby={problem ? `${id}-problem` : undefined}
          placeholder="Name"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          onChange={event => dispatch({ type: "player", sounds, player: { newName: event.target.value } })}
        />
      )}
      <button
        type="button"
        className={paste.clear}
        onClick={onClear}
        aria-label="Clear selection"
        title="Clear selection"
      >
        <CloseIcon />
      </button>
      {(problem || note) && (
        <p id={problem ? `${id}-problem` : undefined} className={problem ? table.fieldProblem : paste.bulkNote}>
          {problem ?? note}
        </p>
      )}
    </div>
  );
}
