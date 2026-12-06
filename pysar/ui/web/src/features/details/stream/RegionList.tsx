import { type KeyboardEvent, useState } from "react";
import { plural } from "../../../core/wording/words";
import view from "../../../ui/details/Details.module.css";
import { LoopIcon, PauseIcon, PlayIcon, SmallCloseIcon } from "../../../ui/icons";
import { ErrorDetails } from "../../../ui/notify/ErrorDetails";
import {
  ARCHIVE_READ_ONLY,
  deleteRegionLabel,
  EXPORT_REGIONS_TITLE,
  FROM_FILE_TITLE,
  loopRegionLabel,
  mergeRegionsLabel,
  mergeTitle,
  NO_REGIONS,
  playRegionLabel,
  REGION_NAME_TITLE,
  regionLimit,
  regionNameLabel,
  regionsIntro,
  SPLIT_NEEDS_PLAYHEAD,
  SPLIT_TITLE,
} from "../detailsWords";
import { at, length, nameProblem, regionAt, regionHint } from "./regionModel";
import styles from "./StreamRegions.module.css";
import type { RegionEditor } from "./useRegionEditor";

/**
 * The Regions section of Details. Each row of the list shows a region's times
 * and has Play, Loop, Merge and Delete. Below the list sit Split at playhead
 * and the buttons that read regions from a file and export them.
 */
