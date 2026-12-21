/**
 * Where the YouTube embed was, kept per browser so a reload (F5) opens the
 * same link at the same video and second, paused, ready to press play
 * (browsers refuse to start sound on a page nobody has clicked yet).
 * DOM-free apart from localStorage, read and written here only.
 */

import { YOUTUBE_RESUME_STORAGE_KEY } from '../constants.js';
import { isYouTubeVideoId, type MediaLink } from './mediaLink.js';

export interface YouTubeResume {
  /** The pasted link it belongs to (the stored last link, as typed). */
  link: string;
  /** The video playing (a playlist's song). */
  videoId: string;
  /** Seconds into it. */
  time: number;
}

/** A stored resume point, or null when there is none or it is not one. */
export function parseResume(text: string | null): YouTubeResume | null {
  if (!text) return null;
  try {
    const raw: unknown = JSON.parse(text);
    if (typeof raw !== 'object' || raw === null) return null;
    const { link, videoId, time } = raw as Record<string, unknown>;
    if (typeof link !== 'string' || typeof videoId !== 'string') return null;
    if (!isYouTubeVideoId(videoId)) return null;
    if (typeof time !== 'number' || !Number.isFinite(time) || time < 0) return null;
    return { link, videoId, time };
  } catch {
    return null;
  }
}

export function savedResume(): YouTubeResume | null {
  try {
    return parseResume(window.localStorage.getItem(YOUTUBE_RESUME_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function storeResume(resume: YouTubeResume | null): void {
  try {
    if (resume) window.localStorage.setItem(YOUTUBE_RESUME_STORAGE_KEY, JSON.stringify(resume));
    else window.localStorage.removeItem(YOUTUBE_RESUME_STORAGE_KEY);
  } catch {
    // storage unavailable: nothing to resume from
  }
}

/**
 * The link to open: `link` (pasted as `text`) taken to the resume point when
 * that point belongs to it, else unchanged. A playlist opens at the saved song
 * (its video id with the list), a video at the saved second.
 */
export function resumedLink(
  link: MediaLink,
  text: string,
  resume: YouTubeResume | null,
): { link: MediaLink; resumed: boolean } {
  if (link.service !== 'youtube' || !resume || resume.link !== text.trim()) {
    return { link, resumed: false };
  }
  if (!link.listId && link.videoId !== resume.videoId) return { link, resumed: false };
  const start = Math.floor(resume.time);
  return {
    link: { ...link, videoId: resume.videoId, start: start > 0 ? start : undefined },
    resumed: true,
  };
}
