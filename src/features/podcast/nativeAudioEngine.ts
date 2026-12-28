import { addPluginListener, invoke, type PluginListener } from "@tauri-apps/api/core";import { t } from "../../i18n";

import {
  INITIAL_AUDIO_STATE,
  type AudioEngine,
  type AudioListener,
  type AudioState,
  type EpisodeSource,
} from "./audioEngine";

interface NativePlaybackState {
  id?: string;
  currentTime: number;
  duration: number;
  paused: boolean;
  rate: number;
  buffering: boolean;
  ended: boolean;
  error?: string | null;
}

function toAudioState(native: NativePlaybackState): AudioState {
  return {
    currentTime: native.currentTime,
    duration: native.duration,
    paused: native.paused,
    rate: native.rate,
    buffering: native.buffering && native.paused && !native.ended,
    ended: native.ended,
    error: native.error ?? null,
  };
}

/** Android engine backed by the Media3 foreground service. */
export class NativeAudioEngine implements AudioEngine {
  private listeners = new Set<AudioListener>();
  private state: AudioState = INITIAL_AUDIO_STATE;
  private activeId: string | null = null;
  private listener: PluginListener | null = null;
  private statePoll: ReturnType<typeof setInterval> | null = null;
  private stateVersion = 0;

  async attach(): Promise<void> {
    if (this.listener) return;
    try {
      this.listener = await addPluginListener<NativePlaybackState>(
        "foxnest-audio",
        "state",
        (payload) => this.applyNativeState(payload),
      );
    } catch {
      this.listener = null;
    }
  }

  detach(): void {
    this.listener?.unregister();
    this.listener = null;
    this.clearStatePoll();
  }

  subscribe(listener: AudioListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getState(): AudioState {
    return this.state;
  }

  private emit(patch: Partial<AudioState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener(this.state);
  }

  private applyNativeState(native: NativePlaybackState): void {
    if (!this.activeId || !native.id || native.id !== this.activeId) return;
    const state = toAudioState(native);
    this.emit(state);
    if (!state.buffering) this.clearStatePoll();
  }

  private clearStatePoll(): void {
    if (this.statePoll !== null) {
      clearInterval(this.statePoll);
      this.statePoll = null;
    }
  }

  private startStatePoll(): void {
    this.clearStatePoll();
    void this.refreshState();
    this.statePoll = setInterval(() => void this.refreshState(), 500);
  }

  private async refreshState(): Promise<void> {
    const version = this.stateVersion;
    try {
      const state = await invoke<NativePlaybackState>("plugin:foxnest-audio|get_state", {
        payload: {},
      });
      if (version === this.stateVersion) this.applyNativeState(state);
    } catch {
      return;
    }
  }

  private call(command: string, payload: Record<string, unknown> = {}): void {
    void invoke(`plugin:foxnest-audio|${command}`, { payload }).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      this.clearStatePoll();
      this.emit({ paused: true, buffering: false, error: t("后台播放失败：{v0}", { v0: message }) });
    });
  }

  begin(source: EpisodeSource, rate: number): void {
    this.stateVersion += 1;
    this.activeId = source.id;
    this.emit({
      currentTime: 0,
      duration: source.durationSecs > 0 ? source.durationSecs : 0,
      paused: false,
      buffering: true,
      rate,
      ended: false,
      error: null,
    });
    this.call("play", {
      id: source.id,
      url: source.url,
      title: source.title ?? t("播客播放"),
      positionSecs: 0,
      durationSecs: source.durationSecs,
      rate,
    });
    this.startStatePoll();
  }

  resume(): void {
    this.stateVersion += 1;
    this.emit({ paused: false, buffering: true, error: null, ended: false });
    this.call("resume");
    this.startStatePoll();
  }

  pause(): void {
    this.stateVersion += 1;
    this.clearStatePoll();
    this.emit({ paused: true, buffering: false });
    this.call("pause");
  }

  seek(seconds: number): void {
    if (!Number.isFinite(seconds)) return;
    this.emit({ currentTime: seconds, ended: false });
    this.call("seek", { seconds });
  }

  skip(deltaSeconds: number): void {
    this.seek(this.state.currentTime + deltaSeconds);
  }

  setRate(rate: number): void {
    this.emit({ rate });
    // ACL allows the Rust command name (snake_case); mobile.rs maps it to the
    // Kotlin method name (camelCase) internally.
    this.call("set_rate", { rate });
  }

  stop(): void {
    this.stateVersion += 1;
    this.activeId = null;
    this.clearStatePoll();
    this.emit({ ...INITIAL_AUDIO_STATE, rate: this.state.rate });
    this.call("stop");
  }
}
