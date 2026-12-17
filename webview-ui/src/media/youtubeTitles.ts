/**
 * Titles for a YouTube playlist's songs. The embed reports the whole list as
 * video ids but only the playing video's title, so the rest are looked up with
 * YouTube's oEmbed (the embed's own host), a few at a time, and kept per
 * browser. A title the embed reports itself is taken as it comes.
 */

import { useSyncExternalStore } from 'react';

import { YOUTUBE_TITLE_FETCHES, YOUTUBE_TITLES_STORAGE_KEY } from '../constants.js';
import { isYouTubeVideoId } from './youtubeMessages.js';
import { capTitles, oembedUrl, parseTitleCache } from './youtubeTitleCache.js';

function load(): Map<string, string> {
  try {
    return parseTitleCache(window.localStorage.getItem(YOUTUBE_TITLES_STORAGE_KEY));
  } catch {
    return new Map();
  }
}

let titles: Map<string, string> | null = null;
/** Bumped on every new title, so React re-reads. */
let version = 0;
const listeners = new Set<() => void>();
const queue: string[] = [];
const asked = new Set<string>();
let inFlight = 0;

function cache(): Map<string, string> {
  titles ??= load();
  return titles;
}

function store(): void {
  titles = capTitles(cache());
  try {
    window.localStorage.setItem(
      YOUTUBE_TITLES_STORAGE_KEY,
      JSON.stringify(Object.fromEntries(titles)),
    );
  } catch {
    // storage unavailable: titles last for this page only
  }
}

function announce(): void {
  version += 1;
  for (const fn of listeners) fn();
}

/** A title the embed reported for the video it plays. */
export function noteYouTubeTitle(videoId: string, title: string): void {
  if (!isYouTubeVideoId(videoId) || !title.trim() || cache().get(videoId) === title) return;
  cache().delete(videoId); // re-insert: newest last
  cache().set(videoId, title);
  store();
  announce();
}

export function youTubeTitle(videoId: string): string | undefined {
  return cache().get(videoId);
}

/** Look up the titles not known yet (each id once per page). */
export function requestYouTubeTitles(videoIds: readonly string[]): void {
  for (const id of videoIds) {
    if (!isYouTubeVideoId(id) || cache().has(id) || asked.has(id)) continue;
    asked.add(id);
    queue.push(id);
  }
  pump();
}

function pump(): void {
  while (inFlight < YOUTUBE_TITLE_FETCHES) {
    const id = queue.shift();
    if (id === undefined) return;
    inFlight += 1;
    void lookUp(id).finally(() => {
      inFlight -= 1;
      pump();
    });
  }
}

async function lookUp(id: string): Promise<void> {
  try {
    const res = await fetch(oembedUrl(id));
    if (!res.ok) return; // private or removed: the list shows the number only
    const body: unknown = await res.json();
    const title = (body as { title?: unknown }).title;
    if (typeof title === 'string') noteYouTubeTitle(id, title);
  } catch {
    // offline or refused: the list shows the number only
  }
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Re-renders when a title arrives; read them with youTubeTitle. */
export function useYouTubeTitles(): number {
  return useSyncExternalStore(subscribe, () => version);
}
