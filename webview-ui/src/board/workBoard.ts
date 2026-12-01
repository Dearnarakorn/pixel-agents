/**
 * Today's work board (~/.pixel-agents/board.json, sent by the server as
 * `boardLoaded`): the parse and the rules the panel draws by, DOM-free.
 *
 * The file is hand- or script-written, so the parse is lenient: anything
 * unusable is dropped rather than failing the whole board, and only a board
 * that is not an object at all is "no board".
 */

import {
  BOARD_DEFAULT_WIDTH_SHARE,
  BOARD_LEFT_PX,
  BOARD_MIN_WIDTH_PX,
  BOARD_RIGHT_MARGIN_PX,
  BOARD_STALE_MS,
} from '../constants.js';

export type BoardStatus =
  | 'working'
  | 'aws'
  | 'wait_boss'
  | 'wait_t22'
  | 'wait_user'
  | 'wait_other'
  | 'blocked'
  | 'done';

export interface BoardWaitingItem {
  text: string;
  from?: string;
}

export interface BoardTask {
  title: string;
  owner?: string;
  /** A known status, or the file's own word when it is one we don't know. */
  status: string;
  last?: string;
  next?: string;
  eta?: string;
  /** 0–100, or null when the board gives none. */
  progress: number | null;
  thbSpent: number | null;
  thbApproved: number | null;
}

export interface BoardTimelineItem {
  time?: string;
  text: string;
  kind?: string;
}

export interface WorkBoard {
  date?: string;
  /** ISO time of the last update. */
  updated?: string;
  updatedBy?: string;
  /** Who the "waiting on" items wait for, as the board names them (default "you"). */
  user?: string;
  waiting: BoardWaitingItem[];
  tasks: BoardTask[];
  timeline: BoardTimelineItem[];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

function amount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** A progress figure clamped to 0–100 and rounded, or null (missing, not a number). */
function percent(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value.replace('%', '')) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  return Math.round(Math.min(100, Math.max(0, n)));
}

function list(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isObject) : [];
}

/** The board from the wire, or null when there is none to show. */
export function parseWorkBoard(raw: unknown): WorkBoard | null {
  if (!isObject(raw)) return null;
  const waiting: BoardWaitingItem[] = [];
  for (const item of list(raw.waiting_on_user)) {
    const t = text(item.text);
    if (t) waiting.push({ text: t, from: text(item.from) });
  }
  const tasks: BoardTask[] = [];
  for (const item of list(raw.tasks)) {
    const title = text(item.title);
    if (!title) continue;
    tasks.push({
      title,
      owner: text(item.owner),
      status: text(item.status) ?? 'working',
      last: text(item.last),
      next: text(item.next),
      eta: text(item.eta),
      progress: percent(item.progress),
      thbSpent: amount(item.thb_spent),
      thbApproved: amount(item.thb_approved),
    });
  }
  const timeline: BoardTimelineItem[] = [];
  for (const item of list(raw.timeline)) {
    const t = text(item.text);
    if (t) timeline.push({ time: text(item.time), text: t, kind: text(item.kind) });
  }
  return {
    date: text(raw.date),
    updated: text(raw.updated),
    updatedBy: text(raw.updated_by),
    user: text(raw.user),
    waiting,
    tasks,
    timeline,
  };
}

/** The colour a status is drawn in. */
export type BoardTone = 'active' | 'waiting' | 'blocked' | 'done' | 'muted';

export function statusTone(status: string): BoardTone {
  if (status === 'working' || status === 'aws') return 'active';
  if (status.startsWith('wait_')) return 'waiting';
  if (status === 'blocked') return 'blocked';
  if (status === 'done') return 'done';
  return 'muted';
}

const STATUS_LABELS: Record<BoardStatus, string> = {
  working: 'กำลังทำ',
  aws: 'รันบน AWS',
  wait_boss: 'รอ Boss',
  wait_t22: 'รอ t22',
  wait_user: 'รอตัดสิน',
  wait_other: 'รอคนอื่น',
  blocked: 'ติดขัด',
  done: 'เสร็จ',
};

export function statusLabel(status: string): string {
  return (STATUS_LABELS as Record<string, string>)[status] ?? status;
}

/** "09:50" from the board's ISO time, in this browser's time zone; undefined if unreadable. */
export function updatedClock(updated: string | undefined): string | undefined {
  if (!updated) return undefined;
  const at = Date.parse(updated);
  if (!Number.isFinite(at)) return undefined;
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** How long since the board was updated, in ms (undefined when it says no time). */
export function boardAge(board: WorkBoard, now: number): number | undefined {
  if (!board.updated) return undefined;
  const at = Date.parse(board.updated);
  return Number.isFinite(at) ? Math.max(0, now - at) : undefined;
}

/** True when the board was last updated more than BOARD_STALE_MS ago. */
export function boardIsStale(board: WorkBoard, now: number): boolean {
  const age = boardAge(board, now);
  return age !== undefined && age > BOARD_STALE_MS;
}

/** "1,042" for an amount, "–" for none. */
export function formatBaht(value: number | null): string {
  if (value === null) return '–';
  return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

/** The panel's width for a window `windowWidth` wide: the dragged width when there
 *  is one, else BOARD_DEFAULT_WIDTH_SHARE of the window; never narrower than
 *  BOARD_MIN_WIDTH_PX nor wider than the window leaves room for. */
export function boardPanelWidth(windowWidth: number, dragged: number | null): number {
  const max = Math.max(BOARD_MIN_WIDTH_PX, windowWidth - BOARD_LEFT_PX - BOARD_RIGHT_MARGIN_PX);
  const wanted = dragged ?? Math.round(windowWidth * BOARD_DEFAULT_WIDTH_SHARE);
  return Math.min(max, Math.max(BOARD_MIN_WIDTH_PX, wanted));
}

// ── The board as the server last sent it, outside React (like usage/usageStore.ts) ──

/** undefined = nothing received yet; null = the server says there is no board. */
let current: WorkBoard | null | undefined;
const listeners = new Set<() => void>();

/** Take a board message (useExtensionMessages). Returns whether it was one. */
export function handleBoardMessage(msg: { type?: unknown; [key: string]: unknown }): boolean {
  if (msg.type !== 'boardLoaded') return false;
  current = parseWorkBoard(msg.board);
  for (const l of listeners) l();
  return true;
}

export function workBoard(): WorkBoard | null | undefined {
  return current;
}

export function subscribeWorkBoard(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** How many things wait on the user (the tab title counts them). */
export function boardWaitingCount(): number {
  return current?.waiting.length ?? 0;
}

/** Tests only. */
export function resetWorkBoardForTests(): void {
  current = undefined;
}
