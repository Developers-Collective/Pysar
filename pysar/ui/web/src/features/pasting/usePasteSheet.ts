import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ArchiveDocument } from "../../../shared/archives";
import type { PasteArchive, PastePlan } from "../../../shared/pasting";
import { closePageMenus } from "../../core/menuState";
import { RevealSoundContext } from "../../core/workspace/revealSound";
import { inlineError } from "../../ui/notify/ErrorDetails";
import { errorToast, showToast } from "../../ui/notify/Toasts";
import { SoundPlayerContext } from "../player/playerContext";
import type { WellStatus } from "./DropWell";
import { FLY_MS, flightOf, LEAVE_MS, reducedMotion, wait } from "./pasteAnimation";
import { canConfirm, cantGoIn, pasteOptions, type SheetChoices } from "./pasteChoices";
import { getSequenceTracks, getSoundRow, planPaste, startPasteJob } from "./pasteHost";
import { keepPasteJob, type PasteRequest } from "./pasteRequests";
import { failedSounds } from "./pasteRetry";
import { changedSince, initialSheet, pasteToken, planOutdated, reduceSheet, type SheetState } from "./pasteSheetModel";
import { stackOf } from "./pasteStackModel";
import { pasteKind, readyNote, resultCounts, sheetTitle } from "./pasteWords";
import { SequenceTracksStore } from "./sequenceTracks";
import type { Point, Proximity } from "./stackMagnet";
import { TrackAudition } from "./trackAudition";
import type { SheetTracks } from "./trackPanelContext";
import { type FollowedJob, usePasteJob } from "./usePasteJob";

/** Pending sound transfer and the target/source archives for PasteSheet. */
export interface PasteSheetProps {
  request: PasteRequest;
  target: ArchiveDocument | null;
  source?: ArchiveDocument | null;
  onStarted(): void;
  onClose(): void;
}

/** Derive display values for PasteSheet from its current state and props. */
export function pasteSheetView(state: SheetState, request: PasteRequest, target: ArchiveDocument | null) {
  const { phase, plan } = state;
  const confirmable = state.phase === "ready" && canConfirm(state.plan, state.choices);
  const archive: PasteArchive | null =
    plan?.target ??
    (target ? { id: target.id, title: target.title, platform: target.platform, inner: target.inner } : null);
  const counts = state.phase === "done" ? resultCounts(state.sounds) : null;
  const wellStatus: WellStatus =
    phase === "planning"
      ? "planning"
      : phase === "running"
        ? "running"
        : phase === "done"
          ? counts?.pasted
            ? "done"
            : "failed"
          : phase === "error"
            ? "failed"
            : confirmable
              ? "ready"
              : plan && cantGoIn(plan)
                ? "blocked"
                : "idle";
  const cards = stackOf(state, request.transfer.sounds);
  const failed = target ? failedSounds(state) : [];
  const stuck = failed.length > 0 && (state.phase === "error" || counts?.pasted === 0);

  return {
    phase,
    plan,
    kind: plan ? pasteKind(plan) : null,
    confirmable,
    archive,
    title: sheetTitle(state, request.transfer.sounds),
    changedName:
      state.phase === "error" && state.plan && state.changedArchive === state.plan.source.id
        ? state.plan.source.title
        : (archive?.title ?? "The archive"),
    counts,
    wellStatus,
    cards,
    note: state.phase === "ready" ? readyNote(state.plan, state.choices) : null,
    failed,
    stuck,
    firstPasted: state.phase === "done" ? (state.sounds.find(sound => sound.newSoundId !== null) ?? null) : null,
  };
}

/**
 * Plan, confirm and track background execution for one paste request.
 *
 * Automatically replans while ready if the source or target archive changes.
 */
