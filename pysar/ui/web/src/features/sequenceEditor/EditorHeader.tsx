import type { RefObject } from "react";
import type { SoundRow } from "../../../shared/archives";
import { CheckIcon, ChevronLeftIcon, ErrorIcon, SmallChevronDownIcon } from "../../ui/icons";
import { ToolbarTakeover } from "../../ui/toolbar/ToolbarPlace";
import {
  BACK_TITLE,
  DISCARD_QUESTION,
  labelTitle,
  linesChanged,
  openDraftsLabel,
  soundTitle,
  startMissing,
} from "./editorWords";
import styles from "./SequenceEditor.module.css";
import type { SequenceDraft, SequenceDrafts } from "./sequenceDrafts";

/** Where the editor is and the draft's state, for the editor's bar. */
export interface EditorHeaderProps {
  soundName: string;
  fileName: string;
  fileSounds: number;

  /**
   * The symbol of the label whose sequence the editor shows. activeName is
   * the same label's name, as the MML writes it.
   */
  labelSymbol: string;
  activeName: string;
  onBack(): void;
  onPalette(): void;
  checking: boolean;
  openDrafts: [string, SequenceDraft][];
  drafts: SequenceDrafts;
  onOpen(sound: SoundRow): void;
  entryLabel: string;
  entryMissing: boolean;
  onPickStart(): void;
  busy: boolean;
  pillState: string;
  validationLabel: string;
  showProblems: boolean;
  onToggleProblems(): void;
  errors: number;
  dirty: boolean;

  /** Number of draft lines that differ from the archive's version. */
  changedLines: number;
  confirmRevert: boolean;
  setConfirmRevert: React.Dispatch<React.SetStateAction<boolean>>;
  revertRef: RefObject<HTMLDivElement | null>;
  revert(): void;
  applied: boolean;
  canApply: boolean;
  applyHint: string;
  apply(): void;
}

/**
 * The editor's part of the app toolbar. On the left: back to the sounds, the
 * sound and the label the editor shows. On the right: the draft's issues
 * and how much changed, then Revert and Apply. The transport sits between
 * them.
 */
export function EditorHeader(props: EditorHeaderProps) {
  const {
    soundName,
    fileName,
    fileSounds,
    labelSymbol,
    activeName,
    onBack,
    onPalette,
    checking,
    openDrafts,
    drafts,
    onOpen,
    entryLabel,
    entryMissing,
    onPickStart,
    busy,
    pillState,
    validationLabel,
    showProblems,
    onToggleProblems,
    dirty,
    changedLines,
    confirmRevert,
    setConfirmRevert,
    revertRef,
    revert,
    applied,
    canApply,
    applyHint,
    apply,
  } = props;

  return (
    <>
      <ToolbarTakeover at="start">
        <div className={`${styles.bar} ${styles.crumbs}`}>
          <button className={styles.back} onClick={onBack} title={BACK_TITLE}>
            <ChevronLeftIcon />
            <span className={styles.backWord}>Sounds</span>
          </button>
          <span className={styles.soundName} title={soundTitle(soundName, fileName, fileSounds)}>
            {soundName}
          </span>
          <span className={styles.slash} aria-hidden="true">
            /
          </span>
          <button
            className={styles.labelButton}
            onClick={onPalette}
            title={labelTitle(labelSymbol)}
            aria-haspopup="dialog"
          >
            <h2>{activeName}</h2>
            <SmallChevronDownIcon />
          </button>
          {!!openDrafts.length && (
            <select
              className={styles.drafts}
              aria-label="Open sequence drafts"
              value=""
              onChange={event => {
                const next = drafts.get(event.target.value)?.document.details;
                if (next) {
                  onOpen({
                    sound_id: next.soundId,
                    name: next.name,
                    sound_type: "SEQ",
                    group_name: null,
                    player_index: next.playerId,
                  });
                }
              }}
            >
              <option value="">{openDraftsLabel(openDrafts.length)}</option>
              {openDrafts.map(([id, item]) => (
                <option key={id} value={id}>
                  {item.document.details.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </ToolbarTakeover>
      <ToolbarTakeover at="end">
        <div className={`${styles.bar} ${styles.headerEnd}`}>
          {entryMissing && !checking && (
            <button className={styles.pick} title={startMissing(entryLabel)} onClick={onPickStart}>
              <ErrorIcon />
              Choose start label
            </button>
          )}
          <button
            className={styles.pill}
            data-state={pillState}
            title={validationLabel}
            aria-expanded={showProblems}
            onClick={onToggleProblems}
          >
            <span className={styles.pillDot} />
            <span className={styles.pillLabel}>{validationLabel}</span>
            {dirty && changedLines > 0 && <span className={styles.pillChanged}>{linesChanged(changedLines)}</span>}
          </button>
          {/* Keep the confirmation outside the layout so controls stay put. */}
          <div className={styles.revertWrap} ref={revertRef}>
            <button
              className={styles.revert}
              disabled={!dirty || busy}
              aria-expanded={confirmRevert && dirty}
              aria-haspopup="dialog"
              onClick={() => setConfirmRevert(open => !open)}
            >
              Revert
            </button>
            {confirmRevert && dirty && (
              <div
                className={styles.ask}
                role="alert"
                onKeyDown={event => {
                  if (event.key === "Escape") {
                    event.stopPropagation();
                    setConfirmRevert(false);
                  }
                }}
              >
                <span>{DISCARD_QUESTION}</span>
                <span className={styles.askChoices}>
                  <button onClick={() => setConfirmRevert(false)}>Keep editing</button>
                  <button className={styles.discard} onClick={revert}>
                    Discard changes
                  </button>
                </span>
              </div>
            )}
          </div>
          <button
            className={styles.apply}
            data-applied={applied || undefined}
            data-busy={busy || undefined}
            disabled={!applied && (!dirty || !canApply)}
            title={applyHint}
            onClick={apply}
          >
            <span className={styles.applyLabel}>{busy ? "Applying…" : "Apply"}</span>
            <span className={styles.appliedLabel} aria-hidden={!applied}>
              <CheckIcon />
              Applied
            </span>
          </button>
        </div>
      </ToolbarTakeover>
    </>
  );
}
