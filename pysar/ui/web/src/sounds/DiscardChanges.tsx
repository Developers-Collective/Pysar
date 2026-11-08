import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { ArchiveDocument } from "../../shared/archives";
import type { SoundChanges } from "../../shared/changes";
import { errorMessage, plural, shortcut } from "../common";
import { DiscardIcon } from "../icons";
import { breakable } from "./InspectorParts";
import type { SoundPlayer } from "./SoundPlayer";
import { useMounted } from "./useMounted";
import styles from "./DiscardChanges.module.css";

// Discard changes: reverts a sound to the last saved archive as one undoable edit
// (pysar/ui/archives/changes.py). Lives in the inspector header next to FormActions
// (SoundSettingsFields.tsx). The header shows a Changed mark while the sound differs and its
// fields have nothing to apply. The button asks for confirmation below the header. The question
// names other sounds that share the reverted data, like a stream file.

// Same debounce as useSoundDetails.
const SETTLE_MS = 80;

export interface DiscardTarget {
  archive: ArchiveDocument;
  soundId: number;
  name: string;
  player: SoundPlayer;
}

// Archive revision after each discard, keyed by archive and sound. The result stays visible
// until the archive changes again, even if the inspector remounts (the sequence inspector does
// after every edit).
const discarded = new Map<string, number>();

/** The header's Changed mark and button, plus the confirmation or result line below it.

    Returns nulls without a target or while suspended. Suspend it while the fields have changes
    to apply, since Reset and Apply take its place. */
export function useDiscardChanges(target: DiscardTarget | undefined, suspended: boolean): { actions: ReactNode; notice: ReactNode } {
  const archiveId = target?.archive.id ?? null;
  const soundId = target?.soundId ?? null;
  const revision = target?.archive.editRevision ?? null;
  const dirty = target?.archive.dirty ?? false;
  const [changes, setChanges] = useState<SoundChanges | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mounted = useMounted();
  const pending = useRef(false);
  const button = useRef<HTMLButtonElement>(null);

  // Refetch after every edit and save. Undo and redo count as edits.
  useEffect(() => {
    if (archiveId === null || soundId === null) return;
    let current = true;
    const timer = window.setTimeout(() => {
      window.desktop.getSoundChanges(archiveId, soundId).then(found => { if (current) setChanges(found); })
        .catch(() => { if (current) setChanges(null); });
    }, SETTLE_MS);
    return () => { current = false; window.clearTimeout(timer); };
  }, [archiveId, soundId, revision, dirty]);
  // The confirmation is stale once the sound or archive changes.
  useEffect(() => { setAsking(false); setError(""); }, [archiveId, soundId, revision]);
  useEffect(() => { if (suspended) setAsking(false); }, [suspended]);

  if (!target || suspended) return { actions: null, notice: null };
  const { archive, name } = target;
  // Ignore answers about an older archive state.
  const known = changes && changes.soundId === target.soundId && changes.editRevision === archive.editRevision
    && changes.dirty === archive.dirty ? changes : null;
  const offered = Boolean(known?.changed && !known.unknown);
  const done = discarded.get(`${archive.id}/${target.soundId}`) === archive.editRevision;

  function cancel(refocus: boolean) {
    setAsking(false);
    setError("");
    if (refocus) requestAnimationFrame(() => button.current?.focus());
  }

  async function discard() {
    if (!target || !known || pending.current) return;
    const { archive, soundId, player } = target;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await window.desktop.discardSoundChanges(archive.id, soundId, known.editRevision);
      if (!result || "error" in result) {
        if (mounted.current) setError(result ? result.error : "This archive is no longer available.");
        return;
      }
      if (result.discarded) {
        discarded.set(`${archive.id}/${soundId}`, result.editRevision);
        player.replay(archive.id, soundId);
      }
      if (mounted.current) { setChanges(result.changes); setAsking(false); }
    } catch (reason) {
      if (mounted.current) setError(errorMessage(reason));
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  // Esc dismisses the question instead of closing the sidebar.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    cancel(true);
  };
  const hint = [`Discard all changes to ${name} since the archive was last saved…`,
    ...(known && known.others > 0 ? [`Also for ${plural(known.others, "other sound")} that ${known.others === 1 ? "shares" : "share"} what it plays`] : [])].join("\n");

  const actions = offered && <div className={styles.actions}>
    <span className={styles.mark}>Changed</span>
    <button ref={button} type="button" className={styles.discard} aria-label={`Discard changes to ${name}`} aria-expanded={asking}
      data-asking={asking || undefined} title={hint} onClick={() => (asking ? cancel(false) : setAsking(true))}><DiscardIcon /></button>
  </div>;

  let notice: ReactNode = null;
  if (offered && asking && known) {
    notice = <div className={styles.question} role="group" aria-label="Discard changes" onKeyDown={onKeyDown}>
      <p><strong>Discard every change to {breakable(name)}</strong> since the last save?</p>
      {known.others > 0 && <p>{shared(known)}</p>}
      {known.alsoUndoes.length > 0 && <p>Also reverts dependent edits: {quoted(known.alsoUndoes)}.</p>}
      <p>Undo with {shortcut("Z")}.</p>
      {error && <p role="alert" className={styles.error}>{breakable(error)}</p>}
      <div className={styles.choices}>
        <button type="button" disabled={busy} onClick={() => cancel(true)}>Cancel</button>
        <button type="button" className={styles.confirm} disabled={busy} autoFocus onClick={() => { void discard(); }}>
          {busy ? "Discarding…" : "Discard changes"}</button>
      </div>
    </div>;
  } else if (error) {
    notice = <p role="alert" className={styles.error}>{breakable(error)}</p>;
  } else if (done && !offered) {
    notice = <p role="status" className={styles.done}>Changes discarded. Undo with {shortcut("Z")}.</p>;
  }
  return { actions, notice };
}

/** Names the other sounds that get reverted too, and what of theirs */
function shared({ others, otherNames, shared: what }: SoundChanges): ReactNode {
  const named = otherNames.map(breakable);
  const rest = others - otherNames.length;
  const names = rest > 0 ? listed([...named, plural(rest, otherNames.length ? "other sound" : "sound")])
    : named.length ? listed(named) : plural(others, "other sound");
  const them = others === 1 ? "it" : "them";
  const verb = (one: string, many: string) => (others === 1 ? one : many);
  if (what === "entry") return <>{names} {verb("plays", "play")} the same note, which goes back for {them} too.</>;
  if (what === "settings") return <>{names} {verb("changes", "change")} back with it.</>;
  return <>{names} {verb("plays", "play")} the same file, which goes back for {them} too.</>;
}

function quoted(descriptions: string[]): ReactNode {
  return listed(descriptions.map(description => <>“{breakable(description)}”</>));
}

/** Like "A, B and C" */
function listed(items: ReactNode[]): ReactNode {
  return items.map((item, index) => <Fragment key={index}>
    {index > 0 && (index === items.length - 1 ? " and " : ", ")}{item}
  </Fragment>);
}
