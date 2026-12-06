import type { PlayerDetails } from "../../../shared/players";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { WarningIcon } from "../../ui/icons";
import { useItemEdit } from "../../ui/itemViews/ItemsView";
import { StageTitle } from "../../ui/itemViews/StageTitle";
import { PlayerChannels } from "./PlayerChannels";
import { PlayerChecks } from "./PlayerChecks";
import { PlayerLimits } from "./PlayerLimits";
import { PlayerSounds } from "./PlayerSounds";
import styles from "./PlayerStage.module.css";
import { editPlayer } from "./playersHost";
import type { PlayerEdit } from "./playersModel";
import { CATEGORY_NOTE, PLAYS_ONE_KIND } from "./playersWords";

/** The picked player and what the stage does with it. */
export interface PlayerStageProps {
  archive: ArchiveTab;
  details: PlayerDetails;

  /** Whether details are the last player's while the picked player's load. */
  waiting: boolean;

  /** Whether the player's name is being edited, like right after New player. */
  renaming: boolean;
  onRenaming(renaming: boolean): void;

  /** Show the details that the host sends back after an edit. */
  onEdited(details: PlayerDetails): void;
}

/**
 * The picked player's stage. It shows the player's name and ID with the
 * warnings of the archive's checks. Below them come its limits, its DS
 * channels and what its sounds need of them. Each change is one undoable
 * edit.
 *
 * A JAudio category stores no limits, so its stage lists its sounds instead.
 */
export function PlayerStage({ archive, details, waiting, renaming, onRenaming, onEdited }: PlayerStageProps) {
  const { busy, note, edit: send } = useItemEdit(waiting, onEdited);

  // The host refuses every edit of a read-only archive. The stage offers none.
  const editable = !archive.readOnly;

  // Send one undoable edit at the revision the details were read at. The host
  // refuses it if the archive changed since then.
  const edit: PlayerEdit = (patch, quiet = false) =>
    send(() => editPlayer(archive.id, details.index, patch, details.editRevision), quiet);

  return (
    <div className={styles.stage} aria-busy={busy || undefined}>
      <StageTitle
        name={details.name}
        label={details.label}
        index={details.index}
        busy={busy}
        canRename={details.canRename && editable}
        renaming={renaming}
        onRenaming={onRenaming}
        onRename={name => edit({ name }, true)}
      >
        {details.plays !== "all" && (
          <span className={styles.kind} title={PLAYS_ONE_KIND}>
            {details.plays === "streams" ? "Streams" : "Sequences"}
          </span>
        )}
      </StageTitle>
      {details.warnings.map(warning => (
        <p key={warning} className={styles.warning}>
          <WarningIcon />
          {warning}
        </p>
      ))}
      {note && (
        <p className={styles.note} data-error={note.error || undefined} role={note.error ? "alert" : "status"}>
          {note.text}
        </p>
      )}
      {details.settings.length > 0 ? (
        <>
          <PlayerLimits archiveId={archive.id} details={details} busy={busy} editable={editable} edit={edit} />
          <PlayerChannels archiveId={archive.id} details={details} busy={busy} editable={editable} edit={edit} />
          <PlayerChecks archiveId={archive.id} details={details} waiting={waiting} />
        </>
      ) : (
        <>
          <p className={styles.quiet}>{CATEGORY_NOTE}</p>
          <PlayerSounds archive={archive} details={details} category />
        </>
      )}
    </div>
  );
}
