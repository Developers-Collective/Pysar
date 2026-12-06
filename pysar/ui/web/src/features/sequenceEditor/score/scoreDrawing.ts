import { ease, keysHeight, type Live, noteGeometry, type Row, roundRect, sized, type Tokens } from "./drawingModel";
import { gridLines } from "./scoreLinesModel";
import { anonymous, isBlackKey, keyName, visibleNotes } from "./scoreModel";
import { commonPrefix } from "./scoreOverviewDrawing";
import { drawVelocities, SETTLE_MS } from "./velocityDrawing";

/**
 * Draw one track's lane on its canvas. Returns true while an animation in the
 * lane still needs another frame.
 */
export function drawLane(
  canvas: HTMLCanvasElement,
  row: Row,
  state: Live,
  tokens: Tokens,
  dpr: number,
  now: number,
): boolean {
  const model = state.model!;
  const { width, zoom, left } = state;
  const height = row.height;
  const context = sized(canvas, width, height, dpr);
  const x = (seconds: number) => (seconds - left) * zoom;
  const right = left + width / zoom;
  let again = false;

  // Alternate lane shading. Open lanes get key stripes.
  if (row.index % 2) {
    context.fillStyle = `rgb(${tokens.tint} / 2%)`;
    context.fillRect(0, 0, width, height);
  }
  if (row.expanded) {
    const keys = row.track.high - row.track.low + 1;
    const keyHeight = keysHeight(row) / keys;
    for (let key = row.track.low; key <= row.track.high; key++) {
      const y = (row.track.high - key) * keyHeight;
      if (isBlackKey(key)) {
        context.fillStyle = `rgb(0 0 0 / ${16 * tokens.shade}%)`;
        context.fillRect(0, y, width, keyHeight);
      }
      if (key % 12 === 0) {
        context.fillStyle = `rgb(${tokens.tint} / 9%)`;
        context.fillRect(0, y + keyHeight - 0.5, width, 0.5);
      }
    }
  }

  // Shade the loop and draw a dotted line at its start. Shade what lies past
  // the cut, where the host stopped a pass that ran too long. Shade the range
  // picked on the ruler.
  if (model.loop) {
    context.fillStyle = `rgb(${tokens.accent} / 5%)`;
    context.fillRect(x(model.loop.start), 0, x(model.loop.end) - x(model.loop.start), height);
    context.fillStyle = `rgb(${tokens.accent} / 45%)`;
    for (let y = 0; y < height; y += 4) {
      context.fillRect(Math.round(x(model.loop.start)), y, 1, 2);
    }
  }
  if (model.cut !== null) {
    context.fillStyle = `rgb(${tokens.tint} / 5%)`;
    context.fillRect(x(model.cut), 0, width - x(model.cut), height);
  }
  if (state.range) {
    context.fillStyle = `rgb(${tokens.tint} / 7%)`;
    context.fillRect(x(state.range[0]), 0, x(state.range[1]) - x(state.range[0]), height);
  }

  // Draw the snap grid in open lanes when its steps are finer than beats and
  // at least 9px apart.
  const edit = state.edit ?? null;
  if (row.expanded && edit && edit.step > 1 && edit.step < model.barTicks / 4) {
    const stepPx = (model.timeAt(edit.step * 2) - model.timeAt(edit.step)) * zoom;
    if (stepPx >= 9) {
      context.fillStyle = `rgb(${tokens.tint} / 2.4%)`;
      for (
        let tick = Math.floor(model.tickAt(left) / edit.step) * edit.step;
        tick <= model.tickAt(right);
        tick += edit.step
      ) {
        if (tick % (model.barTicks / 4) !== 0) {
          context.fillRect(Math.round(x(model.timeAt(tick))), 0, 1, keysHeight(row));
        }
      }
    }
  }
  for (const line of gridLines(model, left, right, zoom)) {
    context.fillStyle = line.beat === 1 ? `rgb(${tokens.tint} / ${row.expanded ? 9 : 6}%)` : `rgb(${tokens.tint} / 3%)`;
    context.fillRect(Math.round(x(line.at)), 0, 1, height);
  }
  context.fillStyle = `rgb(${tokens.tint} / 6%)`;
  context.fillRect(0, height - 1, width, 1);

  // Section labels in open lanes, where there's room.
  if (row.expanded) {
    context.font = `9px ${tokens.font}`;
    context.textBaseline = "top";
    const sections = row.track.sections;
    const prefix = commonPrefix(sections.filter(mark => !anonymous(mark.name)).map(mark => mark.name!));
    const [r, g, b] = tokens.tracks[row.track.track % 16]!;
    sections.forEach((mark, index) => {
      const at = x(mark.at);
      const next = sections[index + 1] ? x(sections[index + 1]!.at) : width;
      if (next < 0 || at > width) {
        return;
      }

      context.fillStyle = `rgb(${r} ${g} ${b} / 22%)`;
      context.fillRect(Math.round(at), 0, 1, height);
      if (!anonymous(mark.name) && next - at > 34) {
        const name = mark.name!.length > prefix.length + 1 ? mark.name!.slice(prefix.length) : mark.name!;
        context.fillStyle = `rgb(${r} ${g} ${b} / 70%)`;
        context.fillText(name, Math.max(at, 0) + 4, 3, Math.max(10, next - Math.max(at, 0) - 8));
      }
    });
  }
  const notes = model.score.notes;
  const position = state.playback.position;
  const muted = state.heard ? !state.heard.has(row.track.track) : false;
  const [r, g, b] = tokens.tracks[row.track.track % 16]!;
  const intro = state.intro ? ease((now - state.intro) / 520) : 1;
  if (intro < 1) {
    again = true;
  }
  const revealAt = left + (width / zoom) * intro;
  const tweenPart = state.tween ? ease((now - state.tween.at) / 170) : 1;
  if (state.tween && tweenPart < 1) {
    again = true;
  }
  const pulse = state.pulse && now - state.pulse.at < 1100 ? (now - state.pulse.at) / 1100 : null;
  if (pulse !== null) {
    again = true;
  }

  // Dropped notes get a short expanding ring.
  const settle = model.settle && now - model.settle.at < SETTLE_MS ? (now - model.settle.at) / SETTLE_MS : null;
  if (settle !== null) {
    again = true;
  }
  const rings: [number, number, number, number, string][] = [];
  const ghosts: [number, number, number, number, boolean][] = [];

  // Dim the score while the code has errors. The score still shows the code
  // from before them.
  context.globalAlpha = state.stale ? 0.42 : 1;

  // Skip a tiny note that lands on the same pixel as the note before it. That's
  // common when zoomed out.
  let lastX = -1;
  let lastY = -1;
  for (const index of visibleNotes(model, row.track, left, right)) {
    const note = notes[index]!;
    if (note.at > revealAt) {
      break;
    }

    const hovered = state.hover?.has(index) ?? false;
    if (
      (note.end - note.at) * zoom < 1.5 &&
      !state.selected.has(index) &&
      !state.cursorNotes.has(index) &&
      !state.changedNotes.has(index) &&
      !hovered
    ) {
      const px = Math.round(x(note.at));
      const py = Math.round(noteGeometry(row, note.key).y);
      if (px === lastX && py === lastY) {
        continue;
      }

      lastX = px;
      lastY = py;
    }
    let key = note.key;
    let at = note.at;
    let end = note.end;
    if (state.tween && tweenPart < 1) {
      const from = state.tween.from[index];
      if (from) {
        key = from.key + (note.key - from.key) * tweenPart;
        at = from.at + (note.at - from.at) * tweenPart;
        end = from.end + (note.end - from.end) * tweenPart;
      }
    }
    const geometry = noteGeometry(row, key);
    const x0 = x(at);
    const w = Math.max(row.expanded ? 2 : 1.5, (end - at) * zoom - (row.expanded ? 1 : 0.5));

    // Ghost notes (pending or refused) draw as lightly filled outlines.
    if (note.ghost) {
      ghosts.push([x0, geometry.y, w, geometry.h, note.ghost === "refused"]);
      continue;
    }
    const loud = note.velocity / 127;
    const selected = state.selected.has(index);
    const ringed = state.cursorNotes.has(index);
    const ahead = position !== null && note.at > position;
    const sounding = position !== null && note.at <= position && note.end > position;
    let alpha = row.expanded ? 0.36 + 0.64 * loud : 0.48 + 0.52 * loud;
    if (muted) {
      alpha *= 0.3;
    }
    if (selected || hovered) {
      alpha = 1;
    }
    context.fillStyle =
      ahead && !selected ? `rgb(${tokens.tint} / ${muted ? 10 : 24}%)` : `rgb(${r} ${g} ${b} / ${alpha})`;
    roundRect(context, x0, geometry.y, w, geometry.h, Math.min(row.expanded ? 2 : geometry.h / 2, w / 2));
    context.fill();
    if (sounding && !muted) {
      context.fillStyle = `rgb(255 255 255 / ${tokens.shade < 1 ? 45 : 34}%)`;
      context.fill();
    }
    if (pulse !== null && state.pulse!.notes.has(index)) {
      context.fillStyle = `rgb(${tokens.ring} / ${(1 - pulse) * (1 - pulse) * 0.75})`;
      context.fill();
      rings.push([
        x0 - 2 - pulse * 3,
        geometry.y - 2 - pulse * 3,
        w + 4 + pulse * 6,
        geometry.h + 4 + pulse * 6,
        `rgb(${r} ${g} ${b} / ${(1 - pulse) * 0.9})`,
      ]);
    }
    if (row.expanded && w > 24 && geometry.h >= 7 && !ahead) {
      context.fillStyle = "rgb(16 14 24 / 75%)";
      context.font = `600 ${Math.min(9, geometry.h)}px ${tokens.font}`;
      context.textBaseline = "middle";
      context.fillText(keyName(note.key), x0 + 3, geometry.y + geometry.h / 2 + 0.5, w - 5);
    }
    if (selected) {
      rings.push([x0 - 1, geometry.y - 1, w + 2, geometry.h + 2, `rgb(${tokens.ring} / 92%)`]);
    } else if (ringed) {
      rings.push([x0 - 1.5, geometry.y - 1.5, w + 3, geometry.h + 3, `rgb(${r} ${g} ${b})`]);
    } else if (hovered && (state.hover?.size ?? 0) > 1) {
      rings.push([x0 - 1, geometry.y - 1, w + 2, geometry.h + 2, `rgb(${tokens.tint} / 55%)`]);
    }
    if (settle !== null && model.settle!.notes.has(index)) {
      const open = ease(settle) * 4;
      rings.push([
        x0 - 1 - open,
        geometry.y - 1 - open,
        w + 2 + open * 2,
        geometry.h + 2 + open * 2,
        `rgb(${tokens.ring} / ${0.7 * (1 - settle)})`,
      ]);
    }

    // Highlight the hovered note's end handle. Dragging it changes the length.
    if (row.expanded && edit?.edge === index && w > 6) {
      context.fillStyle = `rgb(${tokens.ring} / 85%)`;
      context.fillRect(x0 + w - 2, geometry.y + 1, 1.5, Math.max(1, geometry.h - 2));
    }
    if (state.changedNotes.has(index)) {
      context.fillStyle = tokens.dirty;
      context.fillRect(x0, geometry.y + geometry.h + (row.expanded ? 0 : 1), Math.max(2, Math.min(w, 6)), 1.5);
    }
  }
  context.globalAlpha = 1;
  for (const [gx, gy, gw, gh, refused] of ghosts) {
    context.fillStyle = refused ? `rgb(${tokens.tint} / 10%)` : `rgb(${r} ${g} ${b} / 45%)`;
    roundRect(context, gx, gy, gw, gh, Math.min(2, gw / 2));
    context.fill();
    context.setLineDash([3, 2]);
    context.strokeStyle = refused ? `rgb(${tokens.tint} / 55%)` : `rgb(${tokens.ring} / 80%)`;
    context.lineWidth = 1;
    roundRect(context, gx + 0.5, gy + 0.5, gw - 1, gh - 1, 2);
    context.stroke();
    context.setLineDash([]);
  }
  for (const [rx, ry, rw, rh, color] of rings) {
    context.strokeStyle = color;
    context.lineWidth = 1;
    roundRect(context, rx + 0.5, ry + 0.5, rw - 1, rh - 1, 3);
    context.stroke();
  }
  if (row.expanded && row.strip) {
    drawVelocities(context, row, state, tokens, x, left, right);
  }
  return again;
}
