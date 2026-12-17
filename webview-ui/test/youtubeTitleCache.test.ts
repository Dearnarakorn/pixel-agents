/**
 * The playlist song titles kept per browser: stored entries re-checked,
 * capped to the newest, and the oEmbed lookup URL.
 */

import assert from 'node:assert/strict';

import { test } from 'vitest';

import { capTitles, oembedUrl, parseTitleCache } from '../src/media/youtubeTitleCache.js';

test('a stored cache keeps video ids with titles only', () => {
  const raw = JSON.stringify({ '5CKcSFBD9BI': 'Song A', bad: 'x', kK5Scaln4Is: 3 });
  assert.deepEqual([...parseTitleCache(raw)], [['5CKcSFBD9BI', 'Song A']]);
  assert.equal(parseTitleCache(null).size, 0);
  assert.equal(parseTitleCache('not json').size, 0);
  assert.equal(parseTitleCache('[1]').size, 0);
});

test('the cache keeps the newest entries', () => {
  const titles = new Map([
    ['aaaaaaaaaaa', 'old'],
    ['bbbbbbbbbbb', 'mid'],
    ['ccccccccccc', 'new'],
  ]);
  assert.deepEqual([...capTitles(titles, 2).keys()], ['bbbbbbbbbbb', 'ccccccccccc']);
});

test('titles are looked up on the embed host', () => {
  assert.equal(
    oembedUrl('5CKcSFBD9BI'),
    'https://www.youtube-nocookie.com/oembed?format=json&url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3D5CKcSFBD9BI',
  );
});
