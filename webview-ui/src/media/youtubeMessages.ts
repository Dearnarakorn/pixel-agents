/**
 * YouTube's embed speaks postMessage (the protocol its iframe_api script
 * uses): we say "listening", it answers with JSON strings — onReady,
 * onStateChange, infoDelivery — and takes commands. DOM-free, so the reading
 * is Node-tested; youtubeBridge.ts does the posting.
 */

import { isRecord } from '../../../core/src/isRecord.js';

/** What one message says about the player; absent fields = no news. */
export interface YouTubeInfo {
  ready?: boolean;
  /** -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued. */
  state?: number;
  title?: string;
  /** The video playing now (its id, which the title belongs to). */
  videoId?: string;
  /** A playlist's video ids in play order (shuffled when shuffle is on). */
  playlist?: string[];
  /** Where in `playlist` the player is. */
  playlistIndex?: number;
  /** 0-100, as YouTube counts it. */
  volume?: number;
  muted?: boolean;
  currentTime?: number;
  duration?: number;
}

export const YT_ENDED = 0;
export const YT_PLAYING = 1;
export const YT_BUFFERING = 3;

/** The handshake that makes the embed start talking. */
export const YOUTUBE_LISTENING = JSON.stringify({ event: 'listening', id: 1, channel: 'widget' });

/** A command for the embed (playVideo, pauseVideo, nextVideo, setVolume, mute, unMute). */
export function youTubeCommand(func: string, args: unknown[] = []): string {
  return JSON.stringify({ event: 'command', func, args, id: 1, channel: 'widget' });
}

const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

/** A YouTube video id: 11 URL-safe characters. Anything else is not used. */
export function isYouTubeVideoId(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{11}$/.test(v);
}

/** One message from the embed, read; null when it is not one of YouTube's. */
export function readYouTubeMessage(data: unknown): YouTubeInfo | null {
  if (typeof data !== 'string') return null;
  let msg: unknown;
  try {
    msg = JSON.parse(data);
  } catch {
    return null;
  }
  if (!isRecord(msg)) return null;
  if (msg.event === 'onReady') return { ready: true };
  if (msg.event === 'onStateChange') {
    const state = num(msg.info);
    return state === undefined ? null : { ready: true, state };
  }
  if ((msg.event === 'infoDelivery' || msg.event === 'initialDelivery') && isRecord(msg.info)) {
    const info = msg.info;
    const out: YouTubeInfo = { ready: true };
    const state = num(info.playerState);
    if (state !== undefined) out.state = state;
    if (isRecord(info.videoData) && typeof info.videoData.title === 'string') {
      out.title = info.videoData.title;
      if (isYouTubeVideoId(info.videoData.video_id)) out.videoId = info.videoData.video_id;
    }
    if (Array.isArray(info.playlist) && info.playlist.every(isYouTubeVideoId)) {
      out.playlist = info.playlist;
    }
    const playlistIndex = num(info.playlistIndex);
    if (playlistIndex !== undefined) out.playlistIndex = playlistIndex;
    const volume = num(info.volume);
    if (volume !== undefined) out.volume = Math.min(100, Math.max(0, volume));
    if (typeof info.muted === 'boolean') out.muted = info.muted;
    const currentTime = num(info.currentTime);
    if (currentTime !== undefined) out.currentTime = currentTime;
    const duration = num(info.duration);
    if (duration !== undefined) out.duration = duration;
    return out;
  }
  return null;
}

/** Playing or about to (buffering): the radio should stay quiet. */
export function isYouTubeSounding(state: number | undefined): boolean {
  return state === YT_PLAYING || state === YT_BUFFERING;
}
