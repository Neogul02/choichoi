'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { togglePopupEventActive } from '@/app/actions/schedule';
import { decideShiftRequest } from '@/app/actions/shiftRequests';
import { showMsg } from '@/lib/toast';
import type { AdminTodo } from '@/lib/adminTodo';

/** 통계 맨 위 '오늘 할 일' — 줄을 누르면 바로 그 화면으로, 꺼진 팝업은 여기서 켠다 */
export default function AdminTodoCard({ todos }: { todos: AdminTodo[] }) {
  const router = useRouter();
  const [turningOn, setTurningOn] = useState<number | null>(null);
  const [turnedOn, setTurnedOn] = useState<ReadonlySet<number>>(new Set());
  const [deciding, setDeciding] = useState<number | null>(null);
  const [decided, setDecided] = useState<ReadonlySet<number>>(new Set());
  const shown = todos.filter(t => t.kind === 'popup-off' ? !turnedOn.has(t.popupId) : t.kind !== 'shift-request' || !decided.has(t.requestId));

  const decide = async (requestId: number, approve: boolean) => {
    setDeciding(requestId);
    const r = await decideShiftRequest(requestId, approve);
    setDeciding(null);
    if (!r.success) { showMsg(r.error ?? '처리하지 못했어요'); return; }
    setDecided(prev => new Set(prev).add(requestId));
    showMsg(approve ? '승인했어요. 근무표에 반영했어요' : '거절했어요. 근무표는 그대로예요');
    router.refresh();
  };

  const turnOn = async (popupId: number) => {
    setTurningOn(popupId);
    const r = await togglePopupEventActive(popupId, true);
    setTurningOn(null);
    if (!r.success) { showMsg(`오류: ${r.error}`); return; }
    setTurnedOn(prev => new Set(prev).add(popupId));
    showMsg('팝업을 켰어요. POS와 근무 배정에서 고를 수 있어요');
    router.refresh();
  };

  if (shown.length === 0) {
    return <p className="m-0 mb-3 md:mb-4 px-1 text-[13px] text-ink-muted">오늘 할 일이 없어요</p>;
  }

  return (
    <section aria-label="오늘 할 일" className="mb-3 md:mb-4 bg-canvas rounded-xl shadow-level-1 border border-hairline overflow-hidden">
      <h2 className="m-0 px-4 pt-3 pb-1.5 text-[15px] font-bold text-ink">
        오늘 할 일 <span className="text-primary-700 tabular-nums">{shown.length}</span>
      </h2>
      <ul className="m-0 p-0 list-none lg:grid lg:grid-cols-2">
        {shown.map(t => (
          <li key={t.kind === 'popup-off' ? `off-${t.popupId}` : t.kind === 'shift-request' ? `req-${t.requestId}` : t.key} className="flex items-center border-t border-hairline">
            <Link
              href={t.href}
              prefetch={false}
              className="flex min-w-0 flex-1 items-center gap-3 self-stretch min-h-[56px] px-4 py-2 no-underline transition-colors hover:bg-canvas-soft active:bg-canvas-strong focus-visible:outline-2 focus-visible:outline-primary-700 focus-visible:-outline-offset-2"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-semibold text-ink break-keep">{t.title}</span>
                <span className="block text-[12px] text-ink-muted break-keep tabular-nums">{t.sub}</span>
              </span>
              {t.kind !== 'popup-off' && t.kind !== 'shift-request' && (
                <svg width="8" height="13" viewBox="0 0 8 13" fill="none" aria-hidden className="shrink-0 text-ink-faint">
                  <path d="M1.5 1.5 6.5 6.5l-5 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
            </Link>
            {t.kind === 'popup-off' && (
              <button
                type="button"
                onClick={() => turnOn(t.popupId)}
                disabled={turningOn != null}
                className="shrink-0 mr-4 h-11 md:h-9 px-4 rounded-lg border-none bg-primary-700 text-white text-[13px] font-bold cursor-pointer transition hover:bg-primary-800 disabled:opacity-50"
              >
                {turningOn === t.popupId ? '켜는 중' : '켜기'}
              </button>
            )}
            {t.kind === 'shift-request' && (
              <div className="flex shrink-0 gap-1.5 mr-4">
                {([[false, '거절'], [true, '승인']] as const).map(([approve, label]) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => decide(t.requestId, approve)}
                    disabled={deciding != null}
                    className={`h-11 md:h-9 px-3.5 rounded-lg border text-[13px] font-bold cursor-pointer transition disabled:opacity-50 ${approve ? 'border-primary-700 bg-primary-700 text-white hover:bg-primary-800' : 'border-hairline bg-canvas text-ink-secondary hover:bg-canvas-soft'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
