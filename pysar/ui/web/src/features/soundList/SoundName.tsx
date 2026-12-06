import { useContext } from "react";
import type { ArchiveDocument, SoundRow } from "../../../shared/archives";
import { commandSpec, currentPlatform, shortcutText, titleOf } from "../../core/commands/commandTable";
import { RevealSoundContext } from "../../core/workspace/revealSound";
import view from "../../ui/details/Details.module.css";
import { breakable } from "../../ui/details/InspectorParts";
import { PencilIcon } from "../../ui/icons";
import { useListOffer } from "../soundActions/listOffer";
import { NameField } from "./NameField";
import styles from "./SoundName.module.css";

/** Pencil button label and tooltip with the Rename command's shortcut. */
function renameTip(): string {
  const spec = commandSpec("sound.rename");
  const platform = currentPlatform();
  const shortcut = shortcutText(spec, platform);

  return shortcut ? `${titleOf(spec, platform)} (${shortcut})` : titleOf(spec, platform);
}

/**
 * A sound's title in Details: its ID and name, like #117 STRM_N_CIRCUIT1_N.
 *
 * Pressing the name reveals the sound in the list. The text stays
 * selectable, and a press that selected some text doesn't reveal.
 *
 * The pencil after the name renames the sound right here: the name turns into
 * a text field. The sound list does the rename, so the pencil shows only while
 * the archive's sound list is open. A read-only archive has no pencil.
 */
export function InspectorSoundName({ archive, sound }: { archive: ArchiveDocument; sound: SoundRow }) {
  const reveal = useContext(RevealSoundContext);
  const list = useListOffer(archive.id);
  const name = breakable(sound.name);

  // A sound file opened on its own has no ID. The game finds such a file by
  // the ID of the archive's sound that uses it.
  if (archive.file) {
    return <h3 className={view.name}>{name}</h3>;
  }

  const id = <span className={styles.id}>#{sound.sound_id} </span>;
  const typed = list.open?.renaming;
  if (list.open && typed?.where === "details" && typed.soundId === sound.sound_id) {
    return (
      <div className={`${view.name} ${styles.renaming}`}>
        {id}
        <NameField className={styles.field} renaming={typed} edit={list.open.edit} />
        {typed.error && (
          <p id={`rename-error-${typed.soundId}`} className={styles.error} role="alert">
            {typed.error}
          </p>
        )}
      </div>
    );
  }

  const offer = archive.readOnly ? null : list.offer;
  const pencil = offer && (
    <button
      type="button"
      className={styles.rename}
      aria-label={renameTip()}
      title={renameTip()}
      onClick={() => offer.rename(sound)}
    >
      <PencilIcon />
    </button>
  );

  if (!reveal) {
    return (
      <h3 className={view.name}>
        {id}
        {name}
        {pencil}
      </h3>
    );
  }

  return (
    <h3 className={view.name}>
      {id}
      <span
        className={styles.reveal}
        role="button"
        tabIndex={0}
        onClick={() => {
          if (!window.getSelection()?.toString()) {
            reveal(archive.id, sound);
          }
        }}
        onKeyDown={event => {
          if (event.key !== "Enter" && event.key !== " ") {
            return;
          }

          event.preventDefault();
          if (!event.repeat) {
            reveal(archive.id, sound);
          }
        }}
      >
        {name}
      </span>
      {pencil}
    </h3>
  );
}
