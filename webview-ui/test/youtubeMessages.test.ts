/**
 * Unit tests for reading the YouTube embed's postMessage talk (the radio bar's
 * view of the media player's video).
 *
 * Run with: npm test
 */

import assert from 'node:assert/strict';

import { test } from 'vitest';

import {
  isYouTubeSounding,
  isYouTubeVideoId,
  readYouTubeMessage,
  youTubeCommand,
  YT_BUFFERING,
  YT_ENDED,
  YT_PLAYING,
} from '../src/media/youtubeMessages.js';

test('the embed reports state, title, volume and time', () => {
  assert.deepEqual(readYouTubeMessage('{"event":"onReady","info":null}'), { ready: true });
  assert.deepEqual(readYouTubeMessage('{"event":"onStateChange","info":1}'), {
    ready: true,
    state: YT_PLAYING,
  });
  assert.deepEqual(
    readYouTubeMessage(
      JSON.stringify({
        event: 'infoDelivery',
        info: {
          playerState: 2,
          videoData: { title: 'Lofi beats' },
          volume: 140,
          muted: false,
          currentTime: 30,
          duration: 120,
        },
      }),
    ),
    {
      ready: true,
      state: 2,
      title: 'Lofi beats',
      volume: 100,
      muted: false,
      currentTime: 30,
      duration: 120,
    },
  );
});

test('a playlist reports its order, place and the playing video id', () => {
  assert.deepEqual(
    readYouTubeMessage(
      JSON.stringify({
        event: 'infoDelivery',
        info: {
          videoData: { title: 'Song B', video_id: 'kK5Scaln4Is' },
          playlist: ['5CKcSFBD9BI', 'kK5Scaln4Is'],
          playlistIndex: 1,
        },
      }),
    ),
    {
      ready: true,
      title: 'Song B',
      videoId: 'kK5Scaln4Is',
      playlist: ['5CKcSFBD9BI', 'kK5Scaln4Is'],
      playlistIndex: 1,
    },
  );
  // Ids that are not video ids are not passed on (they end up in URLs).
  const odd = readYouTubeMessage(
    JSON.stringify({ event: 'infoDelivery', info: { playlist: ['5CKcSFBD9BI', '../x?y=1'] } }),
  );
  assert.equal(odd?.playlist, undefined);
  assert.equal(isYouTubeVideoId('5CKcSFBD9BI'), true);
  assert.equal(isYouTubeVideoId('5CKcSFBD9B'), false);
});

test('anything else is not YouTube talk', () => {
  assert.equal(readYouTubeMessage({ event: 'onReady' }), null);
  assert.equal(readYouTubeMessage('not json'), null);
  assert.equal(readYouTubeMessage('[1,2]'), null);
  assert.equal(readYouTubeMessage('{"event":"onStateChange","info":"x"}'), null);
  assert.equal(readYouTubeMessage('{"event":"other"}'), null);
});

test('commands and sounding states', () => {
  assert.deepEqual(JSON.parse(youTubeCommand('setVolume', [40])), {
    event: 'command',
    func: 'setVolume',
    args: [40],
    id: 1,
    channel: 'widget',
  });
  assert.equal(isYouTubeSounding(YT_PLAYING), true);
  assert.equal(isYouTubeSounding(YT_BUFFERING), true);
  assert.equal(isYouTubeSounding(YT_ENDED), false);
  assert.equal(isYouTubeSounding(undefined), false);
});
