import {
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';

import { PixelText } from '../components/ui/PixelText.js';
import { BOARD_REFRESH_MS, BOARD_WIDTH_STORAGE_KEY, PROGRESS_BLOCKS } from '../constants.js';
import {
  boardIsStale,
  boardPanelWidth,
  type BoardTone,
  formatBaht,
  statusLabel,
  statusTone,
  subscribeWorkBoard,
  updatedClock,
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
  const who = board?.user ?? 'คุณ';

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
          บอร์ดงานวันนี้{board?.date ? ` · ${board.date}` : ''}
        </span>
        {board && (
          <span
            className={`inline-flex items-center flex-wrap gap-x-6 text-xs ${stale ? 'text-status-permission' : 'text-text-muted'}`}
            title={board.updated}
          >
            {stale && <span>⚠</span>}
            <span>อัปเดตล่าสุด</span>
            {clock ? <PixelText text={clock} /> : <span>–</span>}
            {board.updatedBy && <span>โดย {board.updatedBy}</span>}
            {stale && <span>(เกิน 2 ชม.)</span>}
          </span>
        )}
      </div>

      {!board ? (
        <p className="px-10 py-8 text-sm text-text-muted">
          {board === null ? 'ยังไม่มีบอร์ด' : 'กำลังโหลดบอร์ด…'}
        </p>
      ) : (
        <div className={`overflow-y-auto ${stale ? 'opacity-60' : ''}`}>
          {/* (a) What waits on the user, on top. */}
          {board.waiting.length > 0 && (
            <section className="m-8 border-2 border-status-permission px-8 py-6">
              <h3 className="flex items-center gap-x-6 text-sm text-status-permission mb-4">
                <span>รอ{who}</span>
                <PixelText text={String(board.waiting.length)} />
                <span>เรื่อง</span>
              </h3>
              <ul className="flex flex-col gap-3">
                {board.waiting.map((item, i) => (
                  <li key={i} className="text-sm">
                    • {item.text}
                    {item.from && <span className="text-text-muted text-xs"> — {item.from}</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* (b) The tasks. */}
          <section className="px-8 py-4">
            {board.tasks.length === 0 ? (
              <p className="px-2 text-sm text-text-muted">ไม่มีงานในบอร์ด</p>
            ) : (
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="text-xs text-text-muted text-left">
                    <th className="px-4 py-3 font-normal w-[22%]">งาน · ใคร</th>
                    <th className="px-4 py-3 font-normal">สถานะ</th>
                    <th className="px-4 py-3 font-normal">ล่าสุด → ต่อไป</th>
                    <th className="px-4 py-3 font-normal whitespace-nowrap">ความคืบหน้า</th>
                  </tr>
                </thead>
                <tbody>
                  {board.tasks.map((task, i) => (
                    <tr key={i} className="border-t border-border align-top">
                      <td className="px-4 py-4">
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
                            <span>ถึง</span>
                            <PixelText text={task.eta} />
                          </div>
                        )}
                      </td>
                      <td
                        className="px-4 py-4 cursor-pointer"
                        title={[task.last, task.next && `→ ${task.next}`].filter(Boolean).join('\n')}
                        onClick={() => setOpenRow((row) => (row === i ? null : i))}
                      >
                        {task.last && (
                          <div className={openRow === i ? '' : 'line-clamp-2'}>{task.last}</div>
                        )}
                        {task.next && (
                          <div className={`text-text-muted ${openRow === i ? '' : 'line-clamp-2'}`}>
                            → {task.next}
                          </div>
                        )}
                      </td>
                      <td
                        className="px-4 py-4 whitespace-nowrap"
                        title={
                          task.thbSpent !== null || task.thbApproved !== null
                            ? `ใช้ ${formatBaht(task.thbSpent)} / อนุมัติ ${formatBaht(task.thbApproved)} บาท`
                            : undefined
                        }
                      >
                        <ProgressBar
                          progress={task.progress}
                          tone={statusTone(task.status)}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {/* (c) Today's timeline. */}
          {board.timeline.length > 0 && (
            <section className="px-10 py-6 border-t-2 border-border">
              <h3 className="text-xs text-text-muted mb-4">วันนี้</h3>
              <ul className="flex flex-col gap-2">
                {board.timeline.map((item, i) => (
                  <li key={i} className={`flex gap-8 text-sm ${timelineClass(item.kind)}`}>
                    <span className="w-48 shrink-0">
                      {item.time ? <PixelText text={item.time} /> : '–'}
                    </span>
                    <span className="flex-1 min-w-0">
                      {item.text}
                      {item.kind === 'overdue' && ' (เลยกำหนด)'}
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
