import { useContext, useSyncExternalStore, type CSSProperties } from "react";
import type { PastePlan, PastedSound } from "../../shared/pasting";
import { CheckIcon, CycleIcon, KindIcon, WarningIcon } from "../icons";
import { breakable } from "../sounds/InspectorParts";
import { loopComparison, newLoopText } from "./loopText";
import type { SheetChoices } from "./pasteChoices";
import { kindNoun } from "./pasteKinds";
import { becameKind } from "./pasteWording";
import { layoutSummary, laysOutTracks, streamTrackLimit } from "./streamLayout";
import { SheetTracksContext } from "./StreamTracksPanel";
import styles from "./PasteSheet.module.css";

const noSubscribe = () => () => {};
const noChanges = () => 0;

/** Per-sound results: new name, new type, loop, pysar_core's notes, or the error. */
export function ResultList({ plan, choices, sounds }: { plan: PastePlan; choices: SheetChoices; sounds: readonly PastedSound[] }) {
  const types = new Map(plan.sounds.map(sound => [sound.soundId, sound.soundType]));
  const store = useContext(SheetTracksContext)?.store ?? null;
  // Re-render when track lists that were still loading during the paste arrive.
  useSyncExternalStore(store?.subscribe ?? noSubscribe, store?.changes ?? noChanges);
  const chosen = new Map(plan.sounds.map((sound, index) => [sound.soundId, { sound, choice: choices.sounds[index] }]));
  return (
    <section className={styles.list} aria-label="Results" data-results="">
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
          const fromSequence = was?.choice && sound.newKind === "STRM" && laysOutTracks(was.sound, was.choice) ? was : null;
          const told = fromSequence ? store?.get(fromSequence.sound.soundId, fromSequence.sound.name) : undefined;
          const tracks = told?.status === "ready" ? told.tracks : null;
          const compared = fromSequence ? loopComparison(sound.newLoop, tracks) : null;
          const laidOut = fromSequence?.choice?.layout
            ? layoutSummary(fromSequence.choice.layout, tracks?.tracks ?? null, streamTrackLimit(plan), plan.target.platform) : null;
          return (
            <li key={`${sound.soundId}-${index}`} className={styles.item} data-kind={kind} data-failed={sound.error ? "" : undefined}
              style={{ "--order": Math.min(index, 12) } as CSSProperties}>
              <KindIcon kind={kind} className={styles.rowIcon} />
              <span className={styles.itemName}>
                <span className={styles.name} title={name}>{breakable(name)}</span>
                {renamed && <span className={styles.was}>was {breakable(sound.name)}</span>}
                {became && sound.newKind && <span className={styles.became} title={`It became ${kindNoun(sound.newKind)}: it plays what it renders into`}>→ {became}</span>}
              </span>
              <span className={styles.itemEnd}>
                {notes > 0 && <span className={styles.notesBadge}>{notes} {notes === 1 ? "note" : "notes"}</span>}
                {!sound.error && sound.newSoundId !== null && <CheckIcon className={styles.tick} />}
              </span>
              {loop && (
                <p className={styles.rowNote} data-tone="loop" title={compared?.detail}>
                  <CycleIcon /><span>{laidOut ? `${laidOut} · ${loop}` : loop}{compared && <span className={styles.loopCompared}> · {compared.note}</span>}</span>
                </p>
              )}
              {sound.error && <p className={styles.rowNote} data-tone="warning"><WarningIcon /><span className={styles.selectable}>{sound.error}</span></p>}
              {notes > 0 && <ul className={styles.notes}>{sound.notes.map((note, at) => <li key={at}>{note}</li>)}</ul>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
