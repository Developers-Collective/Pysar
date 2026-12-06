import type { EventLanesProps } from "./EventLanes";
import { snapTick } from "./editing/noteOverlay";
import { HIT_PX } from "./eventInputModel";
import { type EventModel, type EventStack, type EventStrip } from "./eventLanesModel";
import { type ScoreModel, visibleNotes } from "./scoreModel";
import { eventInsertPrompt, repeatedEventLine, SCORE_INCOMPLETE } from "./scoreWords";

interface EventAnchorCandidate {
  at: number;
  tick: number;
  line: number;
}

/**
 * Find where a new event of a strip goes when the user clicks at a time.
 *
 * Near a note or an event of the track, anchor is the code line of the first
 * one that starts at that tick. The new event goes before that line. Away from
 * the track's notes and events, anchor is null and tick is the grid tick to
 * pass to placeLine. existing is the strip's event that already sits at that
 * tick, if any.
 *
 * The result is { error } with a message when the event can't go there.
 */
export function eventAnchorAt(
  context: {
    model: ScoreModel;
    zoom: number;
    events: EventModel | null;
    props: EventLanesProps;
  },
  stack: EventStack,
  strip: EventStrip,
  seconds: number,
) {
  const { model, zoom, events, props } = context;

  if (model.score.truncated) {
    return { error: SCORE_INCOMPLETE };
  }

  const slack = HIT_PX / zoom;

  // The player's stack (tempo, main volume) has no track of its own. A new
  // player control goes into the track that already sets that control.
  const track = stack.track ?? events!.events[strip.events[0]!]?.track ?? null;

  // Away from the track's notes and events, snap to the grid. placeLine then
  // splits the wait at that tick. Near a note or an event, fall through to the
  // code below. It inserts the new event before the line of that note or
  // event.
  if (props.place && track !== null) {
    const lane = model.byTrack.get(track);
    const nearNote = lane
      ? [...visibleNotes(model, lane, seconds - slack, seconds + slack)].some(
          index => Math.abs(model.score.notes[index]!.at - seconds) <= slack && !model.score.notes[index]!.ghost,
        )
      : false;
    const nearEvent = events!.events.some(event => event.track === track && Math.abs(event.at - seconds) <= slack);
    if (!nearNote && !nearEvent) {
      const tick = snapTick(model.tickAt(seconds), props.step ?? 1);
      const there =
        strip.events.find(index => events!.events[index]!.track === track && events!.events[index]!.tick === tick) ??
        null;
      if (there !== null) {
        return { anchor: null, at: events!.events[there]!.at, tick, existing: there };
      }

      return { anchor: null, at: model.timeAt(tick), tick, existing: null, track };
    }
  }
  const candidates: EventAnchorCandidate[] = [];
  if (track !== null) {
    const lane = model.byTrack.get(track);
    if (lane) {
      for (const index of visibleNotes(model, lane, seconds - slack, seconds + slack)) {
        const note = model.score.notes[index]!;
        if (Math.abs(note.at - seconds) <= slack) {
          candidates.push(note);
        }
      }
    }
  }
  for (const event of events!.events) {
    if (event.track === track && Math.abs(event.at - seconds) <= slack) {
      candidates.push(event);
    }
  }
  if (!candidates.length) {
    return {
      error: eventInsertPrompt(track ?? 0, strip.meta.label.toLowerCase()),
    };
  }

  const nearest = candidates.reduce((a, b) => (Math.abs(a.at - seconds) <= Math.abs(b.at - seconds) ? a : b));
  const same = candidates.filter(each => each.tick === nearest.tick).sort((a, b) => a.line - b.line);
  const existing =
    strip.events.find(
      index => events!.events[index]!.tick === nearest.tick && events!.events[index]!.track === track,
    ) ?? null;
  const anchor = same[0]!;
  const runs = events!.lineRuns.get(anchor.line) ?? 0;
  if (existing === null && runs !== 1) {
    return {
      error: repeatedEventLine(props.toLine(anchor.line), runs),
    };
  }

  return { anchor: anchor.line, at: nearest.at, tick: nearest.tick, existing };
}
