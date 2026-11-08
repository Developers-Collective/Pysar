import {
  useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import type { ArchiveDocument } from "../../shared/archives";
import type { PasteArchive, PastePlan, TransferSound } from "../../shared/pasting";
import { errorMessage, shortcut } from "../common";
import { WarningIcon } from "../icons";
import { closePageMenus } from "../shell/menuState";
import { SoundPlayerContext } from "../sounds/playerContext";
import { RevealSoundContext } from "../sounds/revealSound";
import type { PasteRequest } from "./pasteRequests";
import { canConfirm, cantGoIn, going, includedChoices, pasteOptions, type SheetChoices } from "./pasteChoices";
import { failedSounds, refusalTitle } from "./pasteRetry";
import { changedSince, initialSheet, pasteToken, planOutdated, reduceSheet, type SheetState } from "./pasteSheetModel";
import { accentKind, confirmLabel, hasOptions, pasteKind, pasteVerbs, progressShown, readyNote, resultCounts, sheetTitle } from "./pasteWording";
import type { Point, Proximity } from "./stackMagnet";
import { laysOutTracks, streamTrackLimit } from "./streamLayout";
import { DropWell, type WellStatus } from "./DropWell";
import { Options } from "./Options";
import { ResultList } from "./ResultList";
import { RetryPanel } from "./RetryPanel";
import { SequenceTracksStore } from "./sequenceTracks";
import { FlowArrow, PendingList, Problem, Route } from "./SheetParts";
import { SoundStack, type StackSound } from "./SoundStack";
import { SoundTable } from "./SoundTable";
import { SheetTracksContext, type SheetTracks } from "./StreamTracksPanel";
import { TrackAudition } from "./trackAudition";
import styles from "./PasteSheet.module.css";

// The paste sheet: a modal that plans a paste, lets the user adjust it and runs it.
//
// The stage works like a DMG installer. Drag the card stack onto the target's well, or
// press the button or Return. Below it, SoundTable holds per-sound choices and Options the
// global ones. After the paste it lists results and offers retries for sounds that failed.
// The sheet replans quietly when the target or source changes while it's open. State
// transitions live in pasteSheetModel.ts, the user's choices in pasteChoices.ts.

// Time for all cards to fly into the well, staggered starts included. Results wait for it
// even if the host is faster.
const FLY_MS = 780;
const LEAVE_MS = 150;

interface PasteSheetProps {
  request: PasteRequest;
  /** Null once the target's tab closed. */
  target: ArchiveDocument | null;
  /** Null unless the source is open in this window. */
  source?: ArchiveDocument | null;
  /** The paste started. From now on the sheet stays until closed, even if new requests come in. */
  onStarted(): void;
  onClose(): void;
}

const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
const wait = (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve, ms));

/** Offset from the stack's center to the well's center. */
function flightOf(stack: HTMLElement | null, well: HTMLElement | null): Point | null {
  if (!stack || !well) return null;
  const from = stack.getBoundingClientRect(), to = well.getBoundingClientRect();
  return { x: to.left + to.width / 2 - (from.left + from.width / 2), y: to.top + to.height / 2 - (from.top + from.height / 2) };
}

/** The stack's cards: the chosen sounds with the type each becomes, or the transfer while
    planning. quiet means nothing is chosen. The stack then shows the sounds that could
    go, faded. */
function stackOf(state: SheetState, transfer: readonly TransferSound[]): { sounds: StackSound[]; quiet: boolean } {
  if (!state.plan || !state.choices) return { sounds: [...transfer], quiet: false };
  const { plan, choices } = state;
  if (cantGoIn(plan)) {
    const could = going(plan);
    return { sounds: could.length ? could : plan.sounds, quiet: false };
  }
  const chosen = includedChoices(plan, choices);
  if (!chosen.length) return { sounds: going(plan), quiet: true };
  return { sounds: chosen.map(({ sound, choice }) => ({ name: sound.name, soundType: sound.soundType, becomes: choice.kind })), quiet: false };
}

