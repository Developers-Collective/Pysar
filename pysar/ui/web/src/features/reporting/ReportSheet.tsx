import {
  type ReactElement,
  type SyntheticEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { closePageMenus } from "../../core/menuState";
import { type ReportContext, setReporter } from "../../core/problemReports";
import { revealLabel } from "../../core/wording/words";
import { errorToast, showToast } from "../../ui/notify/Toasts";
import kit from "../../ui/sheet/Sheet.module.css";
import { Problem } from "../../ui/sheet/SheetProblem";
import { formatSize } from "../waves/wavesModel";
import styles from "./ReportSheet.module.css";
import { discardReport, type ReportDraft, revealReport } from "./reportHost";
import { closeReport, currentReportRequest, openReport, subscribeReportRequests } from "./reportRequests";
import { COLLECTING, DEVELOPER, fileLabel, HOW_IT_WORKS, REPORT_TITLE, SAVED_TITLE, SEND_TO } from "./reportWords";
import { useReport } from "./useReport";

/**
 * Show the report sheet when a report is requested.
 *
 * While mounted, shared widgets like error toasts can offer Report too.
 */
export function ReportSheetHost(): ReactElement | null {
  const request = useSyncExternalStore(subscribeReportRequests, currentReportRequest);

  useEffect(() => {
    return setReporter(openReport);
  }, []);

  if (!request) {
    return null;
  }

  return <ReportSheet key={request.nonce} context={request.context} onClose={() => closeReport(request)} />;
}

/**
 * Show the files of a problem report and save them as a zip.
 *
 * The sheet lists the text files that the host gathered and saves them where
 * the user picks. Then it says whom to send the zip to. Pysar sends nothing
 * on its own.
 */
function ReportSheet({ context, onClose }: { context: ReportContext; onClose(): void }): ReactElement {
  const { phase, save } = useReport(context);
  const layer = useRef<HTMLDialogElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const id = useId();

  useLayoutEffect(() => {
    closePageMenus();

    const element = layer.current;
    if (element && !element.open) {
      element.showModal();
    }

    sheet.current?.focus();
  }, []);

  const draft = "draft" in phase ? phase.draft : null;
  const busy = phase.name === "saving";
  const saved = phase.name === "saved";

  const close = (): void => {
    if (busy) {
      return;
    }

    if (draft && !saved) {
      void discardReport(draft.id).catch(() => {});
    }

    onClose();
  };

  const onCancel = (event: SyntheticEvent<HTMLDialogElement>): void => {
    event.preventDefault();
    close();
  };

  const reveal = (): void => {
    if (draft) {
      void revealReport(draft.id).catch((error: unknown) => showToast(errorToast(error)));
    }
  };

  const saveDraft = (): void => {
    if (draft) {
      void save(draft);
    }
  };

  return (
    <dialog ref={layer} className={kit.layer} aria-labelledby={`${id}-title`} onCancel={onCancel}>
      <div className={kit.scrim} onClick={close} />
      <section
        ref={sheet}
        className={kit.sheet}
        tabIndex={-1}
        data-size={saved ? "sm" : undefined}
        aria-busy={busy || undefined}
      >
        <header className={kit.header}>
          <h2 id={`${id}-title`} className={kit.title}>
            {saved ? SAVED_TITLE : REPORT_TITLE}
          </h2>
          {draft && <p className={kit.route}>Report {draft.id}</p>}
        </header>

        <div className={kit.body}>
          {phase.name === "failed" && (
            <Problem title={phase.problem.title} message={phase.problem.message} details={phase.problem.details} />
          )}
          {phase.name === "saved" ? (
            <Saved file={phase.file} />
          ) : (
            <Contents draft={draft} collecting={phase.name === "collecting"} />
          )}
        </div>

        <footer className={kit.footer}>
          <div className={kit.actions}>
            {saved ? (
              <>
                <button type="button" className={kit.button} onClick={reveal}>
                  {revealLabel()}
                </button>
                <button type="button" className={kit.primary} autoFocus onClick={onClose}>
                  Done
                </button>
              </>
            ) : (
              <>
                <button type="button" className={kit.button} disabled={busy} onClick={close}>
                  Cancel
                </button>
                <button type="button" className={kit.primary} disabled={!draft || busy} onClick={saveDraft}>
                  Save report…
                </button>
              </>
            )}
          </div>
        </footer>
      </section>
    </dialog>
  );
}

/** List the report's files, one row each, under a line on what saving does. */
function Contents({ draft, collecting }: { draft: ReportDraft | null; collecting: boolean }): ReactElement {
  return (
    <>
      <p className={styles.note}>{HOW_IT_WORKS}</p>
      {(draft || collecting) && (
        <div className={kit.list}>
          <ul className={styles.files}>
            {draft?.files.map(file => (
              <li key={file.name} className={`${kit.item} ${styles.file}`}>
                <span className={styles.fileName}>{file.name}</span>
                <span className={styles.what}>{fileLabel(file.name)}</span>
                <span className={`${kit.itemEnd} ${styles.size}`}>{formatSize(file.size)}</span>
              </li>
            ))}
            {!draft && (
              <li className={kit.item}>
                <span className={kit.busy} />
                <span>{COLLECTING}</span>
                <span />
              </li>
            )}
          </ul>
        </div>
      )}
    </>
  );
}

/** Say whom to send the saved zip to and what to write with it. */
function Saved({ file }: { file: string }): ReactElement {
  return (
    <p className={styles.sendTo} role="status">
      {SEND_TO.start} <code className={styles.code}>{file}</code> {SEND_TO.middle}{" "}
      <code className={styles.code}>{DEVELOPER}</code> {SEND_TO.end}
    </p>
  );
}
