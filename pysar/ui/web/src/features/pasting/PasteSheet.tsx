import { keysOf } from "../../core/commands/commandTable";
import { WarningIcon } from "../../ui/icons";
import styles from "../../ui/sheet/Sheet.module.css";
import { Problem } from "../../ui/sheet/SheetProblem";
import { DropWell } from "./DropWell";
import { Options } from "./Options";
import paste from "./PasteSheet.module.css";
import { refusalTitle } from "./pasteRetry";
import { changedTitle, confirmLabel, hasOptions, pasteVerbs, progressShown, undoHint } from "./pasteWords";
import { ResultList } from "./ResultList";
import { RetryPanel } from "./RetryPanel";
import { FlowArrow, PendingList, Route } from "./SheetParts";
import { SoundStack } from "./SoundStack";
import { SoundTable } from "./SoundTable";
import { SheetTracksContext } from "./trackPanelContext";
import { type PasteSheetProps, pasteSheetView, usePasteSheet } from "./usePasteSheet";

/**
 * Modal sheet for planning, confirming and monitoring one sound paste.
 *
 * The stage shows the sounds as a stack that flies into the drop well. A drop
 * and a paste from the keyboard open the same sheet.
 */
export function PasteSheet({ request, target, source = null, onStarted, onClose }: PasteSheetProps) {
  const sheet = usePasteSheet({ request, target, source, onStarted, onClose });
  const { state, dispatch, refs } = sheet;
  const view = pasteSheetView(state, request, target);

  return (
    <dialog
      ref={refs.layer}
      className={styles.layer}
      aria-labelledby={sheet.titleId}
      data-leaving={sheet.leaving || undefined}
      onCancel={event => {
        event.preventDefault();
        sheet.close();
      }}
      // A second Escape with no user activation in between bypasses onCancel
      // and closes <dialog> natively. Notify onClose if close() has not run.
      onClose={() => {
        if (refs.closing.current) {
          return;
        }

        refs.closing.current = true;
        onClose();
      }}
      onKeyDown={sheet.onKeyDown}
    >
      <div className={styles.scrim} onClick={() => sheet.close()} />
      <SheetTracksContext.Provider value={sheet.sheetTracks}>
        <section
          ref={refs.sheet}
          className={styles.sheet}
          tabIndex={-1}
          data-size="lg"
          data-phase={view.phase}
          data-mode={view.kind ?? undefined}
          aria-busy={view.phase === "planning" || view.phase === "running" || undefined}
        >
          <header className={styles.header}>
            <h2 id={sheet.titleId} className={styles.title} title={view.title}>
              {view.title}
            </h2>
            <Route plan={view.plan} target={view.archive} />
          </header>

          <div
            className={paste.stage}
            data-platform={view.archive?.platform}
            data-proximity={view.phase === "ready" ? sheet.proximity : "far"}
          >
            <div className={paste.stackCell}>
              <SoundStack
                key={sheet.attempt}
                sounds={view.cards.sounds}
                platform={view.plan?.source.platform ?? null}
                stackRef={refs.stack}
                well={refs.well}
                draggable={view.confirmable && !sheet.leaving}
                hint={view.confirmable}
                quiet={view.cards.quiet}
                flight={sheet.flight}
                onProximity={sheet.setProximity}
                onDrop={sheet.confirm}
              />
            </div>
            <div className={paste.flowCell}>
              <FlowArrow plan={view.plan} choices={state.choices} phase={view.phase} confirmable={view.confirmable} />
            </div>
            <div className={paste.wellCell}>
              <DropWell
                platform={view.archive?.platform ?? null}
                title={view.archive?.title ?? ""}
                status={view.wellStatus}
                proximity={view.phase === "ready" ? sheet.proximity : "far"}
                tileRef={refs.well}
                progress={state.phase === "running" ? progressShown(state.progress) : null}
              />
            </div>
          </div>

          <div className={styles.body}>
            {state.phase === "error" && (
              <Problem
                title={state.retry ? changedTitle(view.changedName) : null}
                message={state.message}
                details={state.details}
              />
            )}
            {state.phase === "ready" && state.plan.blocked && (
              <Problem title={null} message={state.plan.blocked} tone="blocked" />
            )}
            {state.phase === "ready" && state.earlier?.refusal && (
              <Problem title={refusalTitle(state.plan)} message={state.earlier.refusal} tone="earlier" />
            )}
            {state.phase === "planning" && <PendingList sounds={request.transfer.sounds} />}
            {(state.phase === "ready" || state.phase === "running") && (
              <SoundTable
                plan={state.plan}
                choices={state.choices}
                progress={state.phase === "running" ? state.progress : null}
                earlier={state.phase === "ready" ? state.earlier : undefined}
                openTracks={sheet.openTracks}
                onToggleTracks={sheet.toggleTracks}
                dispatch={dispatch}
              />
            )}
            {state.phase === "done" && <ResultList plan={state.plan} choices={state.choices} sounds={state.sounds} />}
            {view.failed.length > 0 && state.plan && (
              <RetryPanel
                plan={state.plan}
                failed={view.failed}
                stuck={view.stuck}
                firstRef={view.stuck ? refs.primary : undefined}
                onRetry={sheet.retry}
              />
            )}
            {state.phase === "ready" && hasOptions(state.plan, state.choices) && (
              <Options plan={state.plan} choices={state.choices} opened={sheet.optionsWanted} dispatch={dispatch} />
            )}
          </div>

          <footer className={styles.footer}>
            <div className={styles.note}>
              {view.note && (
                <span className={paste.readyNote} role="status">
                  <WarningIcon />
                  {view.note}
                </span>
              )}
              {state.phase === "done" && view.counts && view.counts.pasted > 0 && (
                <span className={paste.undo}>
                  {undoHint(state.description)}
                  <kbd className={styles.kbd}>{keysOf("edit.undo")}</kbd>
                </span>
              )}
            </div>
            <div className={styles.actions}>
              {state.phase === "done" ? (
                <>
                  {view.firstPasted && (
                    <button
                      type="button"
                      className={styles.button}
                      disabled={!sheet.canReveal}
                      onClick={() => {
                        void sheet.showInList(view.firstPasted!.newSoundId);
                      }}
                    >
                      Show in list
                    </button>
                  )}
                  <button
                    ref={view.stuck ? undefined : refs.primary}
                    type="button"
                    className={view.stuck ? styles.button : styles.primary}
                    onClick={() => sheet.close()}
                  >
                    Done
                  </button>
                </>
              ) : state.phase === "error" ? (
                <>
                  <button
                    ref={state.retry || view.stuck ? undefined : refs.primary}
                    type="button"
                    className={state.retry || view.stuck ? styles.button : styles.primary}
                    onClick={() => sheet.close()}
                  >
                    Close
                  </button>
                  {state.retry && (
                    <button ref={refs.primary} type="button" className={styles.primary} onClick={sheet.tryAgain}>
                      Retry
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className={styles.button}
                    disabled={view.phase === "running"}
                    onClick={() => sheet.close()}
                  >
                    Cancel
                  </button>
                  <button
                    ref={refs.primary}
                    type="button"
                    className={styles.primary}
                    disabled={!view.confirmable}
                    onClick={sheet.confirm}
                  >
                    {state.phase === "running" ? (
                      <>
                        <span className={styles.busy} />
                        {pasteVerbs(state.plan).doing}…
                      </>
                    ) : state.phase === "ready" ? (
                      confirmLabel(state.plan)
                    ) : (
                      "Paste"
                    )}
                  </button>
                </>
              )}
            </div>
          </footer>
        </section>
      </SheetTracksContext.Provider>
    </dialog>
  );
}
