/**
 * Links for the office's mini media player, DOM-free: what a pasted YouTube or
 * Spotify link names and the embed address that plays it. Only the services'
 * own hosts are accepted and ids are checked against their alphabets, so
 * nothing else ever reaches the iframe's src.
 */

import {
  SPOTIFY_EMBED_ORIGIN,
  YOUTUBE_EMBED_ORIGIN,
  YOUTUBE_SIGNED_IN_ORIGIN,
} from '../constants.js';

export interface YouTubeLink {
  service: 'youtube';
  /** An 11-character video id. */
  videoId?: string;
  /** A playlist id. */
  listId?: string;
  /** Where to start, in seconds. */
  start?: number;
}

export interface SpotifyLink {
  service: 'spotify';
  kind: SpotifyKind;
  id: string;
}

export type MediaLink = YouTubeLink | SpotifyLink;

const SPOTIFY_KINDS = ['track', 'album', 'playlist', 'episode', 'show', 'artist'] as const;
type SpotifyKind = (typeof SPOTIFY_KINDS)[number];

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
// Short ids are real too: "LL" (liked videos), "RDMM" (My Mix); they play only signed in.
const LIST_ID = /^[A-Za-z0-9_-]{2,64}$/;
const SPOTIFY_ID = /^[A-Za-z0-9]{22}$/;
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtube-nocookie.com',
]);

/** "90", "90s", "1m30s", "1h2m3s" → seconds; undefined when unreadable. */
function seconds(value: string | null): number | undefined {
  if (!value) return undefined;
  if (/^\d+s?$/.test(value)) return Number.parseInt(value, 10) || undefined;
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value);
  if (!m || (!m[1] && !m[2] && !m[3])) return undefined;
  const total = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  return total || undefined;
}

function isSpotifyKind(value: string | undefined): value is SpotifyKind {
  return (SPOTIFY_KINDS as readonly string[]).includes(value ?? '');
}

function parseYouTube(url: URL): YouTubeLink | null {
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split('/').filter(Boolean);
  let videoId: string | undefined;
  if (host === 'youtu.be') videoId = parts[0];
  else if (parts[0] === 'watch') videoId = url.searchParams.get('v') ?? undefined;
  else if (['shorts', 'embed', 'live', 'v'].includes(parts[0] ?? '')) videoId = parts[1];
  const listId = url.searchParams.get('list') ?? undefined;
  const link: YouTubeLink = { service: 'youtube' };
  if (videoId && VIDEO_ID.test(videoId)) link.videoId = videoId;
  if (listId && LIST_ID.test(listId)) link.listId = listId;
  if (!link.videoId && !link.listId) return null;
  const start = seconds(url.searchParams.get('t') ?? url.searchParams.get('start'));
  if (start && link.videoId) link.start = start;
  return link;
}

function parseSpotify(url: URL): SpotifyLink | null {
  // open.spotify.com/[intl-xx/][embed/]<kind>/<id>
  const parts = url.pathname
    .split('/')
    .filter(Boolean)
    .filter((p) => p !== 'embed' && !p.startsWith('intl-'));
  const [kind, id] = parts;
  if (!isSpotifyKind(kind) || !id || !SPOTIFY_ID.test(id)) return null;
  return { service: 'spotify', kind, id };
}

/** What a pasted link names, or null when it is no YouTube or Spotify link (or names nothing). */
export function parseMediaLink(text: string): MediaLink | null {
  const raw = text.trim();
  if (!raw) return null;
  // A bare YouTube video id is fine too.
  if (VIDEO_ID.test(raw)) return { service: 'youtube', videoId: raw };
  // spotify:track:<id> (the desktop app's "Copy Spotify URI").
  const uri = /^spotify:([a-z]+):([A-Za-z0-9]+)$/.exec(raw);
  if (uri) {
    return isSpotifyKind(uri[1]) && SPOTIFY_ID.test(uri[2])
      ? { service: 'spotify', kind: uri[1], id: uri[2] }
      : null;
  }
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (YOUTUBE_HOSTS.has(host)) return parseYouTube(url);
  if (host === 'open.spotify.com') return parseSpotify(url);
  return null;
}

/**
 * The embed address that plays a link (`autoplay` when the viewer just asked
 * for it). `apiOrigin` (this page's origin) turns on YouTube's postMessage
 * API, so the office radio's bar can show and steer the video. `signedIn`
 * embeds from YouTube's own host (youtubeEmbedOrigin).
 */
export function mediaEmbedUrl(
  link: MediaLink,
  autoplay: boolean,
  apiOrigin?: string,
  signedIn = false,
): string {
  if (link.service === 'spotify') {
    return `${SPOTIFY_EMBED_ORIGIN}/embed/${link.kind}/${link.id}?theme=0`;
  }
  const params = new URLSearchParams();
  if (link.listId) params.set('list', link.listId);
  if (link.start) params.set('start', String(link.start));
  params.set('rel', '0');
  if (autoplay) params.set('autoplay', '1');
  if (apiOrigin) {
    params.set('enablejsapi', '1');
    params.set('origin', apiOrigin);
  }
  const path = link.videoId ?? 'videoseries';
  return `${youtubeEmbedOrigin(signedIn)}/embed/${path}?${params.toString()}`;
}

/** Where YouTube embeds come from: the no-cookie host, or YouTube's own when signed in. */
export function youtubeEmbedOrigin(signedIn: boolean): string {
  return signedIn ? YOUTUBE_SIGNED_IN_ORIGIN : YOUTUBE_EMBED_ORIGIN;
}

/** How tall the player's frame is at `width`: 16:9 video, or Spotify's own heights. */
export function mediaFrameHeight(link: MediaLink, width: number): number {
  if (link.service === 'youtube') return Math.round((width * 9) / 16);
  return link.kind === 'track' || link.kind === 'episode' ? 152 : 352;
}
