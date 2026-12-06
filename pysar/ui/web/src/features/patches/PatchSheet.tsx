// The patch sheet. It first shows which operations of a patch apply to the
// archive. After Apply it shows what applying did.

import {
  type ComponentType,
  type ReactElement,
  type SyntheticEvent,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ArchiveDocument } from "../../../shared/archives";
import type { PatchOutcome } from "../../../shared/sidebar";
import { closePageMenus } from "../../core/menuState";
import { count } from "../../core/wording/words";
import { breakable } from "../../ui/details/InspectorParts";
import {
  ArrowRightIcon,
  CheckIcon,
  FileIcon,
  type IconProps,
  MinusIcon,
  PencilIcon,
  PlusIcon,
  SlashCircleIcon,
} from "../../ui/icons";
import { type InlineError, inlineError } from "../../ui/notify/ErrorDetails";
import { PlatformBadge } from "../../ui/PlatformBadge";
import kit from "../../ui/sheet/Sheet.module.css";
import { Problem } from "../../ui/sheet/SheetProblem";
import { NOTHING_APPLIES } from "../history/historyWords";
import { SoundPlayerContext } from "../player/playerContext";
import styles from "./PatchSheet.module.css";
import { applyPatch } from "./patchHost";
import { changesPlayback, type PatchRequest } from "./patchRequests";
import { APPLY_FAILED, operationText, skipText } from "./patchWording";

type Phase =
  | { name: "ready" }
  | { name: "applying" }
  | { name: "done"; outcomes: PatchOutcome[] }
  | { name: "error"; problem: InlineError };

const ICONS: Record<PatchOutcome["action"], ComponentType<IconProps>> = {
  add: PlusIcon,
  remove: MinusIcon,
  set: PencilIcon,
  data: FileIcon,
  rename: ArrowRightIcon,
};

interface PatchSheetProps {
  request: PatchRequest;

  /** Null when the archive's tab has closed. */
  target: ArchiveDocument | null;
  onClose(applied: boolean): void;
}

/** Review which operations of a patch apply to the archive, then apply them. */
export function PatchSheet({ request, target, onClose }: PatchSheetProps): ReactElement {
  const [phase, setPhase] = useState<Phase>({ name: "ready" });
  const player = useContext(SoundPlayerContext);
  const layer = useRef<HTMLDialogElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const titleId = useId();
  const { preview } = request;

  useLayoutEffect(() => {
    closePageMenus();

    const element = layer.current;
    if (element && !element.open) {
      element.showModal();
    }

    sheet.current?.focus();
  }, []);

  const applied = phase.name === "done";
  const busy = phase.name === "applying";
  const shown = phase.name === "done" ? phase.outcomes : preview.outcomes;
  const applying = shown.filter(outcome => !outcome.skip);
  const skipped = shown.filter(outcome => outcome.skip);

  const close = (): void => {
    if (!busy) {
      onClose(applied);
    }
  };

  const onCancel = (event: SyntheticEvent<HTMLDialogElement>): void => {
    event.preventDefault();
    close();
  };

  async function apply(): Promise<void> {
    setPhase({ name: "applying" });
    try {
      const outcomes = await applyPatch(request.archiveId);
      setPhase({ name: "done", outcomes });

      // The same as after an edit in Details: when the patch changes how the
      // playing sound plays, the sound replays with the new data.
      const held = player?.getSnapshot();
      const sound = held?.documentId === request.archiveId ? held.sound : null;
      if (player && sound && changesPlayback(outcomes, sound.name)) {
        player.replay(request.archiveId, sound.sound_id);
      }
    } catch (reason) {
      setPhase({ name: "error", problem: inlineError(reason) });
    }
  }

  const startApply = (): void => {
    void apply();
  };

  return (
    <dialog
      ref={layer}
      className={kit.layer}
      aria-labelledby={titleId}
      onCancel={onCancel}
      onClose={() => onClose(applied)}
    >
      <div className={kit.scrim} onClick={close} />
      <section ref={sheet} className={kit.sheet} tabIndex={-1} data-size="lg" data-scroll aria-busy={busy || undefined}>
        <header className={kit.header}>
          <h2 id={titleId} className={kit.title} title={preview.name}>
            Apply {preview.name}
          </h2>
          <p className={kit.route}>
            <span>From</span>
            <PlatformBadge platform={preview.platform} />
            <ArrowRightIcon role="img" aria-label="to" />
            <span className={kit.place}>
              <span className={kit.placeName}>{target?.title ?? "Closed tab"}</span>
              {target && <PlatformBadge platform={target.platform} />}
            </span>
          </p>
        </header>

        <div className={kit.body}>
          {phase.name === "error" && (
            <Problem title={APPLY_FAILED} message={phase.problem.message} details={phase.problem.details} />
          )}
          {!applying.length && phase.name === "ready" && (
            <Problem title={null} message={NOTHING_APPLIES} tone="blocked" />
          )}
          {applying.length > 0 && (
            <Outcomes title={applied ? "Applied" : "Applies"} outcomes={applying} done={applied} />
          )}
          {skipped.length > 0 && (
            <Outcomes title={applied ? "Not applied" : "Skipped"} outcomes={skipped} done={applied} />
          )}
        </div>

        <footer className={kit.footer}>
          <div className={kit.actions}>
            {applied ? (
              <button type="button" className={kit.primary} onClick={() => onClose(true)}>
                Done
              </button>
            ) : (
              <>
                <button type="button" className={kit.button} disabled={busy} onClick={close}>
                  Cancel
                </button>
                <button
                  type="button"
                  className={kit.primary}
                  disabled={!applying.length || !target || phase.name !== "ready"}
                  onClick={startApply}
                >
                  {busy ? (
                    <>
                      <span className={kit.busy} />
                      Applying…
                    </>
                  ) : (
                    "Apply"
                  )}
                </button>
              </>
            )}
          </div>
        </footer>
      </section>
    </dialog>
  );
}

