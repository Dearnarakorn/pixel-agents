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
  | 'in_progress'
  | 'aws'
  | 'review'
  | 'wait_boss'
  | 'wait_t22'
  | 'wait_user'
  | 'wait_other'
  | 'blocked'
  | 'todo'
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

/** An idea set aside for later: not a task, so no status, progress or filter chip. */
export interface BoardIdea {
  title: string;
  from?: string;
  note?: string;
  /** A URL or a file path. */
  link?: string;
  /** When it was set aside ("2026-12-04"). */
  since?: string;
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
  /** Today's focus (`today_focus`: one string or a list), shown under the header. */
  focus: string[];
  waiting: BoardWaitingItem[];
  tasks: BoardTask[];
  ideas: BoardIdea[];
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
    const status = text(item.status) ?? 'working';
    tasks.push({
      title,
      owner: text(item.owner),
      // "in_progress" is another word for "working": one status, one filter chip.
      status: status === 'in_progress' ? 'working' : status,
      last: text(item.last),
      next: text(item.next),
      eta: text(item.eta),
      progress: percent(item.progress),
      thbSpent: amount(item.thb_spent),
      thbApproved: amount(item.thb_approved),
    });
  }
  const ideas: BoardIdea[] = [];
  for (const item of list(raw.ideas)) {
    const title = text(item.title);
    if (!title) continue;
    ideas.push({
      title,
      from: text(item.from),
      note: text(item.note),
      link: text(item.link),
      since: text(item.since),
    });
  }
  const timeline: BoardTimelineItem[] = [];
  for (const item of list(raw.timeline)) {
    const t = text(item.text);
    if (t) timeline.push({ time: text(item.time), text: t, kind: text(item.kind) });
  }
  const focusRaw = Array.isArray(raw.today_focus) ? raw.today_focus : [raw.today_focus];
  const focus = focusRaw.map(text).filter((f): f is string => f !== undefined);
  return {
    date: text(raw.date),
    updated: text(raw.updated),
    updatedBy: text(raw.updated_by),
    user: text(raw.user),
    focus,
    waiting,
    tasks,
    ideas,
    timeline,
  };
}

/** The colour a status is drawn in. */
export type BoardTone = 'active' | 'waiting' | 'blocked' | 'done' | 'muted';

export function statusTone(status: string): BoardTone {
  if (status === 'working' || status === 'in_progress' || status === 'aws') return 'active';
  if (status.startsWith('wait_') || status === 'review') return 'waiting';
  if (status === 'blocked') return 'blocked';
  if (status === 'done') return 'done';
  return 'muted';
}

const STATUS_LABELS: Record<BoardStatus, string> = {
  working: 'Working',
  in_progress: 'Working',
  aws: 'On AWS',
  review: 'In review',
  wait_boss: 'Waiting Boss',
  wait_t22: 'Waiting t22',
  wait_user: 'Needs decision',
  wait_other: 'Waiting others',
  blocked: 'Blocked',
  todo: 'To do',
  done: 'Done',
};

/** Known statuses in the order the filter chips list them. */
const STATUS_ORDER = Object.keys(STATUS_LABELS);

export function statusLabel(status: string): string {
  return (STATUS_LABELS as Record<string, string>)[status] ?? status;
}

/**
 * A waiting item as the panel prints it: every file path shortened to its file
 * name ("_ref/drafts/plan.md" → "plan.md"), so a path doesn't fill the box.
 * Only paths ending in a file extension: "303/362" is a count, not a path.
 * The full text stays in the item's tooltip.
 */
export function shortenPaths(text: string): string {
  return text.replace(/(?:[\w.~-]+[\\/])+([\w-]+\.[A-Za-z]\w*)/g, '$1');
}

/** An idea's link as a web address the panel may open, or undefined (a file path, or anything else). */
export function ideaHref(link: string | undefined): string | undefined {
  return link && /^https?:\/\//i.test(link) ? link : undefined;
}

// ── Filters (per browser) ──

export interface BoardFilters {
  showLastNext: boolean;
  showProgress: boolean;
  /** Statuses whose tasks are hidden. */
  hiddenStatuses: string[];
}

export const DEFAULT_BOARD_FILTERS: BoardFilters = {
  showLastNext: true,
  showProgress: true,
  hiddenStatuses: [],
};

/** Saved filters (JSON from localStorage), falling back to the defaults field by field. */
export function parseBoardFilters(raw: string | null): BoardFilters {
  if (!raw) return DEFAULT_BOARD_FILTERS;
  try {
    const v: unknown = JSON.parse(raw);
    if (!isObject(v)) return DEFAULT_BOARD_FILTERS;
    return {
      showLastNext: typeof v.showLastNext === 'boolean' ? v.showLastNext : true,
      showProgress: typeof v.showProgress === 'boolean' ? v.showProgress : true,
      hiddenStatuses: Array.isArray(v.hiddenStatuses)
        ? v.hiddenStatuses.filter((s): s is string => typeof s === 'string')
        : [],
    };
  } catch {
    return DEFAULT_BOARD_FILTERS;
  }
}

/** The statuses the board's tasks have, with how many each: known ones in their order, then the rest. */
export function statusCounts(tasks: BoardTask[]): Array<{ status: string; count: number }> {
  const counts = new Map<string, number>();
  for (const t of tasks) counts.set(t.status, (counts.get(t.status) ?? 0) + 1);
  const rank = (s: string) => {
    const i = STATUS_ORDER.indexOf(s);
    return i === -1 ? STATUS_ORDER.length : i;
  };
  return [...counts]
    .map(([status, count]) => ({ status, count }))
    .sort((a, b) => rank(a.status) - rank(b.status) || a.status.localeCompare(b.status));
}

/** The tasks the filters show. */
export function visibleTasks(tasks: BoardTask[], filters: BoardFilters): BoardTask[] {
  const hidden = new Set(filters.hiddenStatuses);
  return tasks.filter((t) => !hidden.has(t.status));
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
