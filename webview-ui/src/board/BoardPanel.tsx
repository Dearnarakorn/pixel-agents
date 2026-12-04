import {
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';

import { PixelText } from '../components/ui/PixelText.js';
import {
  BOARD_FILTERS_STORAGE_KEY,
  BOARD_IDEAS_OPEN_STORAGE_KEY,
  BOARD_REFRESH_MS,
  BOARD_WAITING_FOLDED_STORAGE_KEY,
  BOARD_WIDTH_STORAGE_KEY,
  PROGRESS_BLOCKS,
} from '../constants.js';
import {
  type BoardFilters,
  boardIsStale,
  boardPanelWidth,
  type BoardTone,
  DEFAULT_BOARD_FILTERS,
  formatBaht,
  ideaHref,
  parseBoardFilters,
  shortenPaths,
  statusCounts,
  statusLabel,
  statusTone,
  subscribeWorkBoard,
  updatedClock,
  visibleTasks,
  workBoard,
} from './workBoard.js';

/** Theme colour classes per tone: text, and a border in the same colour. */
const TONE_CLASS: Record<BoardTone, string> = {
  active: 'text-status-active border-status-active',
  waiting: 'text-status-permission border-status-permission',
  blocked: 'text-status-error border-status-error',
  done: 'text-status-success border-status-success',
  muted: 'text-text-muted border-border',
};

/** Fill colour per tone, for the progress blocks. */
const TONE_FILL: Record<BoardTone, string> = {
  active: 'bg-status-active',
  waiting: 'bg-status-permission',
  blocked: 'bg-status-error',
  done: 'bg-status-success',
  muted: 'bg-text-muted',
};

/** Progress as ten pixel blocks plus "60%"; "–" when the board gives none. */
function ProgressBar({ progress, tone }: { progress: number | null; tone: BoardTone }) {
  if (progress === null) return <span className="text-text-muted">–</span>;
  const filled = Math.round(progress / (100 / PROGRESS_BLOCKS));
  return (
    <span className={`inline-flex items-center gap-6 ${TONE_CLASS[tone]}`}>
      <span className="inline-flex gap-1" aria-hidden="true">
        {Array.from({ length: PROGRESS_BLOCKS }, (_, i) => (
          <span key={i} className={`w-4 h-10 ${i < filled ? TONE_FILL[tone] : 'bg-border'}`} />
        ))}
      </span>
      <PixelText text={`${progress}%`} />
    </span>
  );
}

/** A filter toggle: a column or a status, shown on (bordered, in its colour) or off (dim). */
function FilterChip({
  on,
  tone = 'muted',
  onClick,
  children,
}: {
  on: boolean;
  tone?: BoardTone;
  onClick: () => void;
  children: ReactNode;
}) {
  const chipClass = !on
    ? 'text-text-muted border-transparent line-through opacity-60'
    : tone === 'muted'
      ? 'text-text border-border'
      : TONE_CLASS[tone];
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`inline-flex items-center gap-x-4 border-2 px-4 rounded-none bg-transparent cursor-pointer ${chipClass}`}
    >
      {children}
    </button>
  );
}

/** Timeline entries by kind. */
function timelineClass(kind: string | undefined): string {
  if (kind === 'overdue') return 'text-status-error';
  if (kind === 'job') return 'text-status-active';
  return 'text-text';
}

/**
 * Today's work board, beside the zoom buttons: what waits on the user first
 * (yellow), then every task with its status, last step and next step and the
 * money spent against what was approved, then today's timeline. Faded with a
 * warning when the board was last updated more than BOARD_STALE_MS ago.
 */
