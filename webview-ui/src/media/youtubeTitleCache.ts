/**
 * The song list's titles, kept per browser: video id → title. DOM-free, so the
 * reading and capping are Node-tested; youtubeTitles.ts fetches and stores.
 */

import { isRecord } from '../../../core/src/isRecord.js';
import { YOUTUBE_OEMBED_URL, YOUTUBE_TITLES_MAX } from '../constants.js';
import { isYouTubeVideoId } from './youtubeMessages.js';

/** A stored cache, re-checked: video ids and string titles only, newest kept. */
export function parseTitleCache(
  raw: string | null,
  max: number = YOUTUBE_TITLES_MAX,
): Map<string, string> {
  const titles = new Map<string, string>();
  if (!raw) return titles;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return titles;
  }
  if (!isRecord(parsed)) return titles;
  for (const [id, title] of Object.entries(parsed)) {
    if (isYouTubeVideoId(id) && typeof title === 'string' && title.trim()) titles.set(id, title);
  }
  return capTitles(titles, max);
}

/** The newest `max` entries (a Map keeps insertion order: the last are newest). */
export function capTitles(titles: Map<string, string>, max: number = YOUTUBE_TITLES_MAX) {
  if (titles.size <= max) return titles;
  return new Map([...titles].slice(titles.size - max));
}

/** The oEmbed lookup for one video's title. */
export function oembedUrl(videoId: string): string {
  const watch = `https://www.youtube.com/watch?v=${videoId}`;
  return `${YOUTUBE_OEMBED_URL}?format=json&url=${encodeURIComponent(watch)}`;
}