interface OutcomesProps {
  title: string;
  outcomes: PatchOutcome[];

  /** Whether the patch was applied, so the operations show as done. */
  done: boolean;
}

/** List operations under a counted heading, like the ones a patch skips. */
function Outcomes({ title, outcomes, done }: OutcomesProps): ReactElement {
  return (
    <section className={styles.group} aria-label={title}>
      <h3 className={styles.heading}>
        {title}
        <span className={styles.count}>{count(outcomes.length)}</span>
      </h3>
      <div className={`${kit.list} ${styles.list}`}>
        <ul className={kit.resultScroll}>
          {outcomes.map((outcome, index) => (
            <Outcome key={index} outcome={outcome} done={done} />
          ))}
        </ul>
      </div>
    </section>
  );
}

/**
 * Show one operation: its item's name, what it changes and why it is skipped.
 * An operation without a name changes the player limits.
 */
function Outcome({ outcome, done }: { outcome: PatchOutcome; done: boolean }): ReactElement {
  const Icon = outcomeIcon(outcome, done);
  const why = skipText(outcome);

  return (
    <li className={kit.item} data-skipped={outcome.skip ? "" : undefined}>
      <Icon className={styles.icon} />
      <span className={kit.itemName}>
        <span className={kit.name}>{outcome.name ? breakable(outcome.name) : "Player limits"}</span>
        {outcome.name && <span className={styles.what}>{operationText(outcome)}</span>}
        {outcome.notes.length > 0 && (
          <ul className={styles.notes}>
            {outcome.notes.map(note => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
      </span>
      <span className={kit.itemEnd}>
        {why && (
          <span className={styles.why} title={why}>
            {why}
          </span>
        )}
      </span>
    </li>
  );
}

/**
 * Pick an operation's icon. A skipped operation shows a slash and an applied
 * one shows a check. Before applying, the icon shows the operation's action.
 */
function outcomeIcon(outcome: PatchOutcome, done: boolean): ComponentType<IconProps> {
  if (outcome.skip) {
    return SlashCircleIcon;
  }

  return done ? CheckIcon : ICONS[outcome.action];
}
