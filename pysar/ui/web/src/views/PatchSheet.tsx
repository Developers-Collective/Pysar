import { useContext, useId, useLayoutEffect, useRef, useState } from "react";
import type { ArchiveDocument } from "../../shared/archives";
import type { PatchOutcome } from "../../shared/sidebar";
import { errorMessage } from "../common";
import { ArrowRightIcon, CheckIcon, FileIcon, MinusIcon, PencilIcon, PlusIcon, SlashCircleIcon } from "../icons";
import { Problem } from "../pasting/SheetParts";
import paste from "../pasting/PasteSheet.module.css";
import { breakable } from "../sounds/InspectorParts";
import { closePageMenus } from "../shell/menuState";
import { PlatformBadge } from "../shell/PlatformBadge";
import { SoundPlayerContext } from "../sounds/playerContext";
import { changesPlayback } from "./patchModel";
import type { PatchRequest } from "./patchRequests";
import { operationText, skipText } from "./patchWording";
import styles from "./PatchSheet.module.css";

// The patch sheet: what of a patch applies to the archive (desktop.choosePatch), then what applying did. It looks like
// the paste sheet and shares its stylesheet.

type Phase = { name: "ready" } | { name: "applying" } | { name: "done"; outcomes: PatchOutcome[] } | { name: "error"; message: string };

const ICONS = { add: PlusIcon, remove: MinusIcon, set: PencilIcon, data: FileIcon, rename: ArrowRightIcon };

export function PatchSheet({ request, target, onClose }: {
  request: PatchRequest; target: ArchiveDocument | null; onClose(applied: boolean): void;
}) {
  const [phase, setPhase] = useState<Phase>({ name: "ready" });
  const layer = useRef<HTMLDialogElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const titleId = useId();
  const player = useContext(SoundPlayerContext);
  const { preview } = request;

  useLayoutEffect(() => {
    closePageMenus();
    const element = layer.current;
    if (element && !element.open) element.showModal();
    sheet.current?.focus();
  }, []);

  const shown = phase.name === "done" ? phase.outcomes : preview.outcomes;
  const applying = shown.filter(outcome => !outcome.skip);
  const skipped = shown.filter(outcome => outcome.skip);
  const applied = phase.name === "done";
  const close = () => { if (phase.name !== "applying") onClose(applied); };

  async function apply() {
    setPhase({ name: "applying" });
    try {
      const outcomes = await window.desktop.applyPatch(request.archiveId);
      setPhase({ name: "done", outcomes });
      // Like an inspector after its edit: the playing sound continues with the new data
      const held = player?.getSnapshot();
      if (player && held?.documentId === request.archiveId && held.sound && changesPlayback(outcomes, held.sound.name)) {
        player.replay(request.archiveId, held.sound.sound_id);
      }
    } catch (reason) {
      setPhase({ name: "error", message: errorMessage(reason) });
    }
  }

  return <dialog ref={layer} className={paste.layer} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); close(); }} onClose={() => onClose(applied)}>
    <div className={paste.scrim} onClick={close} />
    <section ref={sheet} className={paste.sheet} tabIndex={-1} aria-busy={phase.name === "applying" || undefined}>
      <header className={paste.header}>
        <h2 id={titleId} className={paste.title} title={preview.name}>Apply {preview.name}</h2>
        <p className={paste.route}>
          <span>From</span><PlatformBadge platform={preview.platform} />
          <ArrowRightIcon role="img" aria-label="to" />
          <span className={paste.place}><span className={paste.placeName}>{target?.title ?? "Closed tab"}</span>
            {target && <PlatformBadge platform={target.platform} />}</span>
        </p>
      </header>

      <div className={paste.body}>
        {phase.name === "error" && <Problem title="Couldn't apply the patch" message={phase.message} />}
        {!applying.length && phase.name === "ready" && <Problem title={null} message="Nothing in this patch applies here." tone="blocked" />}
        {applying.length > 0 && <Outcomes title={applied ? "Applied" : "Applies"} outcomes={applying} done={applied} />}
        {skipped.length > 0 && <Outcomes title={applied ? "Not applied" : "Skipped"} outcomes={skipped} done={applied} />}
      </div>

      <footer className={paste.footer}>
        <div className={paste.actions}>
          {applied ? <button type="button" className={paste.primary} onClick={() => onClose(true)}>Done</button> : <>
            <button type="button" className={paste.button} disabled={phase.name === "applying"} onClick={close}>Cancel</button>
            <button type="button" className={paste.primary} disabled={!applying.length || !target || phase.name !== "ready"}
              onClick={() => { void apply(); }}>
              {phase.name === "applying" ? <><span className={paste.busy} />Applying…</> : "Apply"}
            </button>
          </>}
        </div>
      </footer>
    </section>
  </dialog>;
}

function Outcomes({ title, outcomes, done }: { title: string; outcomes: PatchOutcome[]; done: boolean }) {
  return <section className={styles.group} aria-label={title}>
    <h3 className={styles.heading}>{title}<span className={styles.count}>{outcomes.length.toLocaleString("en-US")}</span></h3>
    <div className={`${paste.list} ${styles.list}`}>
      <ul className={paste.resultScroll}>
        {outcomes.map((outcome, index) => {
          const Icon = outcome.skip ? SlashCircleIcon : done ? CheckIcon : ICONS[outcome.action];
          const why = skipText(outcome);
          return <li key={index} className={paste.item} data-skipped={outcome.skip ? "" : undefined}>
            <Icon className={styles.icon} />
            <span className={paste.itemName}>
              <span className={paste.name}>{outcome.name ? breakable(outcome.name) : "Player limits"}</span>
              {outcome.name && <span className={styles.what}>{operationText(outcome)}</span>}
              {outcome.notes.length > 0 && <ul className={styles.notes}>{outcome.notes.map(note => <li key={note}>{note}</li>)}</ul>}
            </span>
            <span className={paste.itemEnd}>{why && <span className={styles.why} title={why}>{why}</span>}</span>
          </li>;
        })}
      </ul>
    </div>
  </section>;
}
