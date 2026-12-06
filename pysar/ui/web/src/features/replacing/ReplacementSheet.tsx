import { type FormEvent, type KeyboardEvent, useEffect, useId, useLayoutEffect, useRef } from "react";
import { closePageMenus } from "../../core/menuState";
import { fileName as baseName, soundLabel } from "../../core/wording/words";
import { CheckIcon, WarningIcon } from "../../ui/icons";
import exporting from "../../ui/sheet/ExportOptions.module.css";
import kit from "../../ui/sheet/Sheet.module.css";
import { Problem } from "../../ui/sheet/SheetProblem";
import { LoopEditor } from "./LoopEditor";
import { type LoopDraft, loopCheck } from "./loopEditModel";
import { AuditionBar, Compare, Details, Regions, SharedFile } from "./ReplacementDetails";
import type { ReplaceRequest } from "./ReplaceSheet";
import styles from "./ReplaceSheet.module.css";
import { canReplace, type ReplacePhase, sheetKey, sheetProblem, titleStart } from "./replaceModel";
import type { LoopChoice, ReplacePlan } from "./replaceTypes";
import { type Audition } from "./useReplacementAudition";

/**
 * The Replace sheet's dialog: the current audio beside the replacement, the
 * audition bar, the choices and Replace. ReplaceSheet keeps the state and
 * passes it in.
 */
