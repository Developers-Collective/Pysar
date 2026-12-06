// The Repair sheet: what pysar_core's diagnosis found in an archive, grouped
// by how sure each fix is. Repair makes one edit and its toast offers Undo.
// Esc closes the sheet and Enter presses the primary button.

import {
  type KeyboardEvent,
  type ReactElement,
  type RefObject,
  type SyntheticEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
} from "react";
import type { ArchiveDocument } from "../../../shared/archives";
import { closePageMenus } from "../../core/menuState";
import { CheckCircleIcon } from "../../ui/icons";
import { PlatformBadge } from "../../ui/PlatformBadge";
import kit from "../../ui/sheet/Sheet.module.css";
import { Problem } from "../../ui/sheet/SheetProblem";
import { Group } from "./RepairGroup";
import styles from "./RepairSheet.module.css";
import { canRepair, checkSummary, offersOriginal, repairGroups, repairLabel } from "./repairModel";
import type { RepairRequest } from "./repairRequests";
import { CHECK_FAILED, NO_PROBLEMS, READ_ONLY, REPAIR_FAILED } from "./repairWords";
import { type Repair, useRepair } from "./useRepair";

interface RepairSheetProps {
  request: RepairRequest;

  /** Null when this window has no tab for the archive. */
  archive: ArchiveDocument | null;
  onClose(): void;
}

/**
 * Check an archive and repair the problems that the user chooses.
 *
 * The sheet checks the archive when it opens and groups the findings by how
 * sure each fix is. Repair applies the chosen fixes as one edit.
 *
 * A tab opened by Try to repair can arrive just after the sheet. Until then,
 * archive is null.
 */
export function RepairSheet({ request, archive, onClose }: RepairSheetProps): ReactElement {
  const repair = useRepair(request.archiveId, onClose);
  const { phase, check } = repair;
  const layer = useRef<HTMLDialogElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const id = useId();

  useLayoutEffect(() => {
    closePageMenus();

    const element = layer.current;
    if (element && !element.open) {
      element.showModal();
    }

    sheet.current?.focus();
  }, []);

  // A file dialog or a disabled button leaves the focus outside the sheet.
  // Moving the focus back to the sheet makes Enter and Tab work again.
  useEffect(() => {
    const element = sheet.current;
    if (phase.name === "ready" && element && !element.contains(document.activeElement)) {
      element.focus();
    }
  }, [phase]);

  const close = (): void => {
    if (phase.name !== "repairing") {
      onClose();
    }
  };

  const onCancel = (event: SyntheticEvent<HTMLDialogElement>): void => {
    event.preventDefault();
    close();
  };

  // Enter on the sheet or a checkbox presses the primary button. Other buttons
  // keep their own Enter.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== "Enter" || event.defaultPrevented || event.nativeEvent.isComposing) {
      return;
    }

    const box = event.target instanceof HTMLInputElement && event.target.type === "checkbox";
    if (!box && event.target !== sheet.current) {
      return;
    }

    event.preventDefault();
    primary.current?.click();
  };

  const summary = checkSummary(check, phase.name === "failed");
  const groups = check ? repairGroups(check.findings) : [];

  return (
    <dialog ref={layer} className={kit.layer} aria-labelledby={`${id}-title`} onCancel={onCancel} onClose={onClose}>
      <div className={kit.scrim} onClick={close} />
      <section
        ref={sheet}
        className={kit.sheet}
        tabIndex={-1}
        data-size="lg"
        data-scroll
        aria-busy={repair.busy || undefined}
        onKeyDown={onKeyDown}
      >
        <header className={kit.header}>
          <h2 id={`${id}-title`} className={kit.title}>
            Check archive
          </h2>
          <p className={kit.route}>
            <span className={kit.place}>
              <span className={kit.placeName}>{archive?.title ?? "Closed tab"}</span>
              {archive && <PlatformBadge platform={archive.platform} />}
            </span>
            {summary && <span aria-live="polite">{summary}</span>}
          </p>
        </header>

        <div className={kit.body}>
          {phase.name === "failed" && (
            <Problem title={CHECK_FAILED} message={phase.problem.message} details={phase.problem.details} />
          )}
          {phase.name === "ready" && phase.problem && (
            <Problem title={REPAIR_FAILED} message={phase.problem.message} details={phase.problem.details} />
          )}
          {check?.readOnly && check.findings.length > 0 && <Problem title={null} message={READ_ONLY} tone="blocked" />}
          {check && !check.findings.length && (
            <p className={styles.empty} role="status">
              <CheckCircleIcon />
              {NO_PROBLEMS}
            </p>
          )}
          {check &&
            groups.map(group => (
              <Group
                key={group.name}
                group={group}
                check={check}
                chosen={repair.chosen}
                disabled={repair.busy}
                onChoose={repair.choose}
              />
            ))}
        </div>

        <RepairFooter repair={repair} primary={primary} onClose={close} />
      </section>
    </dialog>
  );
}

interface RepairFooterProps {
  repair: Repair;

  /** The button that Enter presses. */
  primary: RefObject<HTMLButtonElement | null>;
  onClose(): void;
}

/**
 * Offer Choose original archive when an original can restore lost values.
 * Then show Done when nothing is left to repair, or Cancel and Repair.
 */
function RepairFooter({ repair, primary, onClose }: RepairFooterProps): ReactElement {
  const { phase, check, ids, busy } = repair;
  const repairing = phase.name === "repairing";
  const done = phase.name === "failed" || (check !== null && !canRepair(check));

  const apply = (): void => {
    void repair.apply();
  };

  return (
    <footer className={kit.footer}>
      {check && offersOriginal(check) && (
        <div className={styles.original}>
          <button type="button" className={kit.button} disabled={busy} onClick={repair.chooseOriginal}>
            Choose original archive…
          </button>
          {check.original && (
            <span className={styles.originalName} title={check.original}>
              {"Original: "}
              {check.original}
            </span>
          )}
        </div>
      )}
      <div className={kit.actions}>
        {done ? (
          <button ref={primary} type="button" className={kit.primary} onClick={onClose}>
            Done
          </button>
        ) : (
          <>
            <button type="button" className={kit.button} disabled={repairing} onClick={onClose}>
              Cancel
            </button>
            <button ref={primary} type="button" className={kit.primary} disabled={!ids.length || busy} onClick={apply}>
              {repairing ? (
                <>
                  <span className={kit.busy} />
                  Repairing…
                </>
              ) : (
                repairLabel(ids.length)
              )}
            </button>
          </>
        )}
      </div>
    </footer>
  );
}
