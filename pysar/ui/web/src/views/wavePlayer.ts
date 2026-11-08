import type { WavePlayback, WavePlaybackState } from "../../shared/waves";
import { errorMessage } from "../common";

// Single-wave playback for the Waves view (desktop.playWave in views/waves_view.py).
//
// The host plays one wave at a time until it ends, is stopped or another starts. The player
// polls desktop.getWavePlayback a few times a second for the real position. In between, the
// playhead advances by the page's clock.

/** The part of window.desktop the player uses */
export interface WaveDesktop {
  playWave(id: string, archiveIndex: number, waveIndex: number): Promise<WavePlayback | { error: string } | null>;
  stopWave(token?: string): Promise<void>;
  getWavePlayback(): Promise<WavePlaybackState | null>;
}

export interface WavePlayerState {
  /** The archive and wave (wavesModel.waveKey) playing or starting, null for none */
  documentId: string | null;
  key: string | null;
  status: "idle" | "starting" | "playing";
  playback: WavePlayback | null;
  /** Why the last play failed */
  error: string;
}

const IDLE: WavePlayerState = Object.freeze({ documentId: null, key: null, status: "idle", playback: null, error: "" });
// Poll interval, and how far the page's clock may drift before it resyncs to the host's
const POLL_MS = 200;
const DRIFT_SECONDS = 0.06;

export class WavePlayer {
  private state: WavePlayerState = IDLE;
  private listeners = new Set<() => void>();
  // Page time (ms) the current wave started at, per the host's last report
  private startedAt = 0;
  private request = 0;
  private cancelPoll: (() => void) | null = null;
  // Skips a poll while the last one is unanswered. A host slower than POLL_MS would pile them up.
  private polling = false;
  private readonly desktop: WaveDesktop;
  private readonly now: () => number;
  private readonly every: (run: () => void, ms: number) => () => void;

  constructor(desktop: WaveDesktop, now: () => number = () => performance.now(),
    every: (run: () => void, ms: number) => () => void = (run, ms) => { const timer = setInterval(run, ms); return () => clearInterval(timer); }) {
    this.desktop = desktop;
    this.now = now;
    this.every = every;
  }

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  getSnapshot = () => this.state;

  /** Whether this wave of this archive is playing or starting */
  isPlaying(documentId: string, key: string): boolean {
    return this.state.documentId === documentId && this.state.key === key && this.state.status !== "idle";
  }

  /** Seconds heard so far, by the page's clock since the host's last report */
  elapsed(): number {
    return this.state.status === "playing" ? Math.max(0, (this.now() - this.startedAt) / 1000) : 0;
  }

  /** Plays a wave in place of the current one. Resolves with the error, or "" once it plays or a
      newer request supersedes it. */
  async play(documentId: string, archiveIndex: number, waveIndex: number, key: string): Promise<string> {
    const request = ++this.request;
    this.stopPolling();
    this.update({ documentId, key, status: "starting", playback: null, error: "" });
    let result: WavePlayback | { error: string } | null;
    try {
      result = await this.desktop.playWave(documentId, archiveIndex, waveIndex);
    } catch (error) {
      result = { error: errorMessage(error) };
    }
    if (request !== this.request) {
      // Stopped or superseded meanwhile
      if (result && "token" in result && this.state.playback?.token !== result.token) void this.desktop.stopWave(result.token).catch(() => {});
      return "";
    }
    if (!result || "error" in result) {
      const error = result ? result.error : "Wave playback is unavailable.";
      this.update({ ...IDLE, error });
      return error;
    }
    this.startedAt = this.now();
    this.update({ documentId, key, status: "playing", playback: result, error: "" });
    this.cancelPoll = this.every(() => { void this.poll(); }, POLL_MS);
    return "";
  }

  /** Stops the playing or starting wave */
  stop() {
    const token = this.state.playback?.token;
    this.request++;
    this.stopPolling();
    if (this.state.status !== "idle") this.update(IDLE);
    void this.desktop.stopWave(token).catch(() => {});
  }

  /** Asks the host for the playback state. Finishes when it's over and resyncs the clock on drift. */
  async poll(): Promise<void> {
    const playing = this.state.playback;
    if (!playing || this.state.status !== "playing" || this.polling) return;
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
    if (request !== this.request || this.state.playback !== playing || !heard) return;
    // Over, or replaced by another wave (maybe from another window)
    if (heard.token !== playing.token || !heard.playing) { this.finish(); return; }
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
    for (const listener of [...this.listeners]) listener();
  }
}
