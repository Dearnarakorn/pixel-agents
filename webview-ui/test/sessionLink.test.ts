/**
 * Session links: only the CLIs' own app schemes are followed; any other
 * scheme would hand an arbitrary protocol handler to the operating system.
 */

import assert from 'node:assert/strict';

import { test } from 'vitest';

import { isSessionLink } from '../src/sessionLinkScheme.js';

test('a claude:// link is a session link', () => {
  assert.equal(isSessionLink('claude://resume?session=0c1d2e3f'), true);
  assert.equal(isSessionLink('CLAUDE://resume?session=x'), true);
});

test('other schemes are refused', () => {
  for (const link of [
    'https://example.com',
    'javascript://alert(1)',
    'search-ms://query=x',
    'ms-msdt://id',
    'file://c:/x',
    'claude:resume',
    'claude://',
    '',
  ]) {
    assert.equal(isSessionLink(link), false, link);
  }
});
