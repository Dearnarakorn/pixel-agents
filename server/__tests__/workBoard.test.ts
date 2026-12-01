import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it } from 'vitest';

import { readWorkBoard, watchWorkBoard, workBoardMessage } from '../src/workBoard.js';

describe('work board file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-board-'));
  const file = path.join(dir, 'board.json');
  afterEach(() => fs.rmSync(file, { force: true }));

  it('is null when missing or broken, the object otherwise', () => {
    expect(readWorkBoard(file)).toBeNull();
    fs.writeFileSync(file, '{ not json');
    expect(readWorkBoard(file)).toBeNull();
    fs.writeFileSync(file, '[1, 2]');
    expect(readWorkBoard(file)).toBeNull();
    fs.writeFileSync(file, '﻿{"date":"2026-12-01","tasks":[]}');
    expect(workBoardMessage(file)).toEqual({
      type: 'boardLoaded',
      board: { date: '2026-12-01', tasks: [] },
    });
  });

  it('broadcasts when the file changes, not otherwise', () => {
    const sent: unknown[] = [];
    const watch = watchWorkBoard((m) => sent.push(m), file, 60_000);
    watch.check();
    expect(sent).toEqual([]);
    fs.writeFileSync(file, '{"date":"a"}');
    watch.check();
    watch.check();
    expect(sent).toEqual([{ type: 'boardLoaded', board: { date: 'a' } }]);
    fs.rmSync(file);
    watch.check();
    expect(sent[1]).toEqual({ type: 'boardLoaded', board: null });
    watch.dispose();
  });
});
