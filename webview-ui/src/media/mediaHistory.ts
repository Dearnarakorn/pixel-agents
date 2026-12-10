/**
 * The media player's recent links, DOM-free: newest first, one entry per thing
 * played (the same video pasted twice, or with another timestamp, is one entry),
 * at most MEDIA_HISTORY_MAX. Stored per browser as JSON; whatever a stored list
 * holds is re-checked through parseMediaLink before it is offered again.
 */

import { isRecord } from '../../../core/src/isRecord.js';
import { MEDIA_HISTORY_MAX } from '../constants.js';
import { type MediaLink, parseMediaLink } from './mediaLink.js';

export interface MediaHistoryEntry {
  /** The link as pasted (trimmed). */
  link: string;
  /** The name the service gave it, once heard (a YouTube video's title). */
  title?: string;
}

/** What a link plays: two links with the same key are the same entry. */
export function mediaLinkKey(link: MediaLink): string {
  return link.service === 'spotify'
    ? `spotify:${link.kind}:${link.id}`
    : `youtube:${link.videoId ?? ''}:${link.listId ?? ''}`;
}

function keyOf(text: string): string | null {
  const link = parseMediaLink(text);
  return link ? mediaLinkKey(link) : null;
}

/** `text` played now: first in the list, its old entry (and title) folded in. */
export function addToHistory(
  list: readonly MediaHistoryEntry[],
  text: string,
  max = MEDIA_HISTORY_MAX,
): MediaHistoryEntry[] {
  const link = text.trim();
  const key = keyOf(link);
  if (!key) return [...list];
  const old = list.find((e) => keyOf(e.link) === key);
  const entry: MediaHistoryEntry = old?.title ? { link, title: old.title } : { link };
  return [entry, ...list.filter((e) => keyOf(e.link) !== key)].slice(0, max);
}

/** The title heard for the entry playing `text` (kept once set: a playlist's
 *  later videos must not rename it). */
export function withHistoryTitle(
  list: readonly MediaHistoryEntry[],
  text: string,
  title: string,
): MediaHistoryEntry[] {
  const key = keyOf(text);
  const name = title.trim();
  if (!key || !name) return [...list];
  return list.map((e) => (!e.title && keyOf(e.link) === key ? { ...e, title: name } : e));
}

export function removeFromHistory(
  list: readonly MediaHistoryEntry[],
  text: string,
): MediaHistoryEntry[] {
  const key = keyOf(text);
  return list.filter((e) => keyOf(e.link) !== key);
}

/** A stored list, keeping only entries that are still playable links. */
export function parseHistory(raw: string | null, max = MEDIA_HISTORY_MAX): MediaHistoryEntry[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const out: MediaHistoryEntry[] = [];
  for (const item of data) {
    if (!isRecord(item) || typeof item.link !== 'string' || !parseMediaLink(item.link)) continue;
    const entry: MediaHistoryEntry = { link: item.link.trim() };
    if (typeof item.title === 'string' && item.title.trim()) entry.title = item.title.trim();
    out.push(entry);
    if (out.length >= max) break;
  }
  return out;
}

/** What kind of thing the entry plays, for its second line. */
export function historyKind(entry: MediaHistoryEntry): string {
  const link = parseMediaLink(entry.link);
  if (!link) return '';
  if (link.service === 'spotify') return `Spotify ${link.kind}`;
  return link.listId ? 'YouTube playlist' : 'YouTube video';
}