export function usePasteSheet({ request, target, source = null, onStarted, onClose }: PasteSheetProps) {
  const [state, dispatch] = useReducer(reduceSheet, request.finished ?? initialSheet);
  const [proximity, setProximity] = useState<Proximity>("far");
  const [flight, setFlight] = useState<Point | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [optionsWanted, setOptionsWanted] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [followed, setFollowed] = useState<FollowedJob | null>(null);

  const layer = useRef<HTMLDialogElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const stack = useRef<HTMLDivElement>(null);
  const well = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const closing = useRef(false);

  const reveal = useContext(RevealSoundContext);
  const player = useContext(SoundPlayerContext);

  // Borrow the source archive in the window's player so sequence tracks remain
  // playable even when dragged from another Pysar window.
  const [tracksStore] = useState(() => new SequenceTracksStore(request.transfer.sourceId, getSequenceTracks));
  const audition = useMemo(
    () => (player ? new TrackAudition(player, request.transfer.sourceId, getSoundRow) : null),
    [player, request.transfer.sourceId],
  );

  useEffect(() => player?.borrow(request.transfer.sourceId), [player, request.transfer.sourceId]);
  const tracksOutdated = useSyncExternalStore(tracksStore.subscribe, tracksStore.isOutdated);
  const sheetTracks = useMemo<SheetTracks>(() => ({ store: tracksStore, audition }), [tracksStore, audition]);

  const [openTracks, setOpenTracks] = useState<ReadonlySet<number>>(() => new Set());
  const toggleTracks = useCallback((soundId: number) => {
    setOpenTracks(old => {
      const next = new Set(old);
      if (!next.delete(soundId)) {
        next.add(soundId);
      }

      return next;
    });
  }, []);

  const titleId = useId();
  const revision = target?.editRevision ?? null;
  const latestRevision = useRef(revision);
  latestRevision.current = revision;
  const sourceRevision = source?.editRevision ?? null;
  const { phase, plan } = state;

  // Clear stale track lists in a layout effect before row effects read them.
  useLayoutEffect(() => {
    if (plan) {
      tracksStore.revise(plan.sourceRevision);
    }
  }, [plan, tracksStore]);

  useLayoutEffect(() => {
    audition?.revise(sourceRevision);
  }, [audition, sourceRevision]);

  // Dismiss any open page menu before showModal() makes the window inert.
  useLayoutEffect(() => {
    closePageMenus();
    const element = layer.current;
    if (element && !element.open) {
      element.showModal();
    }
    sheet.current?.focus();
  }, []);

  useEffect(() => {
    if (phase !== "planning") {
      return;
    }

    let active = true;
    void planPaste(request.targetId, request.transfer).then(
      answer => {
        if (active) {
          dispatch({ type: "planned", answer });
        }
      },
      (reason: unknown) => {
        if (active) {
          dispatch({ type: "failed", ...inlineError(reason) });
        }
      },
    );

    return () => {
      active = false;
    };
  }, [phase, request]);

  const stale = state.phase === "ready" && (planOutdated(state.plan, target, source) || tracksOutdated);

  useEffect(() => {
    if (!stale) {
      return;
    }

    let active = true;
    const timer = window.setTimeout(() => {
      void planPaste(request.targetId, request.transfer).then(
        answer => {
          if (active) {
            dispatch({ type: "planned", answer });
          }
        },
        () => {},
      );
    }, 80);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [stale, revision, sourceRevision, tracksOutdated, request]);

  useEffect(
    () => () => {
      tracksStore.cancel();
      audition?.stop();
    },
    [tracksStore, audition],
  );

  useEffect(() => {
    if (phase === "planning") {
      return;
    }

    if (phase === "running") {
      sheet.current?.focus();
      return;
    }

    const active = document.activeElement;
    const free =
      !active ||
      active === document.body ||
      active === sheet.current ||
      active === layer.current ||
      (active instanceof HTMLButtonElement && active.disabled) ||
      !layer.current?.contains(active);
    if (free || phase === "done" || phase === "error") {
      primary.current?.focus();
    }
  }, [phase]);

  function close(after?: () => void): void {
    if (closing.current) {
      return;
    }

    closing.current = true;
    audition?.stop();

    const finish = (): void => {
      layer.current?.close();
      onClose();
      after?.();
    };

    if (reducedMotion()) {
      finish();
    } else {
      setLeaving(true);
      window.setTimeout(finish, LEAVE_MS);
    }
  }

  /**
   * Start the paste job and show its outcome. Pass flying when the cards fly
   * into the well. The outcome then waits until they have landed.
   */
  async function runPasteJob(
    readyPlan: PastePlan,
    choices: SheetChoices,
    token: string,
    flying: boolean,
  ): Promise<void> {
    const landed = wait(flying && !reducedMotion() ? FLY_MS : 0);

    try {
      const started = await startPasteJob(
        readyPlan.target.id,
        request.transfer,
        pasteOptions(readyPlan, choices),
        readyPlan.editRevision,
        readyPlan.sourceRevision,
      );
      await landed;

      if ("error" in started) {
        if (closing.current) {
          showToast(errorToast(started));
        } else {
          dispatch({
            type: "pasted",
            result: started,
            changed: changedSince(started, readyPlan, latestRevision.current),
          });
        }
        return;
      }

      keepPasteJob(started.jobId, request, readyPlan, choices);
      setFollowed({ jobId: started.jobId, token });
    } catch (reason) {
      await landed;
      if (closing.current) {
        showToast(errorToast(reason));
      } else {
        dispatch({ type: "failed", ...inlineError(reason) });
      }
    }
  }

  function confirm(): boolean {
    if (state.phase !== "ready" || !canConfirm(state.plan, state.choices) || closing.current) {
      return false;
    }

    const { plan: readyPlan, choices } = state;
    const token = pasteToken();

    // Stop track audition and pending track fetches before starting the paste
    // so neither contends for the source archive's lock.
    audition?.stop();
    tracksStore.cancel();

    // A paste from the keyboard shows no stage, so no cards fly.
    const offset = flightOf(stack.current, well.current);
    setFlight(offset);
    dispatch({ type: "start", token });
    onStarted();
    void runPasteJob(readyPlan, choices, token, offset !== null);

    return true;
  }

  usePasteJob(followed, dispatch, close);

  function dealAgain(): void {
    setFlight(null);
    setProximity("far");
    setAttempt(old => old + 1);
  }

  function tryAgain(): void {
    dealAgain();
    dispatch({ type: "replan" });
  }

  function retry(kind: string | null): void {
    dealAgain();
    setOptionsWanted(kind === null);
    dispatch({ type: "retry", kind });
  }

  async function showInList(soundId: number | null): Promise<void> {
    if (!plan || !reveal || soundId === null) {
      return;
    }

    const id = plan.target.id;
    const row = await getSoundRow(id, soundId).catch(() => null);
    close(() => {
      if (row) {
        reveal(id, row);
      }
    });
  }

  function onKeyDown(event: ReactKeyboardEvent): void {
    if (event.key !== "Enter" || event.defaultPrevented || event.nativeEvent.isComposing) {
      return;
    }

    const field = event.target instanceof HTMLInputElement && event.target.type === "text";
    if (!field && event.target !== sheet.current && event.target !== layer.current) {
      return;
    }

    event.preventDefault();
    primary.current?.click();
  }

  return {
    state,
    dispatch,
    titleId,
    proximity,
    setProximity,
    flight,
    attempt,
    optionsWanted,
    leaving,
    refs: { layer, sheet, stack, well, primary, closing },
    canReveal: Boolean(reveal),
    sheetTracks,
    openTracks,
    toggleTracks,
    close,
    confirm,
    tryAgain,
    retry,
    showInList,
    onKeyDown,
  };
}
