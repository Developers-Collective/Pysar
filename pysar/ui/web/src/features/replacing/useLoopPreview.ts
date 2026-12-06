import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { PlayerState } from "../player/playerTypes";
import type { SoundPlayer } from "../player/SoundPlayer";
import type { LoopChoice } from "./replaceTypes";
import { useLoopAudition } from "./useLoopAudition";
import { noSnapshot, noSubscribe } from "./useReplacementAudition";

/** Plays an audio file with the loop set in a sheet, before it's added. */
export interface LoopPreview {
  /** Whether the host has the file ready to play. */
  available: boolean;
  playing: boolean;

  /**
   * Where the file plays or waits, in seconds. null while the window's
   * player plays something else.
   */
  position: number | null;
  toggle(): void;

  /** Move to a time in seconds. A file that waits starts from there. */
  seek(seconds: number): void;
}

/**
 * Play a decoded audio file through the window's player with the loop that
 * a sheet's loop fields set. A changed loop plays on from where the audio
 * was. The preview stops when the sheet goes away.
 *
 * path is the file, or null while there is none whose loop can be set. name
 * and type are what the player bar shows for it, like "track.wav" and "STRM".
 */
export function useLoopPreview(
  player: SoundPlayer | null,
  sessionId: string,
  file: { path: string | null; name: string; type: string },
  chosen: LoopChoice | undefined,
): LoopPreview {
  const state: PlayerState | null = useSyncExternalStore(
    player?.subscribe ?? noSubscribe,
    player?.getSnapshot ?? noSnapshot,
  );
  const token = useLoopAudition(sessionId, file.path, chosen);
  const ours = token !== null && state?.documentId === sessionId && state.selection.eventPreview === token;

  // Where the file waits while the player plays something else.
  const [cue, setCue] = useState(0);

  function play(by: string, from: number, paused: boolean): void {
    const row = { sound_id: -1, name: file.name, sound_type: file.type, group_name: null, player_index: 0 };
    void player?.play(sessionId, row, from, paused, null, { eventPreview: by });
  }

  // A changed loop gives the file another token. What played by the old one
  // goes on by the new one, from where it was.
  const played = useRef(token);
  useEffect(() => {
    const old = played.current;
    played.current = token;
    const now = player?.getSnapshot();
    if (!now || !old || !token || old === token || now.selection.eventPreview !== old) {
      return;
    }

    play(token, now.position, now.status !== "playing" && now.status !== "loading");
  }, [token]);

  // The file isn't in the archive. A sheet that goes away stops it.
  const latest = useRef({ player, token });
  latest.current = { player, token };

  useEffect(() => {
    return () => {
      const { player: last, token: by } = latest.current;
      if (by && last?.getSnapshot().selection.eventPreview === by) {
        last.stop();
      }
    };
  }, []);

  return {
    available: Boolean(player && token),
    playing: ours && (state.status === "playing" || state.status === "loading"),
    position: ours ? state.position : token ? cue : null,
    toggle() {
      if (!player || !token) {
        return;
      }

      if (ours) {
        setCue(state.position);
        player.toggle();
      } else {
        play(token, cue, false);
      }
    },
    seek(seconds) {
      const target = Math.max(0, seconds);
      if (ours && player) {
        player.seek(target);
      } else {
        setCue(target);
      }
    },
  };
}
