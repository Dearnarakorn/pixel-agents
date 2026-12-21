/**
 * The media player's YouTube embed, seen from the office radio's bar: what
 * plays (title, playing, volume, progress) and the commands to steer it, over
 * YouTube's postMessage API (youtubeMessages.ts). One sound at a time: the
 * video starting pauses the radio, the radio starting pauses the video.
 * Spotify's embed has no such API without loading Spotify's script, so it is
 * left out.
 */

import { useSyncExternalStore } from 'react';

import {
  MEDIA_LINK_STORAGE_KEY,
  YOUTUBE_EMBED_ORIGIN,
  YOUTUBE_HANDSHAKE_MS as HANDSHAKE_MS,
  YOUTUBE_HANDSHAKE_TRIES as HANDSHAKE_TRIES,
  YOUTUBE_RESUME_END_SEC,
  YOUTUBE_RESUME_SAVE_MS,
  YOUTUBE_SHUFFLE_STORAGE_KEY,
} from '../constants.js';
import { officeRadio } from '../music/musicEngine.js';
import {
  isYouTubeSounding,
  readYouTubeMessage,
  YOUTUBE_LISTENING,
  youTubeCommand,
  YT_ENDED,
} from './youtubeMessages.js';
import { storeResume } from './youtubeResume.js';
import { noteYouTubeTitle } from './youtubeTitles.js';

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
  /** A playlist plays shuffled (the viewer's choice, kept per browser). */
  shuffle: boolean;
  /** A playlist's video ids in play order (shuffled when shuffle is on). */
  songs: readonly string[];
  /** Where in `songs` the player is (-1 = not known yet). */
  songIndex: number;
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
  shuffle: false,
  songs: [],
  songIndex: -1,
};

