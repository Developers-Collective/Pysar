import type { ReactNode, RefObject } from 'react';
import type { SoundRow } from '../../shared/archives';
import { CheckIcon, ChevronLeftIcon, CodeLayoutIcon, ErrorIcon, ScoreLayoutIcon, SmallChevronDownIcon, SmallCloseIcon, SplitLayoutIcon } from '../icons';
import type { EditorLayout, SequenceDraft, SequenceDrafts } from './sequenceDrafts';
import styles from './SequenceEditor.module.css';

export interface EditorHeaderProps {
  soundName: string; fileName: string; fileSounds: number;
  /** The shown label's symbol and its name in the MML. */
  labelSymbol: string; activeName: string;
  onBack(): void; onPalette(): void;
  entireFile: boolean; checking: boolean; setScope(entire: boolean): void;
  /** Scope buttons, shown while the editor is wide. */
  scope: ReactNode;
  openDrafts: [string, SequenceDraft][]; drafts: SequenceDrafts; onOpen(sound: SoundRow): void;
  entryLabel: string; entryMissing: boolean; onPickStart(): void;
  scoreless: boolean; shown: EditorLayout; setLayout(layout: EditorLayout): void;
  busy: boolean; pillState: string; validationLabel: string; showProblems: boolean; onToggleProblems(): void;
  errors: number;
  dirty: boolean; confirmRevert: boolean; setConfirmRevert: React.Dispatch<React.SetStateAction<boolean>>; revertRef: RefObject<HTMLDivElement | null>; revert(): void;
  applied: boolean; canApply: boolean; applyHint: string; apply(): void;
}

/** The editor's header: breadcrumbs for the sound and the draft's actions. */
export function EditorHeader(props: EditorHeaderProps) {
  const { soundName, fileName, fileSounds, labelSymbol, activeName, onBack, onPalette, entireFile, checking, setScope, scope, openDrafts, drafts, onOpen,
    entryLabel, entryMissing, onPickStart, scoreless, shown, setLayout, busy, pillState, validationLabel, showProblems, onToggleProblems,
    dirty, confirmRevert, setConfirmRevert, revertRef, revert, applied, canApply, applyHint, apply } = props;
  return <header className={styles.header}>
    <div className={styles.crumbs}>
      <button className={styles.back} onClick={onBack} title="Return to the sound list">
        <ChevronLeftIcon /><span className={styles.backWord}>Sounds</span></button>
      <span className={styles.soundName} title={`${soundName}\n${fileName}, which ${fileSounds === 1 ? 'only this sound plays' : `${fileSounds} sounds play`}`}>{soundName}</span>
      <span className={styles.slash} aria-hidden="true">/</span>
      <button className={styles.labelButton} onClick={onPalette} title={`${labelSymbol}\nGo to a label (⌘P)`} aria-haspopup="dialog">
        <h2>{activeName}</h2><SmallChevronDownIcon />
      </button>
      <div className={`${styles.scope} ${styles.wideOnly}`} role="group" aria-label="Code scope">{scope}</div>
      {/* Narrow: the scope buttons live in "more". This chip shows "Entire file" and switches back */}
      {entireFile && <button className={`${styles.scopeChip} ${styles.narrowOnly}`} disabled={checking} onClick={() => setScope(false)}>Entire file
        <SmallCloseIcon /></button>}
      {!!openDrafts.length && <select className={styles.drafts} aria-label="Open sequence drafts" value="" onChange={event => {
        const next = drafts.get(event.target.value)?.document.details;
        if (next) onOpen({ sound_id: next.soundId, name: next.name, sound_type: 'SEQ', group_name: null, player_index: next.playerId });
      }}><option value="">Open drafts ({openDrafts.length})</option>{openDrafts.map(([id, item]) => <option key={id} value={id}>{item.document.details.name}</option>)}</select>}
    </div>
    <div className={styles.headerEnd}>
      {/* The start label is missing from the text. Opens the navigator's Starts at picker */}
      {entryMissing && !checking && <button className={styles.pick} title={`${entryLabel} isn't a label of the MML any more: pick the label the sound starts at (Starts at)`}
        onClick={onPickStart}>
        <ErrorIcon />Choose start label</button>}
      {!scoreless && <div className={styles.layout} role="group" aria-label="Layout">
        <button aria-pressed={shown === 'score'} aria-label="Score only" title="Show score" onClick={() => setLayout('score')}>
          <ScoreLayoutIcon /></button>
        <button aria-pressed={shown === 'both'} aria-label="Score and code" title="Show score and code" onClick={() => setLayout('both')}>
          <SplitLayoutIcon /></button>
        <button aria-pressed={shown === 'code'} aria-label="Code only" title="Show code" onClick={() => setLayout('code')}>
          <CodeLayoutIcon /></button>
      </div>}
      {!scoreless && <span className={styles.divider} />}
      <button className={styles.pill} data-state={pillState}
        aria-expanded={showProblems} onClick={onToggleProblems}>
        <span className={styles.pillDot} />{validationLabel}</button>
      {/* The confirmation pops up below Revert. Nothing else moves */}
      <div className={styles.revertWrap} ref={revertRef}>
        <button className={styles.revert} disabled={!dirty || busy} aria-expanded={confirmRevert && dirty} aria-haspopup="dialog"
          onClick={() => setConfirmRevert(open => !open)}>Revert</button>
        {confirmRevert && dirty && <div className={styles.ask} role="alert" onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setConfirmRevert(false); } }}>
          <span>Discard unapplied MML changes?</span>
          <span className={styles.askChoices}><button onClick={() => setConfirmRevert(false)}>Keep editing</button>
            <button className={styles.discard} onClick={revert}>Discard changes</button></span>
        </div>}
      </div>
      <button className={styles.apply} data-applied={applied || undefined} data-busy={busy || undefined} disabled={!applied && (!dirty || !canApply)}
        title={applyHint} onClick={apply}>
        <span className={styles.applyLabel}>{busy ? 'Applying' : 'Apply'}</span>
        <span className={styles.appliedLabel} aria-hidden={!applied}><CheckIcon />Applied</span>
      </button>
    </div>
  </header>;
}
