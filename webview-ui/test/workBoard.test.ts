/**
 * Unit tests for the work board: the lenient parse, status colours, the stale
 * rule and the store the panel and tab title read.
 *
 * Run with: npm test
 */

import assert from 'node:assert/strict';

import { beforeEach, test } from 'vitest';

import {
  boardIsStale,
  boardPanelWidth,
  boardWaitingCount,
  DEFAULT_BOARD_FILTERS,
  formatBaht,
  handleBoardMessage,
  ideaHref,
  parseBoardFilters,
  parseWorkBoard,
  resetWorkBoardForTests,
  shortenPaths,
  statusCounts,
  statusLabel,
  statusTone,
  visibleTasks,
  workBoard,
} from '../src/board/workBoard.js';
import {
  BOARD_DEFAULT_WIDTH_SHARE,
  BOARD_LEFT_PX,
  BOARD_MIN_WIDTH_PX,
  BOARD_RIGHT_MARGIN_PX,
  BOARD_STALE_MS,
} from '../src/constants.js';

const sample = {
  version: 1,
  date: '2026-12-01',
  updated: '2026-12-01T09:50:00+07:00',
  updated_by: 'Lead',
  waiting_on_user: [{ text: 'Run tile A?', from: 'Analyst' }, { text: '' }, 'junk'],
  tasks: [
    {
      title: 'Cut patches',
      owner: 'Engineer',
      status: 'aws',
      last: '303/362',
      next: 'merge',
      eta: '10:00',
      thb_spent: 1042,
      thb_approved: 2700,
    },
    { title: 'Review', owner: 'Me', status: 'wait_other', thb_spent: null, thb_approved: null },
    { owner: 'nobody' },
  ],
  timeline: [
    { time: '10:00', text: 'Weekly', kind: 'meeting' },
    { time: null, text: 'Change password', kind: 'overdue' },
  ],
};

beforeEach(() => resetWorkBoardForTests());

test('parse keeps usable entries and drops the rest', () => {
  const board = parseWorkBoard(sample)!;
  assert.equal(board.updatedBy, 'Lead');
  assert.deepEqual(board.waiting, [{ text: 'Run tile A?', from: 'Analyst' }]);
  assert.equal(board.tasks.length, 2);
  assert.equal(board.tasks[0].thbSpent, 1042);
  assert.equal(board.tasks[1].thbApproved, null);
  assert.equal(board.tasks[0].progress, null);
  const progress = (p: unknown) =>
    parseWorkBoard({ tasks: [{ title: 't', progress: p }] })!.tasks[0].progress;
  assert.equal(progress(62.4), 62);
  assert.equal(progress('80%'), 80);
  assert.equal(progress(150), 100);
  assert.equal(progress(-5), 0);
  assert.equal(progress('x'), null);
  assert.deepEqual(board.timeline[1], { time: undefined, text: 'Change password', kind: 'overdue' });
});

test('no board for anything that is not an object', () => {
  assert.equal(parseWorkBoard(null), null);
  assert.equal(parseWorkBoard([]), null);
  assert.equal(parseWorkBoard('x'), null);
  assert.deepEqual(parseWorkBoard({})?.tasks, []);
});

test('status colours', () => {
  assert.equal(statusTone('aws'), 'active');
  assert.equal(statusTone('working'), 'active');
  assert.equal(statusTone('wait_t22'), 'waiting');
  assert.equal(statusTone('blocked'), 'blocked');
  assert.equal(statusTone('done'), 'done');
  assert.equal(statusTone('review'), 'waiting');
  assert.equal(statusLabel('review'), 'In review');
  assert.equal(statusTone('in_progress'), 'active');
  assert.equal(statusLabel('in_progress'), 'Working');
  assert.equal(statusTone('todo'), 'muted');
  assert.equal(statusLabel('todo'), 'To do');
  assert.equal(statusTone('something'), 'muted');
  assert.equal(statusLabel('something'), 'something');
});

