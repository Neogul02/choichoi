'use client';

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchHiringSource } from '@/app/actions/roster';
import { CalendarGridSkeleton } from '@/components/Skeleton';
import EmptyState from '@/components/EmptyState';
import { copyToClipboard } from '@/components/CopyText';
import { kstToday, monthEndDateStr, ymdToDateStr } from '@/lib/date';
import { showMsg } from '@/lib/toast';
import { computeOpenings, formatOpeningDates, type PopupOpenings } from '@/lib/roster/hiring';
import { buildJobPost, defaultPostOptions } from '@/lib/roster/jobPost';
import { buildPeriodGrid } from '@/lib/roster/periodGrid';
import { formatTimeRange } from '@/lib/workhours';
import { DAY_NAMES, popupTint, popupTintSoft } from './constants';
import JobPostModal from './JobPostModal';

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;

/** 구인 현황 — 어느 팝업의 어느 날 캐셔가 모자라는지 달력·목록으로 보고, 알바 공고를 바로 복사한다 */
export default function HiringPanel({ onOpenRoster }: {
  /** 빈자리를 채우러 그 팝업·그 날짜의 근무표를 연다 */
  onOpenRoster: (popupId: number, date: string) => void;
}) {
  const today = kstToday();
  const query = useQuery({
    queryKey: ['hiring-source', today],
    queryFn: async () => {
      const r = await fetchHiringSource();
      if (!r.success || !r.data) throw new Error(r.error ?? '구인 현황을 불러오지 못했습니다');
      return r.data;
    },
    // 근무 배정 탭에서 사람을 넣고 돌아오면 바로 줄어 있어야 한다
    staleTime: 0,
  });
  const popups = useMemo(() => (query.data ? computeOpenings(query.data, today) : []), [query.data, today]);

  const [monthPick, setMonthPick] = useState<{ y: number; m: number } | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [postTarget, setPostTarget] = useState<PopupOpenings | null>(null);

  if (query.isPending) return <CalendarGridSkeleton />;
  if (!query.data) {
    return <EmptyState title="구인 현황을 불러오지 못했습니다" description={query.error?.message} actionLabel="다시 시도" onAction={() => void query.refetch()} />;
  }
  if (popups.length === 0) {
    return <EmptyState title="진행 중이거나 예정된 팝업이 없습니다" description="설정에서 팝업을 등록하면 비어 있는 근무 자리가 여기에 나타납니다" />;
  }

  // 처음에는 가장 먼저 사람이 모자라는 달을 편다
  const firstOpen = popups.flatMap(p => p.openings.map(o => o.date)).sort()[0] ?? today;
  const month = monthPick ?? { y: Number(firstOpen.slice(0, 4)), m: Number(firstOpen.slice(5, 7)) - 1 };
  const moveMonth = (delta: number) => {
    const n = month.y * 12 + month.m + delta;
    setMonthPick({ y: Math.floor(n / 12), m: n % 12 });
    setSelectedDate(null);
  };
  const totalShort = popups.reduce((sum, p) => sum + p.totalShort, 0);
  const openingsOn = (date: string) =>
    popups.flatMap((p, colorIdx) => p.openings.filter(o => o.date === date).map(o => ({
      ...o, colorIdx, popup: p.popup, shift: p.shifts.find(s => s.id === o.shiftId)!,
    })));

  const copyPost = async (p: PopupOpenings) => {
    const ok = await copyToClipboard(buildJobPost(p, defaultPostOptions(p, today), today));
    showMsg(ok ? `${p.popup.name} 공고를 복사했어요` : '복사에 실패했습니다. 공고 수정에서 직접 선택해 복사해주세요');
  };

  return (
    <div className="flex flex-col gap-3">
      <section className="bg-canvas rounded-2xl p-3 md:p-4 shadow-level-1 border border-hairline">
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <button type="button" aria-label="이전 달" onClick={() => moveMonth(-1)} className="w-11 h-11 md:w-7 md:h-7 rounded-lg bg-canvas-soft border-none cursor-pointer font-bold text-ink-muted hover:bg-canvas-strong transition text-sm">&lt;</button>
          <h3 className="m-0 text-base font-extrabold w-[110px] text-center">{month.y}년 {month.m + 1}월</h3>
          <button type="button" aria-label="다음 달" onClick={() => moveMonth(1)} className="w-11 h-11 md:w-7 md:h-7 rounded-lg bg-canvas-soft border-none cursor-pointer font-bold text-ink-muted hover:bg-canvas-strong transition text-sm">&gt;</button>
          <span className="ml-auto text-[12px] font-bold text-ink-muted tabular-nums">
            {totalShort > 0 ? <>오늘부터 빈자리 <span className="text-amber-700">{totalShort}개</span></> : '빈자리가 없습니다'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-1.5">
          {popups.map((p, i) => (
            <span key={p.popup.id} className="inline-flex items-center gap-1 text-[11px] whitespace-nowrap">
              <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: popupTint(i) }} />
              <span className="font-bold text-ink-secondary">{p.popup.name}</span>
            </span>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1">
          {DAY_NAMES.map((d, i) => (
            <div key={d} className={`text-center text-[11px] font-bold py-1 ${i === 0 ? 'text-red-400' : i === 6 ? 'text-blue-400' : 'text-ink-muted'}`}>{d}</div>
          ))}
          {buildPeriodGrid(ymdToDateStr(month.y, month.m, 1), monthEndDateStr(month.y, month.m)).map((date, i) => {
            if (!date) return <div key={`empty-${i}`} />;
            const items = openingsOn(date);
            const isSelected = date === selectedDate;
            return (
              <button
                key={date}
                type="button"
                disabled={items.length === 0}
                aria-pressed={isSelected}
                aria-label={`${md(date)} ${items.length === 0 ? '빈자리 없음' : items.map(o => `${o.popup.name} ${o.shift.name} ${o.short}명 부족`).join(', ')}`}
                onClick={() => setSelectedDate(isSelected ? null : date)}
                className={`flex flex-col gap-0.5 items-stretch min-w-0 rounded-lg border p-1 md:p-1.5 min-h-[64px] text-left bg-canvas transition ${
                  isSelected ? 'border-primary-700 ring-2 ring-primary-700/20' : 'border-hairline'
                } ${items.length > 0 ? 'cursor-pointer hover:border-primary-400' : 'cursor-default'} ${date < today ? 'opacity-50' : ''}`}
              >
                <span className={`self-start text-[11px] font-bold leading-none mb-0.5 ${
                  date === today ? 'text-white bg-primary-700 rounded-full min-w-[18px] h-[18px] px-1 flex items-center justify-center'
                  : i % 7 === 0 ? 'text-red-400' : i % 7 === 6 ? 'text-blue-400' : 'text-ink-muted'
                }`}>{Number(date.slice(8))}</span>
                {items.map(o => (
                  <span
                    key={o.shiftId}
                    className="text-[11px] md:text-[11px] font-bold rounded px-1 py-0.5 leading-tight break-keep text-ink-secondary"
                    style={{ backgroundColor: popupTintSoft(o.colorIdx) }}
                  >
                    {o.shift.name} {o.short}명
                  </span>
                ))}
              </button>
            );
          })}
        </div>

        {selectedDate && (
          <div className="mt-2 rounded-lg bg-canvas-soft px-3 py-2.5">
            <p className="m-0 mb-1 text-[12px] font-bold text-ink-secondary">{md(selectedDate)}({DAY_NAMES[new Date(`${selectedDate}T00:00:00`).getDay()]}) 구해야 할 자리</p>
            {openingsOn(selectedDate).map(o => (
              <div key={o.shiftId} className="flex items-center gap-2 py-0.5">
                <p className="m-0 flex-1 min-w-0 text-[12px] text-ink-muted tabular-nums">
                  {o.popup.name} · {o.shift.name} <span className="font-bold text-amber-700">{o.short}명 부족</span> (필요 {o.required}명, 배정 {o.assigned}명)
                </p>
                <button
                  type="button"
                  onClick={() => onOpenRoster(o.popup.id, selectedDate)}
                  aria-label={`${o.popup.name} ${o.shift.name} 근무표에서 배정하기`}
                  className="shrink-0 px-3 py-2 md:py-1.5 rounded-lg border border-primary-200 bg-primary-50 text-primary-700 text-[12px] font-bold cursor-pointer hover:bg-primary-100 transition"
                >
                  배정하기
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {popups.map((p, i) => (
        <section key={p.popup.id} aria-label={`${p.popup.name} 구인`} className="bg-canvas rounded-2xl p-3 md:p-4 shadow-level-1 border border-hairline">
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: popupTint(i) }} />
            <h3 className="m-0 text-[14px] font-extrabold">{p.popup.name}</h3>
            <span className="text-[12px] text-ink-muted tabular-nums">{md(p.popup.start_date)}~{md(p.popup.end_date)}</span>
            {p.totalShort > 0 && <span className="text-[12px] font-bold text-amber-700 tabular-nums">빈자리 {p.totalShort}개</span>}
            <div className="ml-auto flex gap-1.5">
              <button type="button" onClick={() => setPostTarget(p)} className="px-3 py-2 md:py-1.5 rounded-lg border border-hairline bg-canvas text-[12px] font-bold text-ink-muted cursor-pointer hover:bg-canvas-soft transition">
                공고 수정
              </button>
              <button type="button" onClick={() => void copyPost(p)} className="px-3 py-2 md:py-1.5 rounded-lg border-none bg-primary-700 text-white text-[12px] font-bold cursor-pointer hover:bg-primary-800 transition">
                공고 복사
              </button>
            </div>
          </div>
          {p.totalShort > 0 ? (
            <ul className="m-0 mt-2.5 p-0 list-none flex flex-col">
              {p.shifts.map(shift => {
                const open = p.openings.filter(o => o.shiftId === shift.id);
                if (open.length === 0) return null;
                return (
                  <li key={shift.id} className="flex flex-col sm:flex-row sm:gap-3 py-2 border-t border-hairline text-[13px]">
                    <span className="shrink-0 sm:w-[170px] font-bold text-ink-secondary">
                      {shift.name} <span className="font-normal text-ink-muted tabular-nums">{formatTimeRange(shift.start_time, shift.end_time)}</span>
                    </span>
                    <span className="text-ink-secondary tabular-nums break-keep">{formatOpeningDates(open)}</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="m-0 mt-2 text-[12px] text-ink-muted break-keep">
              {p.totalRequired > 0
                ? '남은 기간에 필요한 인원이 모두 배정되어 있습니다.'
                : '필요 인원이 아직 없습니다. 근무 배정의 파트 관리에서 파트와 인원을 정하면 빈자리가 나타납니다.'}
            </p>
          )}
        </section>
      ))}

      {postTarget && <JobPostModal target={postTarget} today={today} onClose={() => setPostTarget(null)} />}
    </div>
  );
}