export function Sheet({
  request,
  plan,
  phase,
  only,
  encoding,
  loop,
  loopSet,
  loopError,
  regions,
  audition,
  onOnly,
  onEncoding,
  onLoop,
  onRegions,
  onClose,
  onApply,
  onChooseOther,
}: {
  request: ReplaceRequest;
  plan: ReplacePlan | null;
  phase: ReplacePhase;
  only: boolean;
  encoding: string | null;

  /** The loop fields. null for a file whose loop can't be set. */
  loop: LoopDraft | null;

  /** The loop that the fields set. undefined while they set none. */
  loopSet: LoopChoice | undefined;
  loopError: string | null;
  regions: string | null;
  audition: Audition;
  onOnly(value: boolean): void;
  onEncoding(value: string): void;
  onLoop(value: LoopDraft): void;
  onRegions(value: string): void;
  onClose(): void;
  onApply(): void;
  onChooseOther(): void;
}) {
  const layer = useRef<HTMLDialogElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const replace = useRef<HTMLButtonElement>(null);
  const other = useRef<HTMLButtonElement>(null);
  const id = useId();
  const busy = phase.name === "applying" || phase.name === "choosing";
  const ready = canReplace(phase, plan) && !loopError;
  const fileName = plan?.fileName ?? (request.path ? baseName(request.path) : null);
  const problem = sheetProblem(phase, plan, fileName);
  const kind = plan?.kind ?? null;

  useLayoutEffect(() => {
    closePageMenus();
    const element = layer.current;
    if (element && !element.open) {
      element.showModal();
    }
    sheet.current?.focus();
  }, []);

  // Focus Replace once the sound can be replaced. When the file can't replace
  // it, focus Choose another file instead. Focus that the user moved to
  // another control stays there.
  useEffect(() => {
    const active = document.activeElement;
    if (active !== sheet.current && active !== document.body && active !== null) {
      return;
    }

    (ready ? replace.current : problem?.otherFile ? other.current : null)?.focus();
  }, [ready, problem?.otherFile]);

  function cancel() {
    if (phase.name !== "applying") {
      onClose();
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (ready) {
      onApply();
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    const target = event.target as HTMLElement & { type?: string };
    const action = sheetKey(event.key, {
      tagName: target.tagName,
      type: target.type,
      modified: event.ctrlKey || event.metaKey || event.altKey,
    });
    if (action === "toggle" && audition.playable) {
      event.preventDefault();
      if (!event.repeat) {
        audition.toggle();
      }
    } else if (action === "replace") {
      event.preventDefault();
      if (ready) {
        onApply();
      }
    }
  }

  // A button clicks on Space's keyup. Space plays here instead.
  function onKeyUp(event: KeyboardEvent<HTMLElement>) {
    const target = event.target as HTMLElement & { type?: string };
    if (
      event.key === " " &&
      audition.playable &&
      sheetKey(" ", {
        tagName: target.tagName,
        type: target.type,
      }) === "toggle"
    ) {
      event.preventDefault();
    }
  }

  const looped = plan ? loopCheck(plan, loopSet) : null;
  const checks = plan && !plan.blocked ? [...plan.checks, ...(looped ? [looped] : [])] : [];
  const loading = phase.name === "loading" && !plan;
  return (
    <dialog
      ref={layer}
      className={kit.layer}
      aria-labelledby={`${id}-title`}
      onCancel={event => {
        event.preventDefault();
        cancel();
      }}
      onClose={onClose}
    >
      <div className={kit.scrim} onClick={cancel} />
      <section
        ref={sheet}
        className={kit.sheet}
        tabIndex={-1}
        data-size="lg"
        aria-busy={busy || loading || undefined}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
      >
        <header className={kit.header}>
          <h2 id={`${id}-title`} className={kit.title}>
            {titleStart(kind)}{" "}
            <span className={styles.mono}>{plan ? soundLabel(plan.soundId, plan.name) : `#${request.soundId}`}</span>
          </h2>
          {fileName && (
            <p className={kit.route}>
              <span>with</span>
              <span className={kit.placeName}>{fileName}</span>
            </p>
          )}
        </header>

        <form className={`${kit.body} ${exporting.body}`} id={`${id}-form`} onSubmit={submit}>
          {problem && (
            <div className={styles.problem}>
              <Problem title={problem.title} message={problem.message} details={problem.details} tone={problem.tone} />
              {problem.otherFile && (
                <button
                  ref={other}
                  type="button"
                  className={`${kit.button} ${styles.other}`}
                  disabled={busy}
                  onClick={onChooseOther}
                >
                  Choose another file…
                </button>
              )}
            </div>
          )}
          {(loading || plan?.current || plan?.replacement) && (
            <div className={styles.well}>
              <Compare plan={plan} />
              {plan && !plan.blocked && <AuditionBar audition={audition} disabled={busy} />}
            </div>
          )}
          {plan?.loopEdit && loop && !plan.blocked && (
            <LoopEditor
              edit={plan.loopEdit}
              draft={loop}
              error={loopError}
              position={audition.side === "replacement" ? audition.position : null}
              disabled={busy}
              onChange={onLoop}
              onSeek={audition.side === "replacement" ? audition.seek : undefined}
            />
          )}
          {plan?.shared && !plan.blocked && (
            <SharedFile plan={plan} only={only && plan.shared.canSplit} disabled={busy} onOnly={onOnly} />
          )}
          {plan?.regions && !plan.blocked && (
            <Regions choices={plan.regions} value={regions} disabled={busy} onChange={onRegions} />
          )}
          {checks.length > 0 && (
            <ul className={styles.checks} aria-label="What the game notices">
              {checks.map(check => (
                <li key={check.text} data-tone={check.tone}>
                  {check.tone === "ok" ? <CheckIcon aria-label="OK" /> : <WarningIcon aria-label="Warning" />}
                  <span>{check.text}</span>
                </li>
              ))}
            </ul>
          )}
          {plan && !plan.blocked && kind !== "seq" && (
            <Details id={id} plan={plan} only={only} encoding={encoding} disabled={busy} onEncoding={onEncoding} />
          )}
        </form>

        <footer className={kit.footer}>
          <div className={kit.actions}>
            <button type="button" className={kit.button} disabled={phase.name === "applying"} onClick={cancel}>
              Cancel
            </button>
            <button ref={replace} type="submit" form={`${id}-form`} className={kit.primary} disabled={!ready}>
              {phase.name === "applying" ? "Replacing…" : "Replace"}
            </button>
          </div>
        </footer>
      </section>
    </dialog>
  );
}
