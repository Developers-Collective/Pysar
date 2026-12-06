import type { EventLanesProps } from "./EventLanes";
import { type EventModel } from "./eventLanesModel";
import { type ScoreModel } from "./scoreModel";

export type Pending = Map<number, number | null>;

/**
 * A value being typed for an existing or new event.
 *
 * x and y are the field's place in the stack's timeline. clientX and clientY
 * are the screen point where the field opened. A notice about the typed value
 * shows there.
 */
export interface Editing {
  index: number | null;
  stack: string;
  strip: string;
  at: number;
  anchor: number | null;
  x: number;
  y: number;
  clientX: number;
  clientY: number;
  text: string;

  /**
   * Set for a new event that goes in at a tick of a track instead of before a
   * line. track is then set too.
   */
  tick?: number;
  track?: number;
}

/** What useEventEdits needs from the event lanes to edit their events. */
export interface EventEditsOptions {
  props: EventLanesProps;
  events: EventModel | null;
  model: ScoreModel;
  zoom: number;
  width: number;
  x(seconds: number): number;
  dragged: { index: number; value: number } | null;
  selected: { index: number; identity: string } | null;
  setSelected(selected: { index: number; identity: string } | null): void;
}
