// Single-wave playback for the Waves view (desktop.playWave in
// views/waves_view.py).
//
// The host plays one wave at a time until it ends, is stopped or another
// starts. The player polls desktop.getWavePlayback a few times a second for the
// real position. In between, the playhead advances by the page's clock.

import type { WavePlayback, WavePlaybackState } from "../../../shared/waves";
import { errorMessage } from "../../core/common";
import { wavesHost } from "./wavesHost";

/** Host methods used by single-wave playback. */
export interface WaveDesktop {
  playWave(
    id: string,
    archiveIndex: number,
    waveIndex: number,
    looping: boolean,
  ): Promise<WavePlayback | { error: string } | null>;
  stopWave(token?: string): Promise<void>;
  setWaveLoop(token: string, looping: boolean): Promise<void>;
  getWavePlayback(): Promise<WavePlaybackState | null>;
}

/** Which wave plays or starts, and why the last play failed. */
export interface WavePlayerState {
  /** The id of the archive whose wave plays or starts. null when none does. */
  documentId: string | null;

  /** Wave key as "archiveIndex/waveIndex", like "0/12". null means none. */
  key: string | null;
  status: "idle" | "starting" | "playing";
  playback: WavePlayback | null;

  /** Error from the last playback attempt. Empty when none. */
  error: string;
}

const IDLE: WavePlayerState = Object.freeze({
  documentId: null,
  key: null,
  status: "idle",
  playback: null,
  error: "",
});

// How often the player asks the host for the position, in ms.
const POLL_MS = 200;

// How far in seconds the page's clock may drift from the host's position
// before the player resyncs the clock.
const DRIFT_SECONDS = 0.06;

/** Play one wave independently of sound-list playback. */
export class WavePlayer {
  private state: WavePlayerState = IDLE;
  private listeners = new Set<() => void>();

  // The page time in ms at which the current wave started, per the host's
  // last report.
  private startedAt = 0;
  private request = 0;
  private cancelPoll: (() => void) | null = null;

  // True while a poll waits for the host's answer. Polls skip their turn
  // meanwhile. A host slower than POLL_MS would pile them up otherwise.
  private polling = false;

  // Whether waves that loop go on until stopped. Each play takes the
  // choice to the host.
  private loopChosen = true;
  private readonly desktop: WaveDesktop;
  private readonly now: () => number;
  private readonly every: (run: () => void, ms: number) => () => void;

  constructor(
    desktop: WaveDesktop = wavesHost,
    now: () => number = () => performance.now(),
    every: (run: () => void, ms: number) => () => void = (run, ms) => {
      const timer = setInterval(run, ms);
      return () => clearInterval(timer);
    },
  ) {
    this.desktop = desktop;
    this.now = now;
    this.every = every;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getSnapshot = () => this.state;

  /** Check whether this archive's wave is playing or starting. */
  isPlaying(documentId: string, key: string): boolean {
    return this.state.documentId === documentId && this.state.key === key && this.state.status !== "idle";
  }

  /** Whether waves that loop play until stopped. Otherwise they play once. */
  get looping(): boolean {
    return this.loopChosen;
  }

  /**
   * Turn looping on or off for the playing wave and the waves after it.
   * With looping off, the playing wave stops at the end of the pass round
   * its loop that is heard now.
   */
  setLoop(looping: boolean) {
    this.loopChosen = looping;
    const token = this.state.playback?.token;
    if (token) {
      void this.desktop.setWaveLoop(token, looping).catch(() => {});
    }
  }

  /**
   * The seconds of the wave heard so far. The page's clock counts them on
   * from the host's last report. 0 when no wave plays.
   */
  elapsed(): number {
    return this.state.status === "playing" ? Math.max(0, (this.now() - this.startedAt) / 1000) : 0;
  }

  /**
   * Play a wave in place of the current one.
   *
   * The promise resolves with the error text when the wave can't play. It
   * resolves with "" once the wave plays, or when stop() or a newer play()
   * comes first.
   */
  async play(documentId: string, archiveIndex: number, waveIndex: number, key: string): Promise<string> {
    const request = ++this.request;
    const looping = this.loopChosen;
    this.stopPolling();
    this.update({ documentId, key, status: "starting", playback: null, error: "" });
    let result: WavePlayback | { error: string } | null;
    try {
      result = await this.desktop.playWave(documentId, archiveIndex, waveIndex, looping);
    } catch (error) {
      result = { error: errorMessage(error) };
    }
    if (request !== this.request) {
      // stop() or a newer play() ran while the host started this wave. Stop
      // the wave the host started, unless it's the one playing now.
      if (result && "token" in result && this.state.playback?.token !== result.token) {
        void this.desktop.stopWave(result.token).catch(() => {});
      }
      return "";
    }
    if (!result || "error" in result) {
      const error = result ? result.error : "Wave playback is unavailable.";
      this.update({ ...IDLE, error });
      return error;
    }
    this.startedAt = this.now();
    this.update({ documentId, key, status: "playing", playback: result, error: "" });
    this.cancelPoll = this.every(() => {
      void this.poll();
    }, POLL_MS);

    // Loop was turned on or off while the host started the wave.
    if (this.loopChosen !== looping) {
      void this.desktop.setWaveLoop(result.token, this.loopChosen).catch(() => {});
    }

    return "";
  }

  /** Stop the current wave, including a pending playback request. */
  stop() {
    const token = this.state.playback?.token;
    this.request++;
    this.stopPolling();
    if (this.state.status !== "idle") {
      this.update(IDLE);
    }
    void this.desktop.stopWave(token).catch(() => {});
  }

  /**
   * Ask the host where playback is. The player goes idle when the wave has
   * ended or another wave replaced it. The page's clock resyncs when it has
   * drifted from the host's position.
   */
  async poll(): Promise<void> {
    const playing = this.state.playback;
    if (!playing || this.state.status !== "playing" || this.polling) {
      return;
    }

    const request = this.request;
    let heard: WavePlaybackState | null;
    this.polling = true;
    try {
      heard = await this.desktop.getWavePlayback();
    } catch {
      return;
    } finally {
      this.polling = false;
    }
    if (request !== this.request || this.state.playback !== playing || !heard) {
      return;
    }

    // The wave is over, or another wave replaced it, maybe from another
    // window.
    if (heard.token !== playing.token || !heard.playing) {
      this.finish();
      return;
    }
    if (Math.abs(this.elapsed() - heard.elapsed) > DRIFT_SECONDS) {
      this.startedAt = this.now() - heard.elapsed * 1000;
      this.emit();
    }
  }

  dispose() {
    this.stop();
    this.listeners.clear();
  }

  private finish() {
    this.request++;
    this.stopPolling();
    this.update(IDLE);
  }

  private stopPolling() {
    this.cancelPoll?.();
    this.cancelPoll = null;
  }

  private update(state: WavePlayerState) {
    this.state = state;
    this.emit();
  }

  private emit() {
    for (const listener of [...this.listeners]) {
      listener();
    }
  }
}
