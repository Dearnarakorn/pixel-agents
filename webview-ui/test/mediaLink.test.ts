/**
 * Unit tests for the media mini player's links: which YouTube and Spotify
 * links are read, and that nothing else reaches the embed address.
 *
 * Run with: npm test
 */

import assert from 'node:assert/strict';

import { test } from 'vitest';

import { SPOTIFY_EMBED_ORIGIN, YOUTUBE_EMBED_ORIGIN } from '../src/constants.js';
import { mediaEmbedUrl, mediaFrameHeight, parseMediaLink } from '../src/media/mediaLink.js';

const VID = 'dQw4w9WgXcQ';
const LIST = 'PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG';
const TRACK = '4uLU6hMCjMI75M1A2tKUQC';

test('YouTube: every usual link form', () => {
  const yt = (videoId: string) => ({ service: 'youtube', videoId });
  assert.deepEqual(parseMediaLink(`https://www.youtube.com/watch?v=${VID}`), yt(VID));
  assert.deepEqual(parseMediaLink(`youtube.com/watch?v=${VID}&feature=share`), yt(VID));
  assert.deepEqual(parseMediaLink(`https://youtu.be/${VID}?si=abc`), yt(VID));
  assert.deepEqual(parseMediaLink(`https://www.youtube.com/shorts/${VID}`), yt(VID));
  assert.deepEqual(parseMediaLink(`https://music.youtube.com/watch?v=${VID}`), yt(VID));
  assert.deepEqual(parseMediaLink(VID), yt(VID));
  assert.deepEqual(parseMediaLink(`https://youtu.be/${VID}?t=1m30s`), {
    service: 'youtube',
    videoId: VID,
    start: 90,
  });
  assert.deepEqual(parseMediaLink(`https://www.youtube.com/playlist?list=${LIST}`), {
    service: 'youtube',
    listId: LIST,
  });
});

test('Spotify: open.spotify.com links and URIs', () => {
  const track = { service: 'spotify', kind: 'track', id: TRACK };
  assert.deepEqual(parseMediaLink(`https://open.spotify.com/track/${TRACK}?si=x`), track);
  assert.deepEqual(parseMediaLink(`https://open.spotify.com/intl-th/track/${TRACK}`), track);
  assert.deepEqual(parseMediaLink(`spotify:track:${TRACK}`), track);
  assert.deepEqual(parseMediaLink(`https://open.spotify.com/playlist/${TRACK}`), {
    service: 'spotify',
    kind: 'playlist',
    id: TRACK,
  });
  assert.equal(parseMediaLink(`https://open.spotify.com/user/${TRACK}`), null);
});

test('anything else is refused', () => {
  assert.equal(parseMediaLink(''), null);
  assert.equal(parseMediaLink('hello'), null);
  assert.equal(parseMediaLink(`https://evil.example/watch?v=${VID}`), null);
  assert.equal(parseMediaLink(`https://youtube.com.evil.example/watch?v=${VID}`), null);
  assert.equal(parseMediaLink('https://www.youtube.com/watch?v=bad"id'), null);
  assert.equal(parseMediaLink('javascript:alert(1)'), null);
  assert.equal(parseMediaLink('spotify:track:short'), null);
});

test('embed addresses and frame heights', () => {
  const video = parseMediaLink(`https://youtu.be/${VID}?t=90`)!;
  assert.equal(
    mediaEmbedUrl(video, true),
    `${YOUTUBE_EMBED_ORIGIN}/embed/${VID}?start=90&rel=0&autoplay=1`,
  );
  assert.equal(mediaEmbedUrl(video, false), `${YOUTUBE_EMBED_ORIGIN}/embed/${VID}?start=90&rel=0`);
  assert.equal(
    mediaEmbedUrl(video, false, 'http://localhost:3100'),
    `${YOUTUBE_EMBED_ORIGIN}/embed/${VID}?start=90&rel=0&enablejsapi=1&origin=http%3A%2F%2Flocalhost%3A3100`,
  );
  assert.equal(
    mediaEmbedUrl(video, false, undefined, true),
    `https://www.youtube.com/embed/${VID}?start=90&rel=0`,
  );
  // My Mix: a short list id, embedded from YouTube's own host when signed in.
  const myMix = parseMediaLink(`https://www.youtube.com/watch?v=${VID}&list=RDMM`)!;
  assert.equal(
    mediaEmbedUrl(myMix, false, undefined, true),
    `https://www.youtube.com/embed/${VID}?list=RDMM&rel=0`,
  );
  const list = parseMediaLink(`https://www.youtube.com/playlist?list=${LIST}`)!;
  assert.equal(
    mediaEmbedUrl(list, false),
    `${YOUTUBE_EMBED_ORIGIN}/embed/videoseries?list=${LIST}&rel=0`,
  );
  const track = parseMediaLink(`spotify:track:${TRACK}`)!;
  assert.equal(mediaEmbedUrl(track, true), `${SPOTIFY_EMBED_ORIGIN}/embed/track/${TRACK}?theme=0`);
  assert.equal(mediaFrameHeight(video, 320), 180);
  assert.equal(mediaFrameHeight(track, 320), 152);
});
