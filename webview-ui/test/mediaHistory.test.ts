/**
 * The media player's recent links: one entry per thing played, newest first,
 * capped, titles kept, and stored lists re-checked.
 */

import assert from 'node:assert/strict';

import { test } from 'vitest';

import {
  addToHistory,
  historyKind,
  parseHistory,
  removeFromHistory,
  withHistoryTitle,
} from '../src/media/mediaHistory.js';

const A = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const A_AT_90 = 'https://youtu.be/dQw4w9WgXcQ?t=90';
const LIST = 'https://www.youtube.com/playlist?list=PLbxTlDTNuey8';
const SPOTIFY = 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC';

test('newest first, the same video once, capped', () => {
  let list = addToHistory([], A);
  list = addToHistory(list, LIST);
  list = addToHistory(list, A_AT_90);
  assert.deepEqual(list.map((e) => e.link), [A_AT_90, LIST]);
  const many = Array.from({ length: 5 }, (_, i) => `https://youtu.be/aaaaaaaaaa${i}`);
  let capped = addToHistory([], SPOTIFY, 3);
  for (const link of many) capped = addToHistory(capped, link, 3);
  assert.deepEqual(capped.map((e) => e.link), [many[4], many[3], many[2]]);
});

test('not a link: list unchanged', () => {
  const list = addToHistory([], A);
  assert.deepEqual(addToHistory(list, 'hello'), list);
});

test('a title is set once and survives a re-add', () => {
  let list = addToHistory(addToHistory([], A), LIST);
  list = withHistoryTitle(list, LIST, 'First song');
  list = withHistoryTitle(list, LIST, 'Second song');
  assert.equal(list[0].title, 'First song');
  assert.equal(list[1].title, undefined);
  list = addToHistory(list, A);
  list = addToHistory(list, LIST);
  assert.equal(list[0].title, 'First song');
});

test('remove and kind', () => {
  const list = addToHistory(addToHistory(addToHistory([], A), LIST), SPOTIFY);
  assert.deepEqual(removeFromHistory(list, A_AT_90).map((e) => e.link), [SPOTIFY, LIST]);
  assert.deepEqual(list.map(historyKind), ['Spotify track', 'YouTube playlist', 'YouTube video']);
});

test('a stored list keeps only playable links', () => {
  const raw = JSON.stringify([
    { link: A, title: ' Song ' },
    { link: 'https://evil.example/x' },
    'junk',
    { link: LIST, title: 5 },
  ]);
  assert.deepEqual(parseHistory(raw), [{ link: A, title: 'Song' }, { link: LIST }]);
  assert.deepEqual(parseHistory('not json'), []);
  assert.deepEqual(parseHistory(null), []);
});