test('ideas and focus: parsed apart from the tasks', () => {
  const board = parseWorkBoard({
    today_focus: ['Area A', '', 'Area B'],
    tasks: [
      { title: 'Real task', status: 'working' },
      { title: 'Same status, other word', status: 'in_progress' },
    ],
    ideas: [
      {
        title: 'Try a longer window',
        from: 'Engineer',
        note: 'after the current run',
        link: 'https://example.com/x',
        since: '2026-12-04',
      },
      { title: 'Bare idea' },
      { note: 'no title, dropped' },
      'junk',
    ],
  })!;
  assert.deepEqual(board.focus, ['Area A', 'Area B']);
  assert.equal(board.tasks.length, 2);
  assert.deepEqual(board.ideas, [
    {
      title: 'Try a longer window',
      from: 'Engineer',
      note: 'after the current run',
      link: 'https://example.com/x',
      since: '2026-12-04',
    },
    { title: 'Bare idea', from: undefined, note: undefined, link: undefined, since: undefined },
  ]);
  assert.deepEqual(statusCounts(board.tasks), [{ status: 'working', count: 2 }]);
  assert.deepEqual(parseWorkBoard({ today_focus: 'One thing' })!.focus, ['One thing']);
  assert.deepEqual(parseWorkBoard({})!.focus, []);
  assert.deepEqual(parseWorkBoard({})!.ideas, []);
  assert.equal(ideaHref('https://example.com/x'), 'https://example.com/x');
  assert.equal(ideaHref('_ref/notes/plan.md'), undefined);
  assert.equal(ideaHref('javascript:alert(1)'), undefined);
});

test('waiting items print file names, not paths; counts stay', () => {
  assert.equal(
    shortenPaths('ตอบคำถาม (_ref/sprint_drafts/Sprint_28.md) ก่อน'),
    'ตอบคำถาม (Sprint_28.md) ก่อน',
  );
  assert.equal(shortenPaths('read C:\\work\\notes\\plan.md now'), 'read C:\\plan.md now');
  assert.equal(shortenPaths('303/362 tiles, 1/21'), '303/362 tiles, 1/21');
});

test('stale after two hours', () => {
  const board = parseWorkBoard(sample)!;
  const at = Date.parse(sample.updated);
  assert.equal(boardIsStale(board, at + BOARD_STALE_MS - 1), false);
  assert.equal(boardIsStale(board, at + BOARD_STALE_MS + 1), true);
  assert.equal(boardIsStale(parseWorkBoard({})!, at), false);
});

test('panel width: a share of the window, or the dragged width, kept in bounds', () => {
  assert.equal(boardPanelWidth(2000, null), Math.round(2000 * BOARD_DEFAULT_WIDTH_SHARE));
  assert.equal(boardPanelWidth(2000, 700), 700);
  assert.equal(boardPanelWidth(2000, 100), BOARD_MIN_WIDTH_PX);
  assert.equal(boardPanelWidth(1000, 5000), 1000 - BOARD_LEFT_PX - BOARD_RIGHT_MARGIN_PX);
  assert.equal(boardPanelWidth(300, null), BOARD_MIN_WIDTH_PX); // tiny window: still usable
});

test('filters: saved values read field by field, statuses counted and hidden', () => {
  assert.deepEqual(parseBoardFilters(null), DEFAULT_BOARD_FILTERS);
  assert.deepEqual(parseBoardFilters('{bad'), DEFAULT_BOARD_FILTERS);
  assert.deepEqual(parseBoardFilters('{"showProgress":false,"hiddenStatuses":["done",3]}'), {
    showLastNext: true,
    showProgress: false,
    hiddenStatuses: ['done'],
  });
  const board = parseWorkBoard({
    tasks: [
      { title: 'a', status: 'done' },
      { title: 'b', status: 'aws' },
      { title: 'c', status: 'done' },
      { title: 'd', status: 'odd' },
    ],
  })!;
  assert.deepEqual(statusCounts(board.tasks), [
    { status: 'aws', count: 1 },
    { status: 'done', count: 2 },
    { status: 'odd', count: 1 },
  ]);
  const shown = visibleTasks(board.tasks, { ...DEFAULT_BOARD_FILTERS, hiddenStatuses: ['done'] });
  assert.deepEqual(
    shown.map((t) => t.title),
    ['b', 'd'],
  );
});

test('money', () => {
  assert.equal(formatBaht(1042), '1,042');
  assert.equal(formatBaht(27.2), '27.2');
  assert.equal(formatBaht(null), '–');
});

test('the store: nothing yet, then the board, then none', () => {
  assert.equal(workBoard(), undefined);
  assert.equal(handleBoardMessage({ type: 'usageLimits' }), false);
  assert.equal(handleBoardMessage({ type: 'boardLoaded', board: sample }), true);
  assert.equal(boardWaitingCount(), 1);
  handleBoardMessage({ type: 'boardLoaded', board: null });
  assert.equal(workBoard(), null);
  assert.equal(boardWaitingCount(), 0);
});