function savedShuffle(): boolean {
  try {
    return window.localStorage.getItem(YOUTUBE_SHUFFLE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

/** The media player's last link, as pasted ('' when none or no storage). */
function storedLink(): string {
  try {
    return window.localStorage.getItem(MEDIA_LINK_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

class YouTubeBridge {
  private frame: HTMLIFrameElement | null = null;
  private state: YouTubeState = IDLE;
  private listeners = new Set<() => void>();
  private handshake: ReturnType<typeof setInterval> | null = null;
  private lastPlayerState: number | undefined;
  private currentTime = 0;
  private duration = 0;
  private radioWasPlaying = false;
  /** The saved shuffle choice still has to be sent to this embed (it can only
   *  take it once its playlist has loaded). */
  private shufflePending = false;
  /** The video playing now (its id), as the embed last said. */
  private videoId: string | undefined;
  /** Set by a shuffle toggle: the order the embed still reports until the next
   *  song starts (ignored until then), and the video playing at the toggle. */
  private staleOrder: { order: string; videoId: string | undefined } | null = null;
  /** The embed opened at a saved resume point: shuffle on load keeps its song. */
  private resumed = false;
  /** When the resume point was last written (ms since the epoch). */
  private lastResumeSave = 0;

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

  /** The embed's iframe has loaded: start the handshake. `resumed`: it opened
   *  at a saved resume point (youtubeResume.ts), which a shuffle must not skip. */
  attach(frame: HTMLIFrameElement, playlist: boolean, resumed = false): void {
    this.frame = frame;
    this.lastPlayerState = undefined;
    this.currentTime = 0;
    this.duration = 0;
    this.videoId = undefined;
    this.staleOrder = null;
    this.resumed = resumed;
    this.lastResumeSave = 0;
    const shuffle = playlist && savedShuffle();
    this.shufflePending = shuffle;
    this.set({ ...IDLE, playlist, shuffle });
    this.stopHandshake();
    let tries = 0;
    const say = () => {
      tries += 1;
      this.frame?.contentWindow?.postMessage(YOUTUBE_LISTENING, YOUTUBE_EMBED_ORIGIN);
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

  previous(): void {
    this.post('previousVideo');
  }

  next(): void {
    // YouTube ignores "next" on the last song; start the playlist over instead.
    if (this.wrapAround(this.state.songIndex)) return;
    this.post('nextVideo');
  }

  /** Shuffle the playlist (or play it in order again); remembered per browser. */
  toggleShuffle(): void {
    const shuffle = !this.state.shuffle;
    try {
      window.localStorage.setItem(YOUTUBE_SHUFFLE_STORAGE_KEY, shuffle ? '1' : '0');
    } catch {
      // storage unavailable: the choice lasts for this page only
    }
    if (this.state.songs.length === 0) {
      // No playlist yet: the embed would drop it; send it once the playlist arrives.
      this.shufflePending = shuffle;
      this.set({ shuffle });
      return;
    }
    this.shufflePending = false;
    this.post('setShuffle', [shuffle]);
    // YouTube re-sends the order only when the next song starts. Until then the
    // list we hold is the old order while the embed's indexes are the new one, so
    // it is hidden rather than offering rows that play the wrong song.
    this.staleOrder = { order: this.state.songs.join(), videoId: this.videoId };
    this.set({ shuffle, songs: [] });
  }

  /** Play the playlist's song at `index` (of `songs`, the current play order). */
  playAt(index: number): void {
    if (index < 0 || index >= this.state.songs.length) return;
    this.post('playVideoAt', [index]);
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
    this.frame?.contentWindow?.postMessage(youTubeCommand(func, args), YOUTUBE_EMBED_ORIGIN);
  }

  private stopHandshake(): void {
    if (this.handshake) clearInterval(this.handshake);
    this.handshake = null;
  }

  private onMessage = (e: MessageEvent): void => {
    if (!this.frame || e.origin !== YOUTUBE_EMBED_ORIGIN) return;
    if (e.source !== this.frame.contentWindow) return;
    const info = readYouTubeMessage(e.data);
    if (!info) return;
    this.stopHandshake();
    const next: Partial<YouTubeState> = { attached: true };
    if (info.title !== undefined) next.title = info.title;
    if (info.title && info.videoId) noteYouTubeTitle(info.videoId, info.title);
    if (info.videoId) this.videoId = info.videoId;
    const stale = this.staleOrder;
    if (stale && info.playlist) {
      // The old order again while the same song plays: not news yet.
      const same = info.playlist.join() === stale.order && this.videoId === stale.videoId;
      if (!same) this.staleOrder = null;
    }
    // A new array only when the order changed: the state is compared by reference.
    if (!this.staleOrder && info.playlist && info.playlist.join() !== this.state.songs.join()) {
      next.songs = info.playlist;
    }
    if (info.playlistIndex !== undefined) next.songIndex = info.playlistIndex;
    if (this.shufflePending && info.playlist) {
      // The saved (or early) shuffle choice: shuffle, then move on so the first
      // song heard comes from the shuffled order, not always the list's first.
      // A resumed embed keeps the song it reopened at: the shuffle only changes
      // what comes after it.
      this.shufflePending = false;
      this.post('setShuffle', [true]);
      if (!this.resumed) this.post('nextVideo');
    }
    if (info.volume !== undefined) next.volume = info.volume / 100;
    if (info.muted !== undefined) next.muted = info.muted;
    if (info.duration !== undefined) this.duration = info.duration;
    if (info.currentTime !== undefined) this.currentTime = info.currentTime;
    if (this.duration > 0) next.progress = Math.min(1, this.currentTime / this.duration);
    this.saveResume();
    if (info.state !== undefined && info.state !== this.lastPlayerState) {
      this.lastPlayerState = info.state;
      const sounding = isYouTubeSounding(info.state);
      next.playing = sounding;
      if (sounding) {
        // The video came on: the radio makes way and the bar shows the video.
        next.inBar = true;
        if (officeRadio.getState().playing) void officeRadio.toggle();
      }
      if (info.state === YT_ENDED) this.wrapAround(next.songIndex ?? this.state.songIndex);
    }
    this.set(next);
  };

  /** Where the embed is now, for a reload to reopen at (youtubeResume.ts):
   *  at most every YOUTUBE_RESUME_SAVE_MS, and only once the video and second
   *  are known. Near a video's end it saves its start (the next play starts over). */
  private saveResume(): void {
    if (!this.videoId || this.currentTime <= 0) return;
    const now = Date.now();
    if (now - this.lastResumeSave < YOUTUBE_RESUME_SAVE_MS) return;
    this.lastResumeSave = now;
    const link = storedLink();
    if (!link) return;
    const nearEnd = this.duration > 0 && this.duration - this.currentTime < YOUTUBE_RESUME_END_SEC;
    const time = nearEnd ? 0 : this.currentTime;
    storeResume({ link: link.trim(), videoId: this.videoId, time });
  }

  /** The playlist's last song ended: start it over like a radio, freshly
   *  shuffled when shuffle is on (YouTube stops at the end of the order, and a
   *  shuffled order ends after one pass too). */
  private wrapAround(index: number): boolean {
    const songs = this.state.songs;
    if (!this.state.playlist || songs.length === 0 || index < songs.length - 1) return false;
    if (this.state.shuffle) this.post('setShuffle', [true]);
    this.post('playVideoAt', [0]);
    return true;
  }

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
