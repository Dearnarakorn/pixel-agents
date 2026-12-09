/**
 * Unit tests for the floating panels' geometry (work board, media player):
 * drags move or resize, the result stays grabbable inside the office, and a
 * saved rect reads back.
 *
 * Run with: npm test
 */

import assert from 'node:assert/strict';

import { test } from 'vitest';

import {
  clampPanelRect,
  draggedRect,
  PANEL_KEEP_VISIBLE_PX,
  parsePanelRect,
} from '../src/components/floatingPanel.js';

const OFFICE = { w: 1000, h: 600 };
const MIN = { w: 200, h: 100 };

test('a move shifts the panel; a resize grows only the axes it drags', () => {
  const start = { x: 100, y: 50, w: 300 };
  assert.deepEqual(draggedRect(start, 20, 30, null, 400), { x: 120, y: 80, w: 300 });
  assert.deepEqual(draggedRect(start, 20, 30, { w: true, h: false }, 400), {
    x: 100,
    y: 50,
    w: 320,
  });
  // A panel with its own height starts the height drag from its drawn height.
  assert.deepEqual(draggedRect(start, 20, 30, { w: false, h: true }, 400), {
    x: 100,
    y: 50,
    w: 300,
    h: 430,
  });
});

test('the panel stays grabbable inside the office and within its sizes', () => {
  assert.deepEqual(clampPanelRect({ x: 5000, y: 5000, w: 300 }, OFFICE, MIN), {
    x: OFFICE.w - PANEL_KEEP_VISIBLE_PX,
    y: OFFICE.h - PANEL_KEEP_VISIBLE_PX,
    w: 300,
  });
  assert.deepEqual(clampPanelRect({ x: -5000, y: -50, w: 300 }, OFFICE, MIN), {
    x: PANEL_KEEP_VISIBLE_PX - 300,
    y: 0,
    w: 300,
  });
  assert.deepEqual(clampPanelRect({ x: 0, y: 0, w: 50, h: 10 }, OFFICE, MIN), {
    x: 0,
    y: 0,
    w: 200,
    h: 100,
  });
  assert.deepEqual(clampPanelRect({ x: 0, y: 0, w: 5000, h: 5000 }, OFFICE, MIN), {
    x: 0,
    y: 0,
    w: 1000,
    h: 600,
  });
});

test('a panel dragged right stays grabbable left of a column drawn over the edge', () => {
  assert.deepEqual(clampPanelRect({ x: 5000, y: 0, w: 300 }, OFFICE, MIN, 72), {
    x: OFFICE.w - 72 - PANEL_KEEP_VISIBLE_PX,
    y: 0,
    w: 300,
  });
  // Width may still reach under the column.
  assert.equal(clampPanelRect({ x: 0, y: 0, w: 5000 }, OFFICE, MIN, 72).w, OFFICE.w);
});

test('a saved rect reads back; anything else is ignored', () => {
  assert.deepEqual(parsePanelRect('{"x":1,"y":2,"w":300,"h":200}'), { x: 1, y: 2, w: 300, h: 200 });
  assert.deepEqual(parsePanelRect('{"x":1,"y":2,"w":300}'), { x: 1, y: 2, w: 300 });
  assert.equal(parsePanelRect(null), null);
  assert.equal(parsePanelRect('nope'), null);
  assert.equal(parsePanelRect('{"x":1,"y":2,"w":0}'), null);
  assert.equal(parsePanelRect('[1,2,3]'), null);
});