export function BoardPanel() {
  const board = useSyncExternalStore(subscribeWorkBoard, workBoard);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), BOARD_REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  const stale = board ? boardIsStale(board, now) : false;
  const clock = board ? updatedClock(board.updated) : undefined;
  const who = board?.user ?? 'you';

  // Width: dragged from the right edge and remembered per browser; else a share of the window.
  const [dragged, setDragged] = useState<number | null>(() => {
    try {
      const saved = Number(window.localStorage.getItem(BOARD_WIDTH_STORAGE_KEY));
      return Number.isFinite(saved) && saved > 0 ? saved : null;
    } catch {
      return null;
    }
  });
  const [windowWidth, setWindowWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const width = boardPanelWidth(windowWidth, dragged);
  const startResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startWidth = width;
    let last = startWidth;
    const move = (ev: PointerEvent) => {
      last = boardPanelWidth(window.innerWidth, startWidth + ev.clientX - startX);
      setDragged(last);
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      try {
        window.localStorage.setItem(BOARD_WIDTH_STORAGE_KEY, String(last));
      } catch {
        // storage unavailable: the width lasts for this page only
      }
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  };

  // A long last/next cell shows two lines; hover shows it all, a tap opens it in place.
  const [openRow, setOpenRow] = useState<number | null>(null);

  // Filters: which columns show and which statuses are hidden, remembered per browser.
  const [filters, setFilters] = useState<BoardFilters>(() => {
    try {
      return parseBoardFilters(window.localStorage.getItem(BOARD_FILTERS_STORAGE_KEY));
    } catch {
      return DEFAULT_BOARD_FILTERS;
    }
  });
  const updateFilters = (next: BoardFilters) => {
    setFilters(next);
    try {
      window.localStorage.setItem(BOARD_FILTERS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // storage unavailable: the filters last for this page only
    }
  };
  const toggleStatus = (status: string) => {
    const hidden = filters.hiddenStatuses.includes(status)
      ? filters.hiddenStatuses.filter((s) => s !== status)
      : [...filters.hiddenStatuses, status];
    updateFilters({ ...filters, hiddenStatuses: hidden });
  };
  // The "Waiting on" box folds to its header line, remembered per browser.
  const [waitingFolded, setWaitingFolded] = useState(() => {
    try {
      return window.localStorage.getItem(BOARD_WAITING_FOLDED_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const toggleWaiting = () => {
    const next = !waitingFolded;
    setWaitingFolded(next);
    try {
      window.localStorage.setItem(BOARD_WAITING_FOLDED_STORAGE_KEY, next ? '1' : '0');
    } catch {
      // storage unavailable: the fold lasts for this page only
    }
  };

  // The "Ideas" box starts folded; opening it is remembered per browser.
  const [ideasOpen, setIdeasOpen] = useState(() => {
    try {
      return window.localStorage.getItem(BOARD_IDEAS_OPEN_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const toggleIdeas = () => {
    const next = !ideasOpen;
    setIdeasOpen(next);
    try {
      window.localStorage.setItem(BOARD_IDEAS_OPEN_STORAGE_KEY, next ? '1' : '0');
    } catch {
      // storage unavailable: the fold lasts for this page only
    }
  };

  const tasks = board ? visibleTasks(board.tasks, filters) : [];
  const hiddenCount = board ? board.tasks.length - tasks.length : 0;

  return (
    <div
      role="region"
      aria-label="Today's work board"
      style={{ width }}
      className="absolute top-8 left-64 z-20 max-h-[80vh] flex flex-col bg-bg border-2 border-border shadow-pixel text-text"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Drag to resize the work board"
        title="Drag to resize"
        onPointerDown={startResize}
        onDoubleClick={() => {
          setDragged(null);
          try {
            window.localStorage.removeItem(BOARD_WIDTH_STORAGE_KEY);
          } catch {
            // storage unavailable
          }
        }}
        className="absolute top-0 -right-6 w-10 h-full z-10 cursor-ew-resize touch-none"
      />
      <div className="flex items-center gap-8 px-10 py-6 border-b-2 border-border">
        <span className="flex-1 text-sm">
          Today's board{board?.date ? ` · ${board.date}` : ''}
        </span>
        {board && (
          <span
            className={`inline-flex items-center flex-wrap gap-x-6 text-xs ${stale ? 'text-status-permission' : 'text-text-muted'}`}
            title={board.updated}
          >
            {stale && <span>⚠</span>}
            <span>Updated</span>
            {clock ? <PixelText text={clock} /> : <span>–</span>}
            {board.updatedBy && <span>by {board.updatedBy}</span>}
            {stale && <span>(over 2 h ago)</span>}
          </span>
        )}
      </div>

      {/* Today's focus, under the header. */}
      {board && board.focus.length > 0 && (
        <div className="flex items-center flex-wrap gap-x-6 gap-y-4 px-10 py-4 border-b-2 border-border text-xs">
          <span className="text-text-muted">Focus</span>
          {board.focus.map((f, i) => (
            <span key={i} className="border-2 border-status-active text-status-active px-4">
              {f}
            </span>
          ))}
        </div>
      )}

      {/* Filters: columns on/off, statuses shown. */}
      {board && board.tasks.length > 0 && (
        <div className="flex items-center flex-wrap gap-x-6 gap-y-4 px-10 py-4 border-b-2 border-border text-xs">
          <FilterChip
            on={filters.showLastNext}
            onClick={() => updateFilters({ ...filters, showLastNext: !filters.showLastNext })}
          >
            Last → Next
          </FilterChip>
          <FilterChip
            on={filters.showProgress}
            onClick={() => updateFilters({ ...filters, showProgress: !filters.showProgress })}
          >
            Progress
          </FilterChip>
          <span className="w-2 h-14 bg-border mx-4" aria-hidden="true" />
          {statusCounts(board.tasks).map(({ status, count }) => (
            <FilterChip
              key={status}
              on={!filters.hiddenStatuses.includes(status)}
              tone={statusTone(status)}
              onClick={() => toggleStatus(status)}
            >
              {statusLabel(status)} <PixelText text={String(count)} />
            </FilterChip>
          ))}
          {hiddenCount > 0 && (
            <span className="inline-flex items-center gap-x-4 text-text-muted">
              <PixelText text={String(hiddenCount)} /> hidden
            </span>
          )}
        </div>
      )}

      {!board ? (
        <p className="px-10 py-8 text-sm text-text-muted">
          {board === null ? 'No board yet.' : 'Loading the board…'}
        </p>
      ) : (
        <div className={`overflow-y-auto ${stale ? 'opacity-60' : ''}`}>
          {/* (a) What waits on the user, on top. */}
          {board.waiting.length > 0 && (
            <section className="m-8 border-2 border-status-permission px-8 py-6">
              <h3 className="text-sm text-status-permission">
                <button
                  type="button"
                  aria-expanded={!waitingFolded}
                  onClick={toggleWaiting}
                  title={waitingFolded ? 'Show the list' : 'Fold the list'}
                  className="flex items-center gap-x-6 w-full p-0 bg-transparent border-0 text-inherit cursor-pointer text-left"
                >
                  <span aria-hidden="true">{waitingFolded ? '▸' : '▾'}</span>
                  <span>Waiting on {who} ·</span>
                  <PixelText text={String(board.waiting.length)} />
                </button>
              </h3>
              {!waitingFolded && (
                <ul className="flex flex-col gap-3 mt-4">
                  {board.waiting.map((item, i) => (
                    <li
                      key={i}
                      className="text-sm line-clamp-2 [overflow-wrap:anywhere]"
                      title={item.from ? `${item.text} — ${item.from}` : item.text}
                    >
                      • {shortenPaths(item.text)}
                      {item.from && (
                        <span className="text-text-muted text-xs"> — {item.from}</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {/* (b) The tasks. */}
          <section className="px-8 py-4">
            {tasks.length === 0 ? (
              <p className="px-2 text-sm text-text-muted">
                {board.tasks.length === 0 ? 'No tasks on the board.' : 'Every task is filtered out.'}
              </p>
            ) : (
              // Fixed layout: Status and Progress keep their width, the text columns
              // share the rest and wrap, so the table never runs past the panel.
              <table className="w-full table-fixed border-collapse text-sm">
                <thead>
                  <tr className="text-xs text-text-muted text-left">
                    <th
                      className={`px-4 py-3 font-normal ${filters.showLastNext ? 'w-[32%]' : ''}`}
                    >
                      Task · Owner
                    </th>
                    <th className="px-4 py-3 font-normal w-120">Status</th>
                    {filters.showLastNext && <th className="px-4 py-3 font-normal">Last → Next</th>}
                    {filters.showProgress && (
                      <th className="px-4 py-3 font-normal whitespace-nowrap w-108">Progress</th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {tasks.map((task, i) => (
                    <tr key={i} className="border-t border-border align-top">
                      <td className="px-4 py-4 [overflow-wrap:anywhere]">
                        <div>{task.title}</div>
                        {task.owner && <div className="text-xs text-text-muted">{task.owner}</div>}
                      </td>
                      <td className="px-4 py-4">
                        <span
                          className={`inline-block whitespace-nowrap border-2 px-4 text-xs ${TONE_CLASS[statusTone(task.status)]}`}
                        >
                          {statusLabel(task.status)}
                        </span>
                        {task.eta && (
                          <div className="flex items-center gap-x-6 text-xs text-text-muted mt-2">
                            <span>by</span>
                            <PixelText text={task.eta} />
                          </div>
                        )}
                      </td>
                      {filters.showLastNext && (
                        <td
                          className="px-4 py-4 cursor-pointer [overflow-wrap:anywhere]"
                          title={[task.last, task.next && `→ ${task.next}`]
                            .filter(Boolean)
                            .join('\n')}
                          onClick={() => setOpenRow((row) => (row === i ? null : i))}
                        >
                          {task.last && (
                            <div className={openRow === i ? '' : 'line-clamp-2'}>{task.last}</div>
                          )}
                          {task.next && (
                            <div
                              className={`text-text-muted ${openRow === i ? '' : 'line-clamp-2'}`}
                            >
                              → {task.next}
                            </div>
                          )}
                        </td>
                      )}
                      {filters.showProgress && (
                        <td
                          className="px-4 py-4 whitespace-nowrap"
                          title={
                            task.thbSpent !== null || task.thbApproved !== null
                              ? `Spent ${formatBaht(task.thbSpent)} / approved ${formatBaht(task.thbApproved)} THB`
                              : undefined
                          }
                        >
                          <ProgressBar progress={task.progress} tone={statusTone(task.status)} />
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {/* (c) Ideas set aside: not tasks, so no status, progress or chip; folded by default. */}
          {board.ideas.length > 0 && (
            <section className="m-8 border-2 border-border px-8 py-6 text-text-muted">
              <h3 className="text-sm">
                <button
                  type="button"
                  aria-expanded={ideasOpen}
                  onClick={toggleIdeas}
                  title={ideasOpen ? 'Fold the list' : 'Show the list'}
                  className="flex items-center gap-x-6 w-full p-0 bg-transparent border-0 text-inherit cursor-pointer text-left"
                >
                  <span aria-hidden="true">{ideasOpen ? '▾' : '▸'}</span>
                  <span>Ideas ·</span>
                  <PixelText text={String(board.ideas.length)} />
                </button>
              </h3>
              {ideasOpen && (
                <ul className="flex flex-col gap-4 mt-4">
                  {board.ideas.map((idea, i) => {
                    const href = ideaHref(idea.link);
                    return (
                      <li key={i} className="text-sm [overflow-wrap:anywhere]">
                        <div className="text-text">
                          • {idea.title}
                          {idea.from && <span className="text-xs"> — {idea.from}</span>}
                          {idea.since && <span className="text-xs"> (since {idea.since})</span>}
                        </div>
                        {idea.note && (
                          <div className="text-xs line-clamp-2 pl-10" title={idea.note}>
                            {idea.note}
                          </div>
                        )}
                        {idea.link && (
                          <div className="text-xs pl-10 truncate" title={idea.link}>
                            {href ? (
                              <a
                                href={href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-status-active underline"
                              >
                                {href}
                              </a>
                            ) : (
                              shortenPaths(idea.link)
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}

          {/* (d) Today's timeline. */}
          {board.timeline.length > 0 && (
            <section className="px-10 py-6 border-t-2 border-border">
              <h3 className="text-xs text-text-muted mb-4">Today</h3>
              <ul className="flex flex-col gap-2">
                {board.timeline.map((item, i) => (
                  <li key={i} className={`flex gap-8 text-sm ${timelineClass(item.kind)}`}>
                    <span className="w-48 shrink-0">
                      {item.time ? <PixelText text={item.time} /> : '–'}
                    </span>
                    <span className="flex-1 min-w-0">
                      {item.text}
                      {item.kind === 'overdue' && ' (overdue)'}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
