// Canvas drawing for the score's ruler and for the overview strip under the
// lanes. Both read the Live state of drawingModel.ts. The label prefix that
// the score leaves out of section names is worked out here too.

import { type Live, sized, type Tokens } from "./drawingModel";
import { gridLines } from "./scoreLinesModel";

/**
 * The prefix that all names share, up to and including its last "_" or "-".
 * For "BGM_Track_2" and "BGM_Track_3" it is "BGM_Track_". Callers show the
 * names without it.
 *
 * The result is "" for fewer than two names or a prefix shorter than four
 * characters.
 */
export function commonPrefix(names: string[]): string {
  if (names.length < 2) {
    return "";
  }

  let prefix = names[0]!;
  for (const name of names) {
    while (!name.startsWith(prefix)) {
      prefix = prefix.slice(0, -1);
    }
  }
  const cut = Math.max(prefix.lastIndexOf("_"), prefix.lastIndexOf("-"));
  return cut >= 3 ? prefix.slice(0, cut + 1) : "";
}

/**
 * Draws the ruler: bar numbers (thinned to fit), beat ticks, the loop bracket
 * and the picked range.
 */
export function drawRuler(canvas: HTMLCanvasElement, state: Live, tokens: Tokens, dpr: number) {
  const width = canvas.parentElement?.clientWidth ?? state.width;
  const height = canvas.parentElement?.clientHeight ?? 22;
  const context = sized(canvas, width, height, dpr);
  const model = state.model;
  if (!model) {
    return;
  }

  const { zoom, left } = state;
  const x = (seconds: number) => (seconds - left) * zoom;
  if (state.range) {
    context.fillStyle = `rgb(${tokens.tint} / 12%)`;
    context.fillRect(x(state.range[0]), 0, x(state.range[1]) - x(state.range[0]), height);
    context.fillStyle = `rgb(${tokens.accent} / 80%)`;
    context.fillRect(Math.round(x(state.range[0])), 0, 1, height);
    context.fillRect(Math.round(x(state.range[1])) - 1, 0, 1, height);
  }
  if (model.loop) {
    context.fillStyle = `rgb(${tokens.accent} / 55%)`;
    context.fillRect(x(model.loop.start), height - 3, x(model.loop.end) - x(model.loop.start), 2);
  }
  const lines = gridLines(model, left, left + width / zoom, zoom);
  const barPx = (model.timeAt(model.barTicks * 2) - model.timeAt(model.barTicks)) * zoom;
  const every = [1, 2, 4, 8, 16, 32, 64, 128].find(step => step * barPx >= 34) ?? 256;
  context.font = `10px ${tokens.font}`;
  context.textBaseline = "top";
  for (const line of lines) {
    const at = Math.round(x(line.at));
    if (line.beat === 1) {
      const labelled = (line.bar - 1) % every === 0;
      context.fillStyle = `rgb(${tokens.tint} / ${labelled ? 34 : 16}%)`;
      context.fillRect(at, labelled ? height - 9 : height - 6, 1, labelled ? 9 : 6);
      if (labelled) {
        context.fillStyle = `rgb(${tokens.tint} / 62%)`;
        context.fillText(String(line.bar), at + 3, 4);
      }
    } else {
      context.fillStyle = `rgb(${tokens.tint} / 12%)`;
      context.fillRect(at, height - 3, 1, 3);
    }
  }

  // Ticks along the bottom where the draft changed since the last apply.
  context.fillStyle = tokens.dirty;
  for (const index of state.changedNotes) {
    const note = model.score.notes[index];
    if (note) {
      context.fillRect(Math.round(x(note.at)), height - 2, 2, 2);
    }
  }
}

/**
 * Draws the overview strip: the whole pass with one thin thread of notes per
 * track.
 */
export function drawNavigator(canvas: HTMLCanvasElement, state: Live, tokens: Tokens, dpr: number) {
  const width = canvas.clientWidth || state.width;
  const height = canvas.clientHeight || 18;
  const context = sized(canvas, width, height, dpr);
  const model = state.model;
  if (!model) {
    return;
  }

  const scale = width / model.scale;
  const rows = model.tracks.length;
  const h = Math.max(1, (height - 4) / Math.max(1, rows));
  model.tracks.forEach((track, index) => {
    const [r, g, b] = tokens.tracks[track.track % 16]!;
    context.fillStyle = `rgb(${r} ${g} ${b} / 70%)`;
    let last = -1;
    for (const note of track.notes) {
      const each = model.score.notes[note]!;
      const at = Math.floor(each.at * scale);
      if (at === last) {
        continue;
      }

      last = at;
      context.fillRect(
        at,
        2 + index * h,
        Math.max(1, (each.end - each.at) * scale),
        Math.max(1, h - (h > 2 ? 0.5 : 0)),
      );
    }
  });
  if (model.loop) {
    context.fillStyle = `rgb(${tokens.accent} / 70%)`;
    context.fillRect(Math.round(model.loop.start * scale), 0, 1, height);
  }
}
