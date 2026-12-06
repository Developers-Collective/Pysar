import type { PointerEvent as ReactPointerEvent, RefObject } from "react";
import { clamp } from "../../../core/common";
import { plural } from "../../../core/wording/words";
import { formatPlaybackTime as time } from "../../player/playerTime";
import { type Live, type Row } from "./drawingModel";
import { barOf, formatLines } from "./scoreLinesModel";
import { chordOf, keyName, type ScoreModel } from "./scoreModel";
import { CHORD_PX, MOST_KEYS, type ScoreViewProps } from "./scoreViewTypes";
import { notePosition, pendingNotePosition, sharedNoteEdit } from "./scoreWords";

/**
 * Show the tooltip for the note under the pointer and highlight that note.
 *
 * Notes in the same lane that start together with it count as a chord. The
 * chord shares one tooltip. When no note is under the pointer, the tooltip
 * hides.
 */
export function showScoreHover(
  context: {
    model: ScoreModel | null;
    hitNote: (clientX: number, clientY: number) => number | null;
    tooltip: RefObject<HTMLDivElement | null>;
    hideTooltip: () => void;
    zoom: number;
    live: RefObject<Live>;
    requestDraw: () => void;
    props: ScoreViewProps;
    rowAtY: (clientY: number) => { row: Row; y: number } | null;
    root: RefObject<HTMLDivElement | null>;
    size: { width: number };
  },
  event: ReactPointerEvent<HTMLDivElement>,
) {
  const { model, hitNote, tooltip, hideTooltip, zoom, live, requestDraw, props, rowAtY, root, size } = context;

  if (!model) {
    return;
  }

  const index = hitNote(event.clientX, event.clientY);
  const element = tooltip.current!;
  if (index === null) {
    hideTooltip();
    return;
  }
  const chord = chordOf(model, index, Math.max(0.002, CHORD_PX / zoom));
  const key = chord.join();
  if ([...(live.current.hover ?? [])].join() !== key) {
    live.current.hover = new Set(chord);
    requestDraw();
  }
  const note = model.score.notes[index]!;
  const where = `bar ${barOf(model, note.at)} at ${time(note.at)}`;

  // The edit hint says how often the note's line plays. In an open lane it also
  // says why the note's timing can't change, if it can't.
  const info = props.editing && !props.editing.off ? props.editing.info(index) : null;
  const timing = info && rowAtY(event.clientY)?.row.expanded ? props.editing!.can(index).time : true;
  const editHint = [
    info && info.plays > 1
      ? sharedNoteEdit(info.plays, info.tracks.length > 1 ? ` on tracks ${info.tracks.join(", ")}` : "")
      : "",
    timing !== true ? timing : "",
  ]
    .filter(Boolean)
    .join("\n");
  if (note.ghost) {
    element.textContent = pendingNotePosition(keyName(note.key), note.velocity, where, info?.line ?? "–");
  } else if (chord.length === 1) {
    element.textContent = notePosition(
      keyName(note.key),
      note.velocity,
      where,
      props.toLine(note.line),
      editHint ? `\n${editHint}` : "",
    );
  } else {
    const notes = chord.map(each => model.score.notes[each]!);
    const keys = [...new Set(notes.map(each => keyName(each.key)))];
    const velocities = notes.map(each => each.velocity);
    const low = Math.min(...velocities);
    const high = Math.max(...velocities);
    element.textContent =
      `${plural(chord.length, "note")}: ${keys.slice(0, MOST_KEYS).join(" ")}${
        keys.length > MOST_KEYS ? ` +${keys.length - MOST_KEYS}` : ""
      }\n` +
      ("velocity " +
        (low === high ? low : `${low}–${high}`) +
        " in " +
        where +
        ", " +
        formatLines(notes.map(each => props.toLine(each.line))) +
        (editHint ? `\n${editHint}` : ""));
  }
  const box = root.current!.getBoundingClientRect();
  element.hidden = false;
  element.style.transform = `translate(${clamp(
    event.clientX - box.left + 12,
    0,
    Math.max(0, size.width - element.offsetWidth - 4),
  )}px, ${event.clientY - box.top + 14}px)`;
}
