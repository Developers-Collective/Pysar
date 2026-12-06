import { useMemo } from "react";
import type { ArchiveDocument, SoundRow } from "../../../shared/archives";
import { ErrorDetails } from "../../ui/notify/ErrorDetails";
import { SidebarTakeover } from "../../ui/sidebar/Sidebar";
import { formatBytes } from "../details/useSoundDetails";
import type { SoundPlayer } from "../player/SoundPlayer";
import { DocumentTools, DraftStaleNotice, PanelTabs } from "./DocumentControls";
import { EditorHeader } from "./EditorHeader";
import { ProblemsPanel, ReferencesPanel } from "./EditorPanels";
import { LayoutSwitch } from "./EditorTools";
import { SPLIT_TITLE, sidebarHint, splitValue } from "./editorWords";
import { LabelPalette } from "./LabelPalette";
import styles from "./SequenceEditor.module.css";
import { SequenceKeyboard } from "./SequenceKeyboard";
import { SequenceNavigator } from "./SequenceNavigator";
import { ReservedLine, StartsAt } from "./SequenceStarts";
import { ScoreView } from "./score/ScoreView";
import { type SequenceDraft, type SequenceDrafts } from "./sequenceDrafts";
import { FIT, keySpan } from "./sequenceKeyboardModel";
import { useDocumentEditor } from "./useDocumentEditor";

/**
 * The sequence editor: the draft's MML code beside its score. The left
 * sidebar shows the sequence's labels and tracks.
 */