export function RegionList({ editor }: { editor: RegionEditor }) {
  const { regions, audio, selected, playing, readOnly, busy } = editor;
  const items = regions.items;
  const rate = audio.sampleRate;
  const counting = readOnly || busy;
  const splitting = editor.playhead !== null && regionAt(items, editor.playhead) >= 0;
  const named = regions.named;
  const intro = regionsIntro(named);
  const full = items.length >= regions.limit;

  function keys(event: KeyboardEvent<HTMLLIElement>, index: number) {
    if (event.target !== event.currentTarget) {
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      editor.play(index, false);
    } else if ((event.key === "Delete" || event.key === "Backspace") && !counting) {
      event.preventDefault();
      editor.edit({
        kind: "delete",
        index,
      });
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const row =
        event.key === "ArrowDown" ? event.currentTarget.nextElementSibling : event.currentTarget.previousElementSibling;
      if (row instanceof HTMLElement && row.dataset.index !== undefined) {
        row.focus();
      }
    }
  }

  return (
    <section className={`${view.section} ${styles.section}`} aria-label="Regions" aria-busy={busy || undefined}>
      <h4 className={view.heading} title={intro}>
        {"Regions "}
        <span>{items.length ? plural(items.length, "region") : "None"}</span>
      </h4>
      {items.length === 0 ? (
        <p className={styles.empty}>No regions</p>
      ) : (
        <ol className={styles.list} data-named={named || undefined}>
          <li className={styles.head} aria-hidden="true">
            <span>#</span>
            {named && <span>Name</span>}
            <span>Start</span>
            <span>End</span>
            <span>Length</span>
            <span />
          </li>
          {items.map((region, index) => {
            const heard = playing?.index === index && !playing.paused;
            return (
              <li
                key={index}
                className={styles.row}
                data-index={index}
                data-selected={selected === index || undefined}
                data-odd={index % 2 === 1 || undefined}
                tabIndex={0}
                aria-label={regionHint(region, index, rate)}
                onClick={() => editor.select(index)}
                onKeyDown={event => keys(event, index)}
              >
                <span className={styles.number}>{index}</span>
                {named && (
                  <RegionName
                    index={index}
                    name={region.name}
                    disabled={readOnly || busy}
                    onRename={name => editor.edit({ kind: "rename", index, name })}
                  />
                )}
                <span>{at(region.start, rate)}</span>
                <span>{at(region.end, rate)}</span>
                <span className={styles.length}>{length(region.end - region.start, rate)}</span>
                <span className={styles.rowActions}>
                  <button
                    type="button"
                    aria-label={playRegionLabel(index, heard && !playing!.looping)}
                    data-on={(playing?.index === index && !playing.looping) || undefined}
                    onClick={event => {
                      event.stopPropagation();
                      editor.play(index, false);
                    }}
                  >
                    {heard && !playing!.looping ? <PauseIcon /> : <PlayIcon />}
                  </button>
                  <button
                    type="button"
                    aria-label={loopRegionLabel(index)}
                    title="Loop region"
                    data-on={(playing?.index === index && playing.looping) || undefined}
                    onClick={event => {
                      event.stopPropagation();
                      editor.play(index, true);
                    }}
                  >
                    <LoopIcon />
                  </button>
                  <button
                    type="button"
                    aria-label={mergeRegionsLabel(index)}
                    title={mergeTitle(index)}
                    disabled={counting || index === items.length - 1}
                    onClick={event => {
                      event.stopPropagation();
                      editor.edit({ kind: "merge", index });
                    }}
                  >
                    <MergeMark />
                  </button>
                  <button
                    type="button"
                    aria-label={deleteRegionLabel(index)}
                    title="Delete region"
                    disabled={counting}
                    onClick={event => {
                      event.stopPropagation();
                      editor.edit({ kind: "delete", index });
                    }}
                  >
                    <SmallCloseIcon />
                  </button>
                </span>
              </li>
            );
          })}
        </ol>
      )}
      <div className={view.actions}>
        {items.length > 0 && (
          <button
            type="button"
            disabled={counting || !splitting || full}
            title={full ? regionLimit(regions.limit) : splitting ? SPLIT_TITLE : SPLIT_NEEDS_PLAYHEAD}
            onClick={() => {
              if (editor.playhead !== null) {
                editor.edit({ kind: "split", sample: editor.playhead });
              }
            }}
          >
            Split at playhead
          </button>
        )}
        <button
          type="button"
          className={items.length ? undefined : view.primary}
          disabled={counting || !regions.supported}
          title={regions.supported ? FROM_FILE_TITLE : NO_REGIONS}
          onClick={editor.fromFile}
        >
          {items.length ? "Replace regions from file…" : "Add regions from file…"}
        </button>
        {items.length > 0 && (
          <button type="button" disabled={busy} title={EXPORT_REGIONS_TITLE} onClick={editor.exportRegions}>
            Export regions…
          </button>
        )}
      </div>
      {readOnly && <p className={view.note}>{ARCHIVE_READ_ONLY}</p>}
      {editor.error && (
        <div role="alert">
          <p className={styles.error}>{editor.error}</p>
          <ErrorDetails details={editor.errorDetails} />
        </div>
      )}
      {editor.message && (
        <p className={view.note} role="status">
          {editor.message}
        </p>
      )}
    </section>
  );
}

/**
 * A field that renames a region in place. Enter or leaving the field saves
 * the new name. Escape puts the old name back.
 */
export function RegionName({
  index,
  name,
  disabled,
  onRename,
}: {
  index: number;
  name: string;
  disabled: boolean;
  onRename(name: string): void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? name;
  const problem = draft === null ? null : nameProblem(draft.trim());

  function commit() {
    if (draft === null) {
      return;
    }

    const next = draft.trim();
    setDraft(null);
    if (next !== name && nameProblem(next) === null) {
      onRename(next);
    }
  }
  return (
    <input
      className={styles.nameField}
      value={value}
      placeholder="No name"
      disabled={disabled}
      spellCheck={false}
      aria-label={regionNameLabel(index)}
      aria-invalid={problem !== null || undefined}
      title={problem ?? REGION_NAME_TITLE}
      onClick={event => event.stopPropagation()}
      onChange={event => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        } else if (event.key === "Escape" && draft !== null) {
          event.preventDefault();
          setDraft(null);
        }
      }}
    />
  );
}

/** Show two region bands joining for the Merge button. */
export function MergeMark() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" className={styles.mark}>
      <path d="M2.5 5h4.5v6H2.5M13.5 5H9v6h4.5M6.5 8h3" />
    </svg>
  );
}
