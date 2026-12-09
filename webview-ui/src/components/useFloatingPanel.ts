import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import { TERMINAL_SIDEBAR_WIDTH_PX } from '../constants.js';
import {
  clampPanelRect,
  draggedRect,
  type PanelRect,
  type PanelSize,
  parsePanelRect,
  type ResizeAxes,
} from './floatingPanel.js';

/**
 * What is drawn over the office's right edge: the agent card column, and
 * beside it the media player's 40 px button (8 px clear of the column). A
 * panel's grab strip stays left of both.
 */
const COVERED_RIGHT_PX = TERMINAL_SIDEBAR_WIDTH_PX + 8 + 40;

/** Presses on these never start a move: they are the panel's own controls. */
const CONTROLS = 'button, input, textarea, select, a, [role="separator"]';

function officeSize(el: HTMLElement | null): PanelSize {
  const parent = el?.offsetParent as HTMLElement | null;
  return parent
    ? { w: parent.clientWidth, h: parent.clientHeight }
    : { w: window.innerWidth, h: window.innerHeight };
}

export interface FloatingPanel {
  ref: RefObject<HTMLDivElement | null>;
  /** Where the panel stands; null until the office's size is known. */
  rect: PanelRect | null;
  /** Pointer-down on the panel's header: drag to move. */
  startMove: (e: ReactPointerEvent<HTMLElement>) => void;
  /** Pointer-down on an edge or the corner: drag to resize along `axes`. */
  startResize: (e: ReactPointerEvent<HTMLElement>, axes: ResizeAxes) => void;
  /** Back to the default spot and size (double-click the corner). */
  reset: () => void;
}

/**
 * A panel the viewer moves by its header and resizes by its right edge,
 * bottom edge or corner, kept inside the office and remembered per browser
 * under `storageKey`. `defaults` places it the first time (and after a reset).
 */
export function useFloatingPanel(
  storageKey: string,
  defaults: (office: PanelSize) => PanelRect,
  min: PanelSize,
): FloatingPanel {
  const ref = useRef<HTMLDivElement | null>(null);
  const [saved, setSaved] = useState<PanelRect | null>(() => {
    try {
      return parsePanelRect(window.localStorage.getItem(storageKey));
    } catch {
      return null;
    }
  });
  const [office, setOffice] = useState<PanelSize | null>(null);

  // The office's size: on mount and whenever it changes (window, drawer, sidebar).
  useEffect(() => {
    const parent = ref.current?.offsetParent as HTMLElement | null;
    const measure = () => setOffice(officeSize(ref.current));
    measure();
    if (!parent) return;
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    return () => observer.disconnect();
  }, []);

  const rect = office
    ? clampPanelRect(saved ?? defaults(office), office, min, COVERED_RIGHT_PX)
    : null;

  const store = useCallback(
    (next: PanelRect | null) => {
      try {
        if (next) window.localStorage.setItem(storageKey, JSON.stringify(next));
        else window.localStorage.removeItem(storageKey);
      } catch {
        // storage unavailable: the spot lasts for this page only
      }
    },
    [storageKey],
  );

  const drag = (e: ReactPointerEvent<HTMLElement>, axes: ResizeAxes | null) => {
    if (!rect || e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startY = e.clientY;
    const start = rect;
    const startHeight = ref.current?.offsetHeight ?? 0;
    let last = start;
    const move = (ev: PointerEvent) => {
      const bounds = officeSize(ref.current);
      last = clampPanelRect(
        draggedRect(start, ev.clientX - startX, ev.clientY - startY, axes, startHeight),
        bounds,
        min,
        COVERED_RIGHT_PX,
      );
      setSaved(last);
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      store(last);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  };

  return {
    ref,
    rect,
    startMove: (e) => {
      if ((e.target as Element).closest(CONTROLS)) return;
      drag(e, null);
    },
    startResize: (e, axes) => drag(e, axes),
    reset: () => {
      setSaved(null);
      store(null);
    },
  };
}
