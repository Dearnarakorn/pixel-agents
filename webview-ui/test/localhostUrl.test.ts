import { expect, test } from 'vitest';

import { localhostUrl } from '../src/localhostUrl.js';

test('a page at a loopback IP moves to localhost with everything else unchanged', () => {
  expect(localhostUrl('http://127.0.0.1:3100/?token=abc#x=1')).toBe(
    'http://localhost:3100/?token=abc#x=1',
  );
  expect(localhostUrl('http://[::1]:3100/')).toBe('http://localhost:3100/');
});

test('any other address stays where it is', () => {
  expect(localhostUrl('http://localhost:3100/?token=abc')).toBeNull();
  expect(localhostUrl('http://192.168.1.20:3100/')).toBeNull();
  expect(localhostUrl('https://office.example.com/')).toBeNull();
});
