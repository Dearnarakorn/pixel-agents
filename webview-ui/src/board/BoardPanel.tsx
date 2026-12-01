import { useEffect, useState, useSyncExternalStore } from 'react';

import { PixelText } from '../components/ui/PixelText.js';
import { BOARD_REFRESH_MS } from '../constants.js';
import {
  boardIsStale,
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

  return (
    <div
      role="region"
      aria-label="Today's work board"
      className="absolute top-8 left-64 z-10 w-640 max-w-[calc(100vw-80px)] max-h-[80vh] flex flex-col bg-bg border-2 border-border shadow-pixel text-text"
    >
      <div className="flex items-center gap-8 px-10 py-6 border-b-2 border-border">
        <span className="flex-1 text-sm">
          บอร์ดงานวันนี้{board?.date ? ` · ${board.date}` : ''}
        </span>
        {board && (
          <span
            className={`text-xs ${stale ? 'text-status-permission' : 'text-text-muted'}`}
            title={board.updated}
          >
            {stale ? '⚠ ' : ''}อัปเดตล่าสุด {clock ? <PixelText text={clock} /> : '–'}
            {board.updatedBy ? ` โดย ${board.updatedBy}` : ''}
            {stale ? ' (เกิน 2 ชม.)' : ''}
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
              <h3 className="text-sm text-status-permission mb-4">
                รอ{who} <PixelText text={String(board.waiting.length)} /> เรื่อง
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
                    <th className="px-4 py-3 font-normal">งาน · ใคร</th>
                    <th className="px-4 py-3 font-normal">สถานะ</th>
                    <th className="px-4 py-3 font-normal">ล่าสุด → ต่อไป</th>
                    <th className="px-4 py-3 font-normal text-right">ใช้ / อนุมัติ (บาท)</th>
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
                          <div className="text-xs text-text-muted mt-2">
                            ถึง <PixelText text={task.eta} />
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-4">
                        {task.last && <div>{task.last}</div>}
                        {task.next && <div className="text-text-muted">→ {task.next}</div>}
                      </td>
                      <td className="px-4 py-4 text-right whitespace-nowrap">
                        <PixelText text={formatBaht(task.thbSpent)} /> /{' '}
                        <PixelText text={formatBaht(task.thbApproved)} />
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
