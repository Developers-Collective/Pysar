import { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { AltoEvent, AltoEventSummary, AltoLiveState, AltoProperty } from "../../../shared/altoEvents";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { SoundPlayerContext } from "../player/playerContext";
import {
  acknowledgeLiveInputs,
  eventInputs,
  initialEventInputs,
  liveEventInputs,
  noSnapshot,
  noSubscribe,
  type PendingLiveInput,
} from "./altoEventModel";
import {
  getAltoEvent,
  getAltoLivePreview,
  prepareAltoEventPreview,
  prepareAltoLivePreview,
  updateAltoLivePreview,
} from "./altoHost";
import { PREPARE_FAILED } from "./altoWords";
import { liveEventUpdates } from "./liveEventUpdates";

interface EventAnswer {
  key: string;
  value?: AltoEvent;
  error?: string;
}

/**
 * Manage property inputs, random seed and live/snapshot playback for an Alto
 * BGM event pane.
 */
export function useEventPane({
  archive,
  event,
  globals,
}: {
  archive: ArchiveTab;
  event: AltoEventSummary;
  globals: AltoProperty[];
}) {
  const player = useContext(SoundPlayerContext);
  const state = useSyncExternalStore(player?.subscribe ?? noSubscribe, player?.getSnapshot ?? noSnapshot);
  const mine =
    state?.documentId === archive.id &&
    state.sound?.name === event.name &&
    Boolean(state.selection.eventPreview || state.selection.eventLive);

  const [mode, setMode] = useState<"live" | "snapshot">("live");
  const liveToken = mine ? state?.selection.eventLive : undefined;
  const running = mine && (state?.status === "playing" || state?.status === "loading" || state?.status === "paused");

  const [live, setLive] = useState<{ token: string; value: AltoLiveState } | null>(null);
  const liveState = liveToken === live?.token ? live?.value : null;
  const [liveError, setLiveError] = useState("");
  const updates = useRef<ReturnType<typeof liveEventUpdates> | null>(null);

  const properties = useMemo(() => [...globals, ...event.properties], [globals, event.properties]);
  const [inputs, setInputs] = useState(() => initialEventInputs(properties));
  const inputsRef = useRef(inputs);

  // Polls skip fields the user is actively focusing, fields with unparseable
  // text, and edits not yet acknowledged by the live preview's revision.
  const focused = useRef(new Set<string>());
  const invalid = useRef(new Set<string>());
  const pending = useRef<Record<string, PendingLiveInput>>({});

  function setFieldValues(values: Record<string, string>): void {
    inputsRef.current = values;
    setInputs(values);
  }

  const [seed, setSeed] = useState("0");
  const parsed = eventInputs(properties, inputs, seed);
  const requestKey = JSON.stringify([parsed.values, parsed.seed]);
  const [answer, setAnswer] = useState<EventAnswer | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [playError, setPlayError] = useState("");

  const preparation = useRef<object | null>(null);
  useEffect(
    () => () => {
      preparation.current = null;
    },
    [],
  );

  useEffect(() => {
    setLiveError("");
    pending.current = {};
    if (!liveToken) {
      return;
    }

    let active = true;
    let timer = 0;

    const channel = liveEventUpdates(
      async patch => {
        const selected = player?.getSnapshot();
        if (selected?.documentId !== archive.id || selected.selection.eventLive !== liveToken) {
          return { error: null };
        }

        const sent = Object.fromEntries(
          Object.keys(patch)
            .map(id => [id, pending.current[id]!])
            .filter(([, command]) => command),
        );

        try {
          const result = await updateAltoLivePreview(archive.id, liveToken, patch);
          if (active) {
            pending.current = acknowledgeLiveInputs(
              pending.current,
              sent,
              result.error === null ? result.revision : null,
            );
          }

          return result;
        } catch (error) {
          if (active) {
            pending.current = acknowledgeLiveInputs(pending.current, sent, null);
          }
          throw error;
        }
      },
      error => {
        if (active) {
          setLiveError(error);
        }
      },
    );
    updates.current = channel;

    async function poll(): Promise<void> {
      try {
        const polled = await getAltoLivePreview(archive.id, liveToken!);
        if (!active) {
          return;
        }

        if ("error" in polled) {
          setLiveError(polled.error);
          return;
        }

        setLive({ token: liveToken!, value: polled });
        const synced = liveEventInputs(
          inputsRef.current,
          polled.properties,
          polled.revision,
          new Set([...focused.current, ...invalid.current]),
          pending.current,
        );
        pending.current = synced.pending;
        setFieldValues(synced.inputs);

        if (!polled.ended && running) {
          timer = window.setTimeout(() => void poll(), 250);
        }
      } catch (error) {
        if (active) {
          setLiveError(String(error));
        }
      }
    }

    void poll();

    return () => {
      active = false;
      window.clearTimeout(timer);
      channel.close();
      if (updates.current === channel) {
        updates.current = null;
      }
    };
  }, [archive.id, liveToken, running, player]);

  useEffect(() => {
    let active = true;
    setPlayError("");
    if (parsed.error !== null || mode === "live") {
      return;
    }

    const timer = window.setTimeout(() => {
      void getAltoEvent(archive.id, event.name, parsed.values, parsed.seed).then(
        value => {
          if (active) {
            setAnswer({ key: requestKey, value });
          }
        },
        reason => {
          if (active) {
            setAnswer({ key: requestKey, error: String(reason) });
          }
        },
      );
    }, 120);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [archive.id, event.name, requestKey, mode]);

  const current = answer?.key === requestKey ? answer : null;
  const detail = current?.value;
  const canPlay = Boolean(
    player && (mode === "live" || (detail?.layers.length && !detail.problems.length)) && !parsed.error && !preparing,
  );

  async function play(): Promise<void> {
    if (!player || parsed.error !== null || !canPlay || preparation.current) {
      return;
    }

    const request = {};
    const previous = player.getSnapshot();
    preparation.current = request;
    setPreparing(true);
    setPlayError("");

    try {
      const preview =
        mode === "live"
          ? await prepareAltoLivePreview(archive.id, event.name, parsed.values, parsed.seed)
          : await prepareAltoEventPreview(archive.id, event.name, parsed.values, parsed.seed);
      if (preparation.current !== request) {
        return;
      }

      const selected = player.getSnapshot();
      if (
        selected.documentId !== previous.documentId ||
        selected.sound !== previous.sound ||
        selected.selection !== previous.selection
      ) {
        return;
      }

      if (preview.error || !preview.token) {
        setPlayError(preview.error ?? PREPARE_FAILED);
        return;
      }

      await player.play(
        archive.id,
        {
          sound_id: -1,
          name: event.name,
          sound_type: "STRM",
          group_name: null,
          player_index: 0,
        },
        0,
        false,
        null,
        mode === "live" ? { eventLive: preview.token } : { eventPreview: preview.token },
      );
    } catch (reason) {
      if (preparation.current === request) {
        setPlayError(String(reason));
      }
    } finally {
      if (preparation.current === request) {
        preparation.current = null;
        setPreparing(false);
      }
    }
  }

  function stop(): void {
    preparation.current = null;
    setPreparing(false);
    updates.current?.close();
    updates.current = null;
    if (mine) {
      player?.stop();
    }
  }

  function reset(): void {
    setFieldValues(initialEventInputs(properties));
    setSeed("0");
    invalid.current.clear();
    if (running && liveToken) {
      pending.current = Object.fromEntries(properties.map(prop => [prop.id, { value: prop.initial, revision: null }]));
      updates.current?.update(Object.fromEntries(properties.map(prop => [prop.id, prop.initial])));
    }
  }

  const change = (id: string, value: string): void => {
    setFieldValues({ ...inputsRef.current, [id]: value });
    const property = properties.find(each => each.id === id)!;
    const edited = eventInputs([property], { [id]: value }, "0");
    if (edited.error === null) {
      invalid.current.delete(id);
    } else {
      invalid.current.add(id);
    }

    if (running && liveToken && edited.error === null) {
      pending.current[id] = { value: edited.values[id]!, revision: null };
      updates.current?.update(edited.values);
    }
  };

  const focus = (id: string, editing: boolean): void => {
    if (editing) {
      focused.current.add(id);
    } else {
      focused.current.delete(id);
    }
  };

  const errorText = parsed.error || (mode === "snapshot" && current?.error) || liveError || playError || "";

  return {
    mode,
    setMode,
    paused: state?.status === "paused",
    mine,
    running,
    liveActive: Boolean(running && liveToken),
    liveState,
    inputs,
    seed,
    setSeed,
    preparing,
    loadingSnapshot: mode === "snapshot" && !current,
    detail,
    canPlay,
    errorText,
    problems: mode === "live" ? (liveState?.problems ?? []) : (detail?.problems ?? []),
    warnings: mode === "live" ? (liveState?.warnings ?? []) : (detail?.warnings ?? []),
    waiting: mode === "live" ? (liveState?.waiting ?? []) : (detail?.waiting ?? []),
    togglePause: () => player?.toggle(),
    play,
    stop,
    reset,
    change,
    focus,
  };
}
