/**
 * The media player's YouTube embed, seen from the office radio's bar: what
 * plays (title, playing, volume, progress) and the commands to steer it, over
 * YouTube's postMessage API (youtubeMessages.ts). One sound at a time: the
 * video starting pauses the radio, the radio starting pauses the video.
 * Spotify's embed has no such API without loading Spotify's script, so it is
 * left out.
 */

import { useSyncExternalStore } from 'react';

import { YOUTUBE_EMBED_ORIGIN } from '../constants.js';
import { officeRadio } from '../music/musicEngine.js';
import {
  isYouTubeSounding,
  readYouTubeMessage,
  YOUTUBE_LISTENING,
  youTubeCommand,
} from './youtubeMessages.js';

export interface YouTubeState {
  /** A YouTube embed on the page answered the handshake. */
  attached: boolean;
  playing: boolean;
  title: string;
  /** 0-1. */
  volume: number;
  muted: boolean;
  /** 0-1 through the video. */
  progress: number;
  /** A playlist: "next" means something. */
  playlist: boolean;
  /** The radio bar shows the video (it was the last to play). */
  inBar: boolean;
}

const IDLE: YouTubeState = {
  attached: false,
  playing: false,
  title: '',
  volume: 1,
  muted: false,
  progress: 0,
  playlist: false,
  inBar: false,
};

/** How often, and how many times, to say "listening" until the embed answers. */
const HANDSHAKE_MS = 400;
const HANDSHAKE_TRIES = 25;

class YouTubeBridge {
  private frame: HTMLIFrameElement | null = null;
  /** The embed's host: the only one we post to and hear from. */
  private origin = YOUTUBE_EMBED_ORIGIN;
  private state: YouTubeState = IDLE;
  private listeners = new Set<() => void>();
  private handshake: ReturnType<typeof setInterval> | null = null;
  private lastPlayerState: number | undefined;
  private currentTime = 0;
  private duration = 0;
  private radioWasPlaying = false;

  constructor() {
    window.addEventListener('message', this.onMessage);
    this.radioWasPlaying = officeRadio.getState().playing;
    officeRadio.subscribe(() => {
      const playing = officeRadio.getState().playing;
      if (playing && !this.radioWasPlaying) {
        // The radio came on: the video makes way and the bar goes back to the radio.
        if (this.state.playing) this.post('pauseVideo');
        this.set({ inBar: false });
      }
      this.radioWasPlaying = playing;
    });
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getState = (): YouTubeState => this.state;

  /** The embed's iframe has loaded from `origin`: start the handshake. */
  attach(frame: HTMLIFrameElement, playlist: boolean, origin: string): void {
    this.frame = frame;
    this.origin = origin;
    this.lastPlayerState = undefined;
    this.currentTime = 0;
    this.duration = 0;
    this.set({ ...IDLE, playlist });
    this.stopHandshake();
    let tries = 0;
    const say = () => {
      tries += 1;
      this.frame?.contentWindow?.postMessage(YOUTUBE_LISTENING, this.origin);
      if (tries >= HANDSHAKE_TRIES) this.stopHandshake();
    };
    say();
    this.handshake = setInterval(say, HANDSHAKE_MS);
  }

  /** The embed is gone (stopped, another link, the page leaving). */
  detach(frame: HTMLIFrameElement | null): void {
    if (frame && frame !== this.frame) return;
    this.frame = null;
    this.stopHandshake();
    this.set(IDLE);
  }

  toggle(): void {
    this.post(this.state.playing ? 'pauseVideo' : 'playVideo');
  }

  next(): void {
    this.post('nextVideo');
  }

  setVolume(v: number): void {
    const volume = Math.min(1, Math.max(0, v));
    this.post('setVolume', [Math.round(volume * 100)]);
    if (this.state.muted && volume > 0) this.post('unMute');
    this.set({ volume, muted: false });
  }

  toggleMute(): void {
    const muted = !this.state.muted;
    this.post(muted ? 'mute' : 'unMute');
    this.set({ muted });
  }

  /** Back to the radio: the video pauses and the radio plays (a click, so audio may start). */
  switchToRadio(): void {
    if (this.state.playing) this.post('pauseVideo');
    this.set({ inBar: false });
    if (!officeRadio.getState().playing) void officeRadio.toggle();
  }

  private post(func: string, args: unknown[] = []): void {
    this.frame?.contentWindow?.postMessage(youTubeCommand(func, args), this.origin);
  }

  private stopHandshake(): void {
    if (this.handshake) clearInterval(this.handshake);
    this.handshake = null;
  }

  private onMessage = (e: MessageEvent): void => {
    if (!this.frame || e.origin !== this.origin) return;
    if (e.source !== this.frame.contentWindow) return;
    const info = readYouTubeMessage(e.data);
    if (!info) return;
    this.stopHandshake();
    const next: Partial<YouTubeState> = { attached: true };
    if (info.title !== undefined) next.title = info.title;
    if (info.volume !== undefined) next.volume = info.volume / 100;
    if (info.muted !== undefined) next.muted = info.muted;
    if (info.duration !== undefined) this.duration = info.duration;
    if (info.currentTime !== undefined) this.currentTime = info.currentTime;
    if (this.duration > 0) next.progress = Math.min(1, this.currentTime / this.duration);
    if (info.state !== undefined && info.state !== this.lastPlayerState) {
      this.lastPlayerState = info.state;
      const sounding = isYouTubeSounding(info.state);
      next.playing = sounding;
      if (sounding) {
        // The video came on: the radio makes way and the bar shows the video.
        next.inBar = true;
        if (officeRadio.getState().playing) void officeRadio.toggle();
      }
    }
    this.set(next);
  };

  private set(patch: Partial<YouTubeState>): void {
    const next = { ...this.state, ...patch };
    const changed = (Object.keys(next) as Array<keyof YouTubeState>).some(
      (k) => next[k] !== this.state[k],
    );
    if (!changed) return;
    this.state = next;
    for (const fn of this.listeners) fn();
  }
}

export const youtubeBridge = new YouTubeBridge();

/** The YouTube embed's state, for React. */
export function useYouTube(): YouTubeState {
  return useSyncExternalStore(youtubeBridge.subscribe, youtubeBridge.getState);
}
