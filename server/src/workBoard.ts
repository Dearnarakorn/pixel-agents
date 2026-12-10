/**
 * Today's work board: ~/.pixel-agents/board.json, written by whoever keeps the
 * day's tasks (a lead session, a morning script). The server only carries it:
 * it re-reads the file when its size or mtime changes and sends it to the
 * office as an opaque object (`boardLoaded`), which the webview validates and
 * draws. A missing or broken file is `board: null` ("no board yet"), never an
 * error. Sent to view-only offices too (the owner usually watches one), but
 * only under the server's own Host names, never to a DNS-rebound page.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { isRecord } from '../../core/src/isRecord.js';
import { PIXEL_AGENTS_DIR, WORK_BOARD_FILE_NAME, WORK_BOARD_POLL_MS } from './constants.js';

export interface BoardLoadedMessage {
  type: 'boardLoaded';
  board: Record<string, unknown> | null;
}

export function workBoardPath(): string {
  return path.join(os.homedir(), PIXEL_AGENTS_DIR, WORK_BOARD_FILE_NAME);
}

/** The board file as an object, or null when it is missing, unreadable or not a JSON object. */
export function readWorkBoard(file: string = workBoardPath()): Record<string, unknown> | null {
  try {
    const text = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** The message a connecting office gets: the board as it is now. */
export function workBoardMessage(file: string = workBoardPath()): BoardLoadedMessage {
  return { type: 'boardLoaded', board: readWorkBoard(file) };
}

function signature(file: string): string {
  try {
    const stat = fs.statSync(file);
    return `${stat.size}:${stat.mtimeMs}`;
  } catch {
    return 'missing';
  }
}

/** Follows the board file and calls `broadcast` with the new board whenever it changes. */
export function watchWorkBoard(
  broadcast: (message: BoardLoadedMessage) => void,
  file: string = workBoardPath(),
  intervalMs: number = WORK_BOARD_POLL_MS,
): { check: () => void; dispose: () => void } {
  let last = signature(file);
  const check = () => {
    const now = signature(file);
    if (now === last) return;
    last = now;
    broadcast(workBoardMessage(file));
  };
  const timer = setInterval(check, intervalMs);
  timer.unref?.();
  return { check, dispose: () => clearInterval(timer) };
}
