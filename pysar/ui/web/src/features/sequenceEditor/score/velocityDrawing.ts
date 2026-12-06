import { clamp } from "../../../core/common";
import { keysHeight, type Live, type Row, type Tokens } from "./drawingModel";
import { type ScoreNote, visibleNotes } from "./scoreModel";

// How long the ring around dropped notes takes to fade, in ms.
export const SETTLE_MS = 260;

/**
 * The velocity that a note's bar shows: the velocity written in the code.
 *
 * The score's velocity can be lower when the track sets a velocity range. The
 * bar falls back to the score's velocity when the code's value is unknown. An
 * edited or a new note shows the velocity of its edit.
 */
export const velocityOf = (state: Live, note: ScoreNote, index: number) =>
  note.edited || note.ghost ? note.velocity : (state.edit?.velocity(index) ?? note.velocity);

/**
 * Draw the velocity strip under an open lane, one bar per note. Picked and
 * hovered notes draw last and bright.
 */
export function drawVelocities(
  context: CanvasRenderingContext2D,
  row: Row,
  state: Live,
  tokens: Tokens,
  x: (seconds: number) => number,
  left: number,
  right: number,
) {
  const model = state.model!;
  const top = keysHeight(row);
  const strip = row.strip!;
  const [r, g, b] = tokens.tracks[row.track.track % 16]!;
  context.fillStyle = `rgb(0 0 0 / ${12 * tokens.shade}%)`;
  context.fillRect(0, top, state.width, strip);
  context.fillStyle = `rgb(${tokens.tint} / 8%)`;
  context.fillRect(0, top, state.width, 1);

  // Midline guide.
  context.fillStyle = `rgb(${tokens.tint} / 4%)`;
  context.fillRect(0, top + 3 + (strip - 6) / 2, state.width, 1);
  const muted = state.heard ? !state.heard.has(row.track.track) : false;
  const notes = model.score.notes;
  const barWidth = clamp(state.zoom * 0.012, 2, 4);
  let lastX = -10;
  const picked: number[] = [];
  for (const index of visibleNotes(model, row.track, left, right)) {
    const note = notes[index]!;
    if (state.selected.has(index) || state.hover?.has(index)) {
      picked.push(index);
      continue;
    }
    const at = Math.round(x(note.at));
    if (at - lastX < 1 && !note.ghost) {
      continue;
    }

    lastX = at;
    const velocity = velocityOf(state, note, index);
    const h = Math.max(1, ((strip - 6) * velocity) / 127);
    context.fillStyle = note.ghost ? `rgb(${tokens.ring} / 55%)` : `rgb(${r} ${g} ${b} / ${muted ? 0.25 : 0.62})`;
    context.fillRect(at, top + strip - 3 - h, barWidth, h);
  }
  for (const index of picked) {
    const note = notes[index]!;
    const velocity = velocityOf(state, note, index);
    const h = Math.max(1, ((strip - 6) * velocity) / 127);
    const at = Math.round(x(note.at));
    context.fillStyle = `rgb(${r} ${g} ${b})`;
    context.fillRect(at, top + strip - 3 - h, barWidth, h);
    context.fillStyle = `rgb(${tokens.ring} / ${state.selected.has(index) ? 95 : 60}%)`;
    context.fillRect(at - 1, top + strip - 3 - h, barWidth + 2, 1.5);
  }
}
