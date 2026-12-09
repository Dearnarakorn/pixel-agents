/**
 * Where a floating panel (the work board, the media player) stands and how big
 * it is, DOM-free: the rect a drag produces, kept inside the office, and its
 * saved form. `h` absent = the panel's own height (up to its max).
 */

export interface PanelRect {
  x: number;
  y: number;
  w: number;
  h?: number;
}

export interface PanelSize {
  w: number;
  h: number;
}

/** How much of a panel must stay inside the office, so its header can be grabbed again. */
export const PANEL_KEEP_VISIBLE_PX = 48;

/**
 * A rect kept to its minimum size, no bigger than the office, and grabbable.
 * `coveredRight` = how much of the office's right edge something drawn over it
 * hides (the agent card column): the grabbable part stays left of it.
 */
export function clampPanelRect(
  rect: PanelRect,
  bounds: PanelSize,
  min: PanelSize,
  coveredRight = 0,
): PanelRect {
  const w = Math.round(Math.max(min.w, Math.min(rect.w, bounds.w)));
  const h =
    rect.h === undefined ? undefined : Math.round(Math.max(min.h, Math.min(rect.h, bounds.h)));
  const keep = Math.min(PANEL_KEEP_VISIBLE_PX, w);
  const x = Math.round(Math.max(keep - w, Math.min(rect.x, bounds.w - coveredRight - keep)));
  const y = Math.round(Math.max(0, Math.min(rect.y, bounds.h - PANEL_KEEP_VISIBLE_PX)));
  return h === undefined ? { x, y, w } : { x, y, w, h };
}

/** Which edges a resize drag moves. */
export interface ResizeAxes {
  w: boolean;
  h: boolean;
}

/**
 * The rect after a drag by (dx, dy) from `start`: a move shifts it, a resize
 * grows its width and/or height (`startHeight` = its drawn height, for a
 * panel that had none).
 */
export function draggedRect(
  start: PanelRect,
  dx: number,
  dy: number,
  resize: ResizeAxes | null,
  startHeight: number,
): PanelRect {
  if (!resize) return { ...start, x: start.x + dx, y: start.y + dy };
  const next: PanelRect = { ...start };
  if (resize.w) next.w = start.w + dx;
  if (resize.h) next.h = (start.h ?? startHeight) + dy;
  return next;
}

/** A saved rect, or null when the text is not one. */
export function parsePanelRect(text: string | null): PanelRect | null {
  if (!text) return null;
  try {
    const raw: unknown = JSON.parse(text);
    if (typeof raw !== 'object' || raw === null) return null;
    const { x, y, w, h } = raw as Record<string, unknown>;
    const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
    if (!num(x) || !num(y) || !num(w) || (w as number) <= 0) return null;
    const rect: PanelRect = { x: x as number, y: y as number, w: w as number };
    if (num(h) && (h as number) > 0) rect.h = h as number;
    return rect;
  } catch {
    return null;
  }
}
