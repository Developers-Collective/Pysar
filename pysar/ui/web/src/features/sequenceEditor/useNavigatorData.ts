import { EditorView } from "@codemirror/view";
import type { RefObject } from "react";
import { useMemo, useRef } from "react";
import type { SoundRow } from "../../../shared/archives";
import type { SequenceValidation } from "../../../shared/sequences";
import { labelAtLine } from "./navigatorModel";
import { type NavCallers, type NavLabel, type NavSound, type NavTrack } from "./navigatorTypes";
import type { ScoreModel } from "./score/scoreModel";
import { type SequenceDraft } from "./sequenceDrafts";
import { LABEL_LINE, sequenceFlowState } from "./sequenceFlow";

interface NavigatorDataOptions {
  validation: SequenceValidation | null;
  draft: SequenceDraft;
  view: RefObject<EditorView | null>;
  model: ScoreModel | null;
  toScore: (line: number) => number;
  focusSymbol: string;
  toCurrent: (line: number) => number;
  sound: SoundRow;
}

/** Build the label outline and callers from validated code and score facts. */
export function useNavigatorData({
  validation,
  draft,
  view,
  model,
  toScore,
  focusSymbol,
  toCurrent,
  sound,
}: NavigatorDataOptions) {
  const labels =
    validation?.labels ??
    draft.text.split("\n").flatMap((text, i) => {
      const match = LABEL_LINE.exec(text);
      return match ? [{ name: match[1]!, line: i + 1, public: !match[1]!.startsWith("_") }] : [];
    });
  const flow = view.current?.state.field(sequenceFlowState);

  // Labels at their current positions, in text order.
  const allLabels = useMemo<NavLabel[]>(() => {
    const doc = view.current?.state.doc;
    const list =
      flow && doc
        ? flow.labels.map(label => ({
            ...label,
            line: doc.lineAt(Math.min(label.pos, doc.length)).number,
          }))
        : (draft.document.flow?.labels ?? []);
    return [...list].sort((a, b) => a.line - b.line);
  }, [flow, draft.document.flow]);

  // Navigator data. The last label references are kept while a re-check is
  // pending.
  const lastCallers = useRef<ReadonlyMap<string, NavCallers>>(new Map());
  const callers = useMemo<ReadonlyMap<string, NavCallers>>(() => {
    const doc = view.current?.state.doc;
    if (!flow?.valid || !doc) {
      return lastCallers.current;
    }

    const result = new Map<string, NavCallers>();
    for (const [symbol, refs] of flow.references) {
      const from = refs.commands.map(edge => {
        const line = doc.lineAt(Math.min(edge.from, doc.length)).number;
        return {
          line,
          label: labelAtLine(allLabels, line),
        };
      });
      result.set(symbol, { count: refs.commands.length, from });
    }
    return (lastCallers.current = result);
  }, [flow, allLabels]);
  const labelTracks = useMemo(() => {
    const result = new Map<string, number[]>();
    if (!model) {
      return result;
    }

    for (const label of allLabels) {
      const tracks = model.lineTracks.get(toScore(label.line));
      if (tracks?.length) {
        result.set(
          label.symbol,
          [...tracks].sort((a, b) => a - b),
        );
      }
    }
    return result;
  }, [model, allLabels, toScore]);
  const navTracks = useMemo<NavTrack[]>(() => {
    const byTrack = new Map<number, NavTrack>();
    const add = (track: number, label: NavLabel | null, line: number | null) => {
      if (!byTrack.has(track)) {
        byTrack.set(track, {
          track,
          instrument: model?.byTrack.get(track)?.instrument ?? null,
          label,
          line: label?.line ?? line,
        });
      }
    };
    add(0, allLabels.find(label => label.symbol === focusSymbol) ?? null, null);
    for (const label of allLabels) {
      if (label.kind === "track" && label.included && label.track !== undefined) {
        add(label.track, label, null);
      }
    }
    for (const track of model?.tracks ?? []) {
      const note = model!.score.notes[track.notes[0] ?? -1];
      add(track.track, null, note ? toCurrent(note.line) : null);
    }
    return [...byTrack.values()].sort((a, b) => a.track - b.track);
  }, [allLabels, focusSymbol, model, toCurrent]);
  const otherSounds = useMemo<NavSound[]>(
    () => (draft.document.details.file?.sounds ?? []).filter(each => each.soundId !== sound.sound_id),
    [draft.document.details.file, sound.sound_id],
  );

  return { flow, labels, allLabels, labelTracks, callers, navTracks, otherSounds };
}
