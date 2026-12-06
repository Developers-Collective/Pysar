// The Details header holds actions specific to the sound's kind. Its type
// badge offers kind changes. General sound actions stay in the toolbar so
// opening or closing Details does not move those controls.
//
// Playback stays with the row and transports. Saving stays in the File menu.
// The context menu collects all actions without adding another visible bar.

import type { ReactNode } from "react";
import type { ArchiveDocument, SoundRow } from "../../../shared/archives";
import { useHostFetch } from "../../core/useHostFetch";
import view from "../../ui/details/Details.module.css";
import { CodeIcon } from "../../ui/icons";
import { openReplace } from "../replacing/replace";
import { openReplaceWaves } from "../replacing/replaceWaves";
import { openAddToArchive } from "../singleFiles/addToArchive";
import { useListOffer } from "../soundActions/listOffer";
import { soundKinds } from "../soundActions/soundActionsHost";
import { InspectorSoundName } from "../soundList/SoundName";
import { ADD_TITLE, actionsLabel, REPLACE_WAVES_HINT } from "./detailsWords";
import styles from "./InspectorHeader.module.css";
import { type InspectorVerb, replaceHint, verbTitle } from "./inspectorActions";
import { ChangeKindContext } from "./SoundIdentity";

/**
 * A Details panel's header: the identity line, the sound's #ID and name and its
 * verbs.
 */
export function InspectorHeader({
  archive,
  sound,
  identity,
  verbs,
  editor,
}: {
  archive: ArchiveDocument;
  sound: SoundRow;

  /** Identity line beneath the sound's name. */
  identity: ReactNode;
  verbs: InspectorVerb[];

  /**
   * The Open in editor verb of a sequence. enabled is false while the
   * sequence's details load.
   */
  editor?: EditorVerb;
}) {
  const changeKind = useChangeKind(archive, sound);

  return (
    <header className={view.header}>
      <div className={view.kicker}>
        <ChangeKindContext.Provider value={changeKind}>{identity}</ChangeKindContext.Provider>
      </div>
      <InspectorSoundName archive={archive} sound={sound} />
      <InspectorActions archive={archive} sound={sound} verbs={verbs} editor={editor} />
    </header>
  );
}

/**
 * Return a function that opens the Convert menu below the kind badge.
 *
 * The result is null when the sound can't change its kind. That happens when
 * the host names no other kind for the sound. It also happens when no sound
 * list of the archive is open to make the change.
 */
function useChangeKind(archive: ArchiveDocument, sound: SoundRow): ((badge: HTMLElement) => void) | null {
  const { offer } = useListOffer(archive.id);

  // An edit can change which kinds the sound can become. Each new edit
  // revision asks the host again.
  const answer = useHostFetch(
    archive.file ? null : `${archive.id}/${sound.sound_id}`,
    String(archive.editRevision),
    () => soundKinds(archive.id, sound.sound_id),
  );
  const known = answer.stale ? null : answer.value;
  if (!offer || !known?.kinds.length) {
    return null;
  }

  return badge => {
    const box = badge.getBoundingClientRect();
    offer.changeKind(sound, { x: box.left, y: box.bottom + 4, above: box.top - 4 }, known);
  };
}

interface EditorVerb {
  open(): void;
  enabled: boolean;
  hint?: string;
}

function InspectorActions({
  archive,
  sound,
  verbs,
  editor,
}: {
  archive: ArchiveDocument;
  sound: SoundRow;
  verbs: InspectorVerb[];
  editor?: EditorVerb;
}) {
  if (!verbs.length) {
    return null;
  }

  // The first verb is the filled one.
  const button = (verb: InspectorVerb, index: number) => {
    const primary = index === 0 || undefined;
    const title = verbTitle(verb, sound.sound_type);
    if (verb === "editor") {
      return (
        <button
          key={verb}
          type="button"
          className={styles.verb}
          data-primary={primary}
          disabled={!editor?.enabled}
          title={editor?.hint}
          onClick={editor?.open}
        >
          <CodeIcon />
          {title}
        </button>
      );
    }
    if (verb === "replace") {
      return (
        <button
          key={verb}
          type="button"
          className={styles.verb}
          data-primary={primary}
          title={replaceHint(sound.sound_type)}
          onClick={() => openReplace(archive.id, sound.sound_id)}
        >
          {title}
        </button>
      );
    }
    if (verb === "waves") {
      return (
        <button
          key={verb}
          type="button"
          className={styles.verb}
          title={REPLACE_WAVES_HINT}
          onClick={() => openReplaceWaves(archive.id, sound.sound_id, sound.name)}
        >
          {title}
        </button>
      );
    }

    return (
      <button
        key={verb}
        type="button"
        className={styles.verb}
        data-primary={primary}
        title={ADD_TITLE}
        onClick={() => openAddToArchive(archive.id)}
      >
        {title}
      </button>
    );
  };

  return (
    <div className={styles.actions} role="group" aria-label={actionsLabel(sound.name)}>
      {verbs.map(button)}
    </div>
  );
}