export function DocumentEditor({
  archive,
  sound,
  player,
  draft,
  drafts,
  onBack,
  onOpen,
  onReload,
}: {
  archive: ArchiveDocument;
  sound: SoundRow;
  player: SoundPlayer;
  draft: SequenceDraft;
  drafts: SequenceDrafts;
  onBack(): void;
  onOpen(sound: SoundRow): void;
  onReload(): void;
}) {
  const editor = useDocumentEditor({
    archive,
    sound,
    player,
    draft,
    drafts,
    onBack,
    onOpen,
    onReload,
  });

  // The keys that the score's notes span, for the keyboard's range hint.
  const model = editor.scoring.model;
  const keys = useMemo(() => (model ? keySpan(model.score.notes) : null), [model]);

  return (
    <>
      <SidebarTakeover
        side="left"
        title="Outline"
        label="Sequence"
        hint={sidebarHint(
          sound.name,
          editor.presentation.fileName,
          editor.presentation.details.file ? formatBytes(editor.presentation.details.file.size) : "",
          editor.presentation.sequenceArchive
            ? {
                archiveSounds: editor.presentation.fileSounds,
              }
            : {
                sharedBy: editor.presentation.fileSounds,
              },
        )}
      >
        <SequenceNavigator
          soundName={sound.name}
          player={player}
          documentId={archive.id}
          soundId={sound.sound_id}
          labels={editor.navigation.allLabels}
          focusSymbol={editor.state.focusSymbol}
          entryLabel={draft.entryLabel}
          cursorLine={editor.state.cursor.line}
          entireFile={editor.state.entireFile}
          labelTracks={editor.navigation.labelTracks}
          callers={editor.navigation.callers}
          otherSounds={editor.navigation.otherSounds}
          score={editor.scoring.model}
          toLine={editor.scoring.toCurrent}
          startsAt={
            <StartsAt
              value={draft.entryLabel}
              labels={editor.startLabels}
              missing={editor.presentation.entryMissing}
              warn={editor.presentation.entryMissing && !editor.scoring.checking}
              busy={editor.state.busy}
              followed={editor.state.entryFollowed}
              selectRef={editor.presentation.startsAt}
              onChange={editor.commands.chooseEntry}
            />
          }
          reserved={<ReservedLine details={editor.presentation.details} label={draft.entryLabel} />}
          onLabel={editor.commands.navigateLabel}
          onLine={editor.commands.navigateLine}
          onRestart={editor.commands.restart}
          onLeave={() => editor.state.view.current?.focus()}
        />
      </SidebarTakeover>
      <EditorHeader
        soundName={sound.name}
        fileName={editor.presentation.fileName}
        fileSounds={editor.presentation.fileSounds}
        labelSymbol={editor.activeLabel?.symbol ?? editor.state.focusSymbol}
        activeName={editor.activeName}
        onBack={onBack}
        onPalette={() => editor.state.setPalette(true)}
        checking={editor.scoring.checking}
        openDrafts={editor.presentation.openDrafts}
        drafts={drafts}
        onOpen={onOpen}
        entryLabel={draft.entryLabel}
        entryMissing={editor.presentation.entryMissing}
        onPickStart={() => {
          editor.presentation.access?.show();

          // Wait for the sidebar to open. Its start label field can't take
          // focus before that.
          window.setTimeout(() => editor.presentation.startsAt.current?.focus(), 60);
        }}
        busy={editor.state.busy}
        pillState={
          editor.state.busy || editor.scoring.checking
            ? "checking"
            : !editor.scoring.validation
              ? "off"
              : editor.errors
                ? "error"
                : editor.problems.length
                  ? "warning"
                  : "ok"
        }
        validationLabel={editor.presentation.validationLabel}
        showProblems={editor.state.panel === "problems"}
        onToggleProblems={() => {
          if (editor.state.panel === "problems") {
            editor.state.setPanel("code");
          } else {
            editor.openPanel("problems");
          }
        }}
        errors={editor.errors}
        dirty={editor.dirty}
        changedLines={editor.presentation.changedLines}
        confirmRevert={editor.state.confirmRevert}
        setConfirmRevert={editor.state.setConfirmRevert}
        revertRef={editor.state.revertRef}
        revert={editor.revert}
        applied={editor.state.applied}
        canApply={editor.canApply}
        applyHint={editor.presentation.applyHint}
        apply={() => {
          void editor.apply();
        }}
      />
      <div className={styles.body} ref={editor.split.body} data-layout={editor.split.shown}>
        {/* The score panel's bar holds the transport and the tools. The bar
          stays at the top in every layout. The panel shrinks to its bar when
          only the code shows or when the score is unavailable. */}
        <div
          className={styles.scorePanel}
          ref={editor.split.scorePanel}
          data-collapsed={editor.split.shown === "code" || undefined}
          data-alone={editor.split.shown === "score" || undefined}
          style={{ height: editor.split.shown === "both" ? editor.split.scoreHeight : undefined }}
        >
          <ScoreView
            archive={archive}
            sound={sound}
            player={player}
            model={editor.scoring.model}
            status={editor.scoring.score.status}
            message={editor.scoring.score.message}
            prefs={editor.scoring.prefs}
            selected={editor.selectedNotes}
            cursorNotes={editor.cursorNotes}
            changedNotes={editor.changedNotes}
            pulse={editor.pulse}
            reveal={editor.reveal}
            canPlay={editor.presentation.canPlay}
            dirty={editor.dirty}
            label={editor.activeName}
            onSelect={editor.selectNotes}
            onReveal={line => editor.jump(editor.scoring.toCurrent(line), false)}
            toLine={editor.scoring.toCurrent}
            onPlay={(at, tracks) => {
              void editor.playFrom(at, tracks);
            }}
            onPlayOriginal={() => {
              void player.play(archive.id, sound, 0, false, undefined, {});
            }}
            onAudition={editor.audition}
            onProblems={() => editor.openPanel("problems")}
            onRetry={editor.scoring.score.retry}
            follow={editor.scoring.followCode}
            onFollow={editor.scoring.setFollow}
            followTrack={editor.state.followTrack}
            onFollowTrack={track => {
              editor.state.setFollowTrack(track);

              // Picking a track to follow turns following on.
              if (track !== null) {
                editor.scoring.setFollow(true);
              }
            }}
            editor={() => editor.state.view.current}
            editing={editor.noteEditing}
            onTrackCode={track => {
              const each = editor.navigation.navTracks.find(item => item.track === track);
              if (each) {
                editor.commands.navigateTrack(each, {
                  pick: true,
                  focus: true,
                });
              }
            }}
            tools={<DocumentTools editor={editor} />}
            layout={
              !editor.split.scoreless && <LayoutSwitch shown={editor.split.shown} setLayout={editor.split.setLayout} />
            }
            banner={
              (editor.state.stale ? <DraftStaleNotice editor={editor} onReload={onReload} /> : false) || undefined
            }
          />
        </div>
        {/* The split between score and code. Dragging it resizes both panes.
          Released near either end, it folds the pane at that end. A
          double-click switches between both panes and a single one. */}
        {!editor.split.scoreless && (
          <div
            className={styles.split}
            data-dragging={editor.split.dragging || undefined}
            title={SPLIT_TITLE}
            onPointerDown={editor.split.startSplit}
            onPointerMove={editor.split.moveSplit}
            onPointerUp={editor.split.endSplit}
            onPointerCancel={editor.split.endSplit}
            onDoubleClick={editor.split.toggleLayout}
          >
            <div
              className={styles.grip}
              role="separator"
              aria-orientation="horizontal"
              aria-label="Resize the score"
              tabIndex={0}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={
                editor.split.shown === "code"
                  ? 0
                  : editor.split.shown === "score"
                    ? 100
                    : Math.round((editor.split.scoreHeight / editor.split.height) * 100)
              }
              aria-valuetext={
                editor.split.shown === "code"
                  ? "Code only"
                  : editor.split.shown === "score"
                    ? "Score only"
                    : splitValue(Math.round((editor.split.scoreHeight / editor.split.height) * 100))
              }
              onKeyDown={editor.split.keySplit}
            >
              <span />
            </div>
          </div>
        )}
        {/* One panel under the score with tabs: the code, the problems and a
          label's references. The code stays mounted while another tab
          shows, so its view keeps its state. */}
        <div className={styles.codePanel} hidden={editor.split.shown === "score"}>
          <PanelTabs editor={editor} platform={archive.platform} />
          <div className={styles.editorColumn}>
            <div className={styles.code} ref={editor.state.host} data-mml-host hidden={editor.state.panel !== "code"} />
            {editor.state.panel === "references" && <ReferencesPanel editor={editor} onOpen={onOpen} />}
            {editor.state.panel === "problems" && <ProblemsPanel editor={editor} />}
          </div>
        </div>
      </div>
      {(editor.state.error || editor.state.notice) && (
        <div
          className={styles.message}
          data-error={Boolean(editor.state.error)}
          role={editor.state.error ? "alert" : "status"}
        >
          <div className={styles.messageText}>
            <span>{editor.state.error || editor.state.notice}</span>
            {editor.state.error && <ErrorDetails details={editor.state.failure?.details} />}
          </div>
          <button
            className={styles.dismiss}
            aria-label="Dismiss"
            onClick={() => {
              editor.state.setError("");
              editor.state.setNotice("");
            }}
          >
            ×
          </button>
        </div>
      )}
      {/* The keyboard docks under the score and the code, whichever show */}
      {editor.state.keyboardOpen && (
        <SequenceKeyboard
          documentId={archive.id}
          soundId={sound.sound_id}
          focusLabel={editor.state.focusSymbol}
          revision={archive.editRevision}
          transport={player}
          tracks={editor.scoring.model?.tracks.filter(track => track.notes.length).map(track => track.track) ?? []}
          span={keys}
          preferences={(draft.keyboardPreferences ??= { keyCount: FIT, live: true, octave: 4 })}
        />
      )}
      {editor.state.palette && (
        <LabelPalette
          labels={editor.navigation.allLabels}
          focusSymbol={editor.state.focusSymbol}
          entireFile={editor.state.entireFile}
          onPick={editor.commands.pickLabel}
          onClose={() => {
            editor.state.setPalette(false);
          }}
        />
      )}
    </>
  );
}