/** Plans, confirms and runs one paste request, then shows the results. */
export function PasteSheet({ request, target, source = null, onStarted, onClose }: PasteSheetProps) {
  const [state, dispatch] = useReducer(reduceSheet, initialSheet);
  const [proximity, setProximity] = useState<Proximity>("far");
  const [flight, setFlight] = useState<Point | null>(null);
  // Keys the stack so each attempt deals a fresh one.
  const [attempt, setAttempt] = useState(0);
  // Change Options… on the results opens the options section.
  const [optionsWanted, setOptionsWanted] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const layer = useRef<HTMLDialogElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const stack = useRef<HTMLDivElement>(null);
  const well = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const closing = useRef(false);
  const reveal = useContext(RevealSoundContext);
  const player = useContext(SoundPlayerContext);
  // Track lists for sequences becoming streams, and solo playback through the window's
  // player. borrow() keeps the source playable even when it belongs to another window.
  const [tracksStore] = useState(() => new SequenceTracksStore(request.transfer.sourceId,
    (id, soundId) => window.desktop.getSequenceTracks(id, soundId)));
  const audition = useMemo(() => player ? new TrackAudition(player, request.transfer.sourceId,
    (id, soundId) => window.desktop.getSoundRow(id, soundId)) : null, [player, request.transfer.sourceId]);
  useEffect(() => player?.borrow(request.transfer.sourceId), [player, request.transfer.sourceId]);
  const tracksOutdated = useSyncExternalStore(tracksStore.subscribe, tracksStore.isOutdated);
  const sheetTracks = useMemo<SheetTracks>(() => ({ store: tracksStore, audition }), [tracksStore, audition]);
  // Open track panels by sound id. They stay open across replans and retries.
  const [openTracks, setOpenTracks] = useState<ReadonlySet<number>>(() => new Set());
  const toggleTracks = useCallback((soundId: number) => setOpenTracks(old => {
    const next = new Set(old);
    if (!next.delete(soundId)) next.add(soundId);
    return next;
  }), []);
  const titleId = useId();
  const revision = target?.editRevision ?? null;
  const latestRevision = useRef(revision);
  latestRevision.current = revision;
  const sourceRevision = source?.editRevision ?? null;
  const { phase, plan } = state;

  // Layout effect so the store drops stale track lists before the rows request theirs.
  useLayoutEffect(() => {
    if (plan) tracksStore.revise(plan.sourceRevision);
  }, [plan, tracksStore]);
  useLayoutEffect(() => { audition?.revise(sourceRevision); }, [audition, sourceRevision]);

  // showModal makes the rest of the window inert. gui_lib's chrome.js also skips window
  // dragging from the title bar while a <dialog> is open. Close page menus first, since ⌘V
  // or a drop from another window can arrive with one open.
  useLayoutEffect(() => {
    closePageMenus();
    const element = layer.current;
    if (element && !element.open) element.showModal();
    sheet.current?.focus();
  }, []);

  // Plan on open and again on Try Again.
  useEffect(() => {
    if (phase !== "planning") return;
    let current = true;
    window.desktop.planPaste(request.targetId, request.transfer).then(
      answer => { if (current) dispatch({ type: "planned", answer }); },
      (reason: unknown) => { if (current) dispatch({ type: "failed", message: errorMessage(reason) }); });
    return () => { current = false; };
  }, [phase, request]);

  // Replan quietly when the target or source changed, keeping the user's choices. Otherwise
  // the host would refuse the paste on confirm. Source changes are seen through its tab's
  // editRevision, or through track lists from a newer revision.
  const stale = state.phase === "ready" && (planOutdated(state.plan, target, source) || tracksOutdated);
  const safeMode = target?.safeMode;
  useEffect(() => {
    if (!stale) return;
    let current = true;
    const timer = window.setTimeout(() => {
      window.desktop.planPaste(request.targetId, request.transfer).then(
        answer => { if (current) dispatch({ type: "planned", answer }); }, () => {});
    }, 80);
    return () => { current = false; window.clearTimeout(timer); };
  }, [stale, revision, safeMode, sourceRevision, tracksOutdated, request]);

  // Subscribe up front so no progress is missed between confirm and a later effect. The
  // reducer filters by token.
  useEffect(() => window.desktop.onPasteProgress(progress => dispatch({ type: "progress", progress })), []);

  useEffect(() => () => {
    tracksStore.cancel();
    audition?.stop();
  }, [tracksStore, audition]);

  // Focus the primary button so Return continues, unless the user already focused something
  // else in the sheet.
  useEffect(() => {
    if (phase === "planning") return;
    if (phase === "running") { sheet.current?.focus(); return; }
    const active = document.activeElement;
    const free = !active || active === document.body || active === sheet.current || active === layer.current
      || (active instanceof HTMLButtonElement && active.disabled) || !layer.current?.contains(active);
    if (free || phase === "done" || phase === "error") primary.current?.focus();
  }, [phase]);

  /** Closes the sheet. after runs once the window is no longer inert. */
  function close(after?: () => void) {
    if (closing.current || phase === "running") return;
    closing.current = true;
    audition?.stop();
    const finish = () => {
      layer.current?.close();
      onClose();
      after?.();
    };
    if (reducedMotion()) finish();
    else {
      setLeaving(true);
      window.setTimeout(finish, LEAVE_MS);
    }
  }

  /** Starts the paste from the button, Return or a drop on the well. Returns whether it started. */
  function confirm(): boolean {
    if (state.phase !== "ready" || !canConfirm(state.plan, state.choices) || closing.current) return false;
    const { plan, choices } = state;
    const token = pasteToken();
    // The paste holds the source's lock. A playing track or pending track request would
    // block on it.
    audition?.stop();
    tracksStore.cancel();
    setFlight(flightOf(stack.current, well.current));
    dispatch({ type: "start", token });
    onStarted();
    void paste(plan, choices, token);
    return true;
  }

  async function paste(plan: PastePlan, choices: SheetChoices, token: string) {
    const landed = wait(reducedMotion() ? 0 : FLY_MS);
    try {
      const result = await window.desktop.pasteSounds(plan.target.id, request.transfer, pasteOptions(plan, choices), plan.editRevision, token,
        plan.sourceRevision);
      await landed;
      dispatch({ type: "pasted", result, changed: "error" in result && changedSince(result, plan, latestRevision.current) });
    } catch (reason) {
      await landed;
      dispatch({ type: "failed", message: errorMessage(reason) });
    }
  }

  function dealAgain() {
    setFlight(null);
    setProximity("far");
    setAttempt(old => old + 1);
  }

  function tryAgain() {
    dealAgain();
    dispatch({ type: "replan" });
  }

  /** Returns to the sheet with only the failed sounds, as kind (Port as Stream) or with
      their old choices (Change Options…, kind null).

      It doesn't paste right away. A new type can mean a different player and groups and a
      sample format. The user should see those first, and Return still pastes in one step. */
  function retry(kind: string | null) {
    dealAgain();
    setOptionsWanted(kind === null);
    dispatch({ type: "retry", kind });
  }

  const firstPasted = state.phase === "done" ? state.sounds.find(sound => sound.newSoundId !== null) ?? null : null;

  async function showInList() {
    if (!plan || !reveal || !firstPasted || firstPasted.newSoundId === null) return;
    const id = plan.target.id;
    const row = await window.desktop.getSoundRow(id, firstPasted.newSoundId).catch(() => null);
    // Reveal after closing so the list can take focus.
    close(() => { if (row) reveal(id, row); });
  }

  // Return on the sheet itself or in a text field (a new player's name) presses the primary
  // button. Other controls keep their own Return handling.
  function onKeyDown(event: ReactKeyboardEvent) {
    if (event.key !== "Enter" || event.defaultPrevented || event.nativeEvent.isComposing) return;
    const field = event.target instanceof HTMLInputElement && event.target.type === "text";
    if (!field && event.target !== sheet.current && event.target !== layer.current) return;
    event.preventDefault();
    primary.current?.click();
  }

  const kind = plan ? pasteKind(plan) : null;
  const confirmable = state.phase === "ready" && canConfirm(state.plan, state.choices);
  const archive: PasteArchive | null = plan?.target
    ?? (target ? { id: target.id, title: target.title, platform: target.platform, inner: target.inner } : null);
  const title = sheetTitle(state, request.transfer.sounds);
  const changedTitle = state.phase === "error" && state.plan && state.changedArchive === state.plan.source.id ? state.plan.source.title
    : archive?.title ?? "The archive";
  const counts = state.phase === "done" ? resultCounts(state.sounds) : null;
  const wellStatus: WellStatus = phase === "planning" ? "planning" : phase === "running" ? "running"
    : phase === "done" ? (counts?.pasted ? "done" : "failed") : phase === "error" ? "failed" : confirmable ? "ready"
      : plan && cantGoIn(plan) ? "blocked" : "idle";
  const cards = stackOf(state, request.transfer.sounds);
  // One accent for the whole sheet: the majority sound type's color.
  const accent = accentKind(cards.sounds);
  const note = state.phase === "ready" ? readyNote(state.plan, state.choices) : null;
  // No retries once the target's tab closed. When nothing went in, the retry is the primary action.
  const failed = target ? failedSounds(state) : [];
  const stuck = failed.length > 0 && (state.phase === "error" || counts?.pasted === 0);
  // Widen the sheet while a multi-track panel is open.
  const wide = (state.phase === "ready" || state.phase === "running") && state.plan.sounds.some((sound, index) => {
    const choice = state.choices.sounds[index];
    return choice !== undefined && openTracks.has(sound.soundId) && laysOutTracks(sound, choice) && streamTrackLimit(state.plan) > 1;
  });

  return (
    <dialog
      ref={layer}
      className={styles.layer}
      aria-labelledby={titleId}
      data-leaving={leaving || undefined}
      onCancel={(event) => { event.preventDefault(); close(); }}
      // A second Escape with no click in between closes the dialog even though onCancel
      // prevents it. Reopen it while pasting.
      onClose={() => {
        if (closing.current) return;
        if (phase === "running") layer.current?.showModal();
        else { closing.current = true; onClose(); }
      }}
      onKeyDown={onKeyDown}
    >
      <div className={styles.scrim} onClick={() => close()} />
      <SheetTracksContext.Provider value={sheetTracks}>
      <section ref={sheet} className={styles.sheet} tabIndex={-1} data-phase={phase} data-variant={request.variant} data-mode={kind ?? undefined}
        data-accent={accent ?? undefined} data-wide={wide || undefined} aria-busy={phase === "planning" || phase === "running" || undefined}>
        <header className={styles.header}>
          <h2 id={titleId} className={styles.title} title={title}>{title}</h2>
          <Route plan={plan} target={archive} />
        </header>

        <div className={styles.stage} data-platform={archive?.platform} data-proximity={phase === "ready" ? proximity : "far"}>
          <div className={styles.stackCell}>
            <SoundStack key={attempt} sounds={cards.sounds} platform={plan?.source.platform ?? null} stackRef={stack} well={well}
              draggable={confirmable && !leaving} hint={request.variant === "drag" && confirmable} quiet={cards.quiet} flight={flight}
              onProximity={setProximity} onDrop={confirm} />
          </div>
          <div className={styles.flowCell}>
            <FlowArrow plan={plan} choices={state.choices} phase={phase} confirmable={confirmable} />
          </div>
          <div className={styles.wellCell}>
            <DropWell platform={archive?.platform ?? null} title={archive?.title ?? ""} status={wellStatus}
              proximity={phase === "ready" ? proximity : "far"} tileRef={well}
              progress={state.phase === "running" ? progressShown(state.progress) : null} />
          </div>
        </div>

        <div className={styles.body}>
          {state.phase === "error" && <Problem title={state.retry ? `${changedTitle} changed` : null} message={state.message} />}
          {state.phase === "ready" && state.plan.blocked && <Problem title={null} message={state.plan.blocked} tone="blocked" />}
          {state.phase === "ready" && state.earlier?.refusal && <Problem title={refusalTitle(state.plan)} message={state.earlier.refusal} tone="earlier" />}
          {state.phase === "planning" && <PendingList sounds={request.transfer.sounds} />}
          {(state.phase === "ready" || state.phase === "running") && (
            <SoundTable plan={state.plan} choices={state.choices} progress={state.phase === "running" ? state.progress : null}
              earlier={state.phase === "ready" ? state.earlier : undefined} openTracks={openTracks} onToggleTracks={toggleTracks}
              dispatch={dispatch} />
          )}
          {state.phase === "done" && <ResultList plan={state.plan} choices={state.choices} sounds={state.sounds} />}
          {failed.length > 0 && state.plan && (
            <RetryPanel plan={state.plan} failed={failed} stuck={stuck} firstRef={stuck ? primary : undefined} onRetry={retry} />
          )}
          {state.phase === "ready" && hasOptions(state.plan, state.choices) && (
            <Options plan={state.plan} choices={state.choices} opened={optionsWanted} dispatch={dispatch} />
          )}
        </div>

        <footer className={styles.footer}>
          <div className={styles.note}>
            {note && <span className={styles.readyNote} role="status"><WarningIcon />{note}</span>}
            {state.phase === "done" && counts && counts.pasted > 0 && (
              <span className={styles.undo}>Undo: Edit ▸ Undo {state.description} <kbd className={styles.kbd}>{shortcut("Z")}</kbd></span>
            )}
          </div>
          <div className={styles.actions}>
            {state.phase === "done" ? <>
              {/* With nothing pasted there's no Show in List, and Done isn't primary. */}
              {firstPasted && <button type="button" className={styles.button} disabled={!reveal} onClick={() => { void showInList(); }}>Show in list</button>}
              <button ref={stuck ? undefined : primary} type="button" className={stuck ? styles.button : styles.primary} onClick={() => close()}>Done</button>
            </> : state.phase === "error" ? <>
              <button ref={state.retry || stuck ? undefined : primary} type="button" className={state.retry || stuck ? styles.button : styles.primary}
                onClick={() => close()}>Close</button>
              {state.retry && <button ref={primary} type="button" className={styles.primary} onClick={tryAgain}>Retry</button>}
            </> : <>
              <button type="button" className={styles.button} disabled={phase === "running"} onClick={() => close()}>Cancel</button>
              <button ref={primary} type="button" className={styles.primary} disabled={!confirmable} onClick={confirm}>
                {state.phase === "running" ? <><span className={styles.busy} />{pasteVerbs(state.plan).doing}…</>
                  : state.phase === "ready" ? confirmLabel(state.plan, request.variant) : "Paste"}
              </button>
            </>}
          </div>
        </footer>
      </section>
      </SheetTracksContext.Provider>
    </dialog>
  );
}
