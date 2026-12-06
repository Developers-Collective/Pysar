// A stream's regions in Details: the timeline under the waveform and the list
// after it. Regions are parts the game plays on their own and picks by number
// (pysar/ui/views/stream_regions.py). Switch games also find them by name, so
// their list has a name for each. Every edit is one undoable archive edit.

import { useRef, useState, useSyncExternalStore } from "react";
import type { ArchiveDocument, SoundRow } from "../../../../shared/archives";
import type {
  StreamRegions as Regions,
  StreamAudio,
  StreamDetails,
  StreamRegionEdit,
} from "../../../../shared/details";
import { useMounted } from "../../../core/useMounted";
import { fileName } from "../../../core/wording/words";
import { useInlineError } from "../../../ui/notify/ErrorDetails";
import type { SoundPlayer } from "../../player/SoundPlayer";
import { addStreamRegionsFromFile, editStreamRegions, exportStreamRegions, prepareRegionPreview } from "../detailsHost";
import { NO_REGION_EXPORT, savedFile } from "../detailsWords";
import { ARCHIVE_CLOSED } from "../fieldWords";
import { playheadSample, type Region, touching } from "./regionModel";

/** A boundary moved by dragging or keys, awaiting application to the stream. */
export interface Draft {
  index: number;
  edge: "start" | "end";
  sample: number;
  snapped: boolean;
}

/** A prepared region preview with its token and start and end in samples. */
export interface Preview {
  token: string;
  index: number;
  start: number;
  end: number;
}

interface RegionPlayback {
  index: number;
  looping: boolean;
  paused: boolean;
}

/** What the region timeline and the region list share: state and commands. */
export interface RegionEditor {
  regions: Regions;
  audio: StreamAudio;
  selected: number | null;
  select(index: number | null): void;

  /** Playhead position in stream samples. null means nothing is playing. */
  playhead: number | null;

  /** Current region preview and its playback state. null means none. */
  playing: RegionPlayback | null;
  busy: boolean;
  error: string;

  /** Technical error text for the Details disclosure. */
  errorDetails?: string;
  readOnly: boolean;
  play(index: number, loop: boolean): void;
  edit(change: StreamRegionEdit): void;
  fromFile(): void;
  exportRegions(): void;
  message: string;
}

/**
 * The regions of a stream in Details, with the commands that edit and play
 * them. Returns null when the details have no regions or no audio.
 */
export function useRegionEditor({
  archive,
  sound,
  player,
  details,
  onEdited,
}: {
  archive: ArchiveDocument;
  sound: SoundRow;
  player: SoundPlayer;
  details: StreamDetails;
  onEdited(details: StreamDetails): void;
}): RegionEditor | null {
  const state = useSyncExternalStore(player.subscribe, player.getSnapshot, player.getSnapshot);
  const [selected, setSelected] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setError] = useInlineError();
  const [message, setMessage] = useState("");
  const preview = useRef<Preview | null>(null);
  const pending = useRef(false);
  const mounted = useMounted();
  const regions = details.regions;
  const audio = details.audio;
  if (!regions || !audio) {
    return null;
  }

  const ours =
    preview.current !== null &&
    state.documentId === archive.id &&
    state.selection.eventPreview === preview.current.token;
  const live = ["playing", "paused", "loading"].includes(state.status);
  const whole = state.documentId === archive.id && state.sound?.sound_id === sound.sound_id && live;
  const heard = (whole ? state.duration : null) ?? audio.duration;
  const playhead =
    ours && live
      ? playheadSample(state.position, audio.sampleRate, preview.current)
      : whole && heard > 0
        ? Math.round(Math.min(1, state.position / heard) * audio.samples)
        : null;

  async function run(work: () => Promise<StreamDetails | null | "cancelled">) {
    if (pending.current) {
      return;
    }

    pending.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const next = await work();
      if (mounted.current && next && next !== "cancelled") {
        onEdited(next);
      }
    } catch (reason) {
      if (mounted.current) {
        setError(reason);
      }
    } finally {
      pending.current = false;
      if (mounted.current) {
        setBusy(false);
      }
    }
  }

  function edit(change: StreamRegionEdit) {
    void run(async () => {
      const result = await editStreamRegions(archive.id, sound.sound_id, change);
      if (!result) {
        throw new Error(ARCHIVE_CLOSED);
      }

      if ("error" in result) {
        setError(result);
        return null;
      }
      if (change.kind === "delete" || change.kind === "merge") {
        setSelected(null);
      }
      return result.details;
    });
  }

  function fromFile() {
    void run(async () => {
      const result = await addStreamRegionsFromFile(archive.id, sound.sound_id);
      if (!result) {
        throw new Error(ARCHIVE_CLOSED);
      }

      if ("cancelled" in result) {
        return "cancelled";
      }

      if ("error" in result) {
        setError(result);
        return null;
      }
      setSelected(null);
      return result.details;
    });
  }

  function exportRegions() {
    void run(async () => {
      const result = await exportStreamRegions(archive.id, sound.sound_id);
      if (!result) {
        throw new Error(NO_REGION_EXPORT);
      }

      if (result.error) {
        setError(result);
      } else if (result.saved && result.path) {
        setMessage(savedFile(fileName(result.path)));
      }
      return null;
    });
  }

  async function play(index: number, loop: boolean) {
    const region = regions!.items[index]!;
    const current = preview.current;

    // The same region in the same mode pauses and resumes.
    if (ours && current?.index === index && state.looping === loop && live) {
      player.toggle();
      return;
    }

    setError("");
    try {
      const prepared = await prepareRegionPreview(archive.id, sound.sound_id, region.start, region.end);
      if ("error" in prepared) {
        if (mounted.current) {
          setError(prepared);
        }
        return;
      }
      preview.current = { token: prepared.token, index, start: region.start, end: region.end };
      setSelected(index);
      player.setLoop(loop);
      await player.play(
        archive.id,
        {
          sound_id: -1,
          name: `${sound.name} / region ${index}`,
          sound_type: "STRM",
          group_name: null,
          player_index: 0,
        },
        0,
        false,
        null,
        { eventPreview: prepared.token },
      );
    } catch (reason) {
      if (mounted.current) {
        setError(reason);
      }
    }
  }

  return {
    regions,
    audio,
    selected,
    select: setSelected,
    playhead,
    playing:
      ours && live && preview.current
        ? {
            index: preview.current.index,
            looping: state.looping,
            paused: state.status === "paused",
          }
        : null,
    busy,
    error: failure?.message ?? "",
    errorDetails: failure?.details,
    message,
    readOnly: archive.readOnly === true,
    play: (index, loop) => {
      void play(index, loop);
    },
    edit,
    fromFile,
    exportRegions,
  };
}

/**
 * The draggable edges of the regions. Each region has a handle at its start.
 * It has one at its end too, unless the next region starts there.
 */
export function handles(
  items: readonly Region[],
  gap: number,
): {
  index: number;
  edge: "start" | "end";
  sample: number;
}[] {
  return items.flatMap((region, index) => [
    { index, edge: "start" as const, sample: region.start },
    ...(touching(items, index, gap) ? [] : [{ index, edge: "end" as const, sample: region.end }]),
  ]);
}
