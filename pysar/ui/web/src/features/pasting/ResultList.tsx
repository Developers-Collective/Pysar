import { type CSSProperties, useContext, useSyncExternalStore } from "react";
import type { PastedSound, PastePlan } from "../../../shared/pasting";
import { breakable } from "../../ui/details/InspectorParts";
import { CheckIcon, CycleIcon, KindIcon, WarningIcon } from "../../ui/icons";
import { ErrorDetails } from "../../ui/notify/ErrorDetails";
import styles from "../../ui/sheet/Sheet.module.css";
import { loopComparison, newLoopText } from "./loopText";
import paste from "./PasteSheet.module.css";
import type { SheetChoices } from "./pasteChoices";
import { kindNoun } from "./pasteKinds";
import { becameKind, becameTitle, notesCount } from "./pasteWords";
import results from "./ResultList.module.css";
import { laysOutTracks, streamTrackLimit } from "./streamLayout";
import { layoutSummary } from "./streamLayoutWords";
import { SheetTracksContext } from "./trackPanelContext";

const noSubscribe = () => () => {};
const noChanges = () => 0;

/**
 * Per-sound results: new name, new type, loop, pysar_core's notes, or the
 * error.
 */
export function ResultList({
  plan,
  choices,
  sounds,
}: {
  plan: PastePlan;
  choices: SheetChoices;
  sounds: readonly PastedSound[];
}) {
  const types = new Map(plan.sounds.map(sound => [sound.soundId, sound.soundType]));
  const store = useContext(SheetTracksContext)?.store ?? null;

  // Re-render when track lists that were still loading during the paste arrive.
  useSyncExternalStore(store?.subscribe ?? noSubscribe, store?.changes ?? noChanges);
  const chosen = new Map(plan.sounds.map((sound, index) => [sound.soundId, { sound, choice: choices.sounds[index] }]));
  return (
    <section className={`${styles.list} ${results.results}`} aria-label="Results">
      <ul className={styles.resultScroll}>
        {sounds.map((sound, index) => {
          const own = types.get(sound.soundId);
          const renamed = sound.newName !== null && sound.newName !== sound.name;
          const became = becameKind(sound, own);
          const notes = sound.notes.length;
          const kind = (became ? sound.newKind : null) ?? own ?? "";
          const name = sound.newName ?? sound.name;
          const loop = newLoopText(sound);
          const was = chosen.get(sound.soundId);
          const fromSequence =
            was?.choice && sound.newKind === "STRM" && laysOutTracks(was.sound, was.choice) ? was : null;
          const told = fromSequence ? store?.get(fromSequence.sound.soundId, fromSequence.sound.name) : undefined;
          const tracks = told?.status === "ready" ? told.tracks : null;
          const compared = fromSequence ? loopComparison(sound.newLoop, tracks) : null;
          const laidOut = fromSequence?.choice?.layout
            ? layoutSummary(
                fromSequence.choice.layout,
                tracks?.tracks ?? null,
                streamTrackLimit(plan),
                plan.target.platform,
              )
            : null;
          return (
            <li
              key={`${sound.soundId}-${index}`}
              className={styles.item}
              data-kind={kind}
              data-failed={sound.error ? "" : undefined}
              style={{ "--order": Math.min(index, 12) } as CSSProperties}
            >
              <KindIcon kind={kind} className={paste.rowIcon} />
              <span className={styles.itemName}>
                <span className={styles.name} title={name}>
                  {breakable(name)}
                </span>
                {renamed && <span className={results.was}>was {breakable(sound.name)}</span>}
                {became && sound.newKind && (
                  <span className={results.became} title={becameTitle(kindNoun(sound.newKind))}>
                    →{became}
                  </span>
                )}
              </span>
              <span className={styles.itemEnd}>
                {notes > 0 && <span className={results.notesBadge}>{notesCount(notes)}</span>}
                {!sound.error && sound.newSoundId !== null && <CheckIcon className={paste.tick} />}
              </span>
              {loop && (
                <p className={paste.rowNote} data-tone="loop" title={compared?.detail}>
                  <CycleIcon />
                  <span>
                    {laidOut ? `${laidOut}. ${loop}` : loop}
                    {compared && <span className={results.loopCompared}> ({compared.note})</span>}
                  </span>
                </p>
              )}
              {sound.error && (
                <div className={paste.rowNote} data-tone="warning">
                  <WarningIcon />
                  <div className={paste.selectable}>
                    {sound.error}
                    <ErrorDetails details={sound.errorDetails} />
                  </div>
                </div>
              )}
              {notes > 0 && (
                <ul className={results.notes}>
                  {sound.notes.map((note, at) => (
                    <li key={at}>{note}</li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
