'use client';

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchDailySalesByPeriod } from '@/app/actions/stats';
import { getKSTDateBounds } from '@/lib/date';
import { summarizeLabor, WEEKLY_HOLIDAY_MIN_HOURS } from '@/lib/laborSummary';
import type { RosterAssignment, RosterShift, StaffProfile } from '@/types/database';

interface Props {
  assignments: RosterAssignment[];
  shifts: RosterShift[];
  staffList: StaffProfile[];
  from: string;
  to: string;
  /** 매출을 가져올 팝업 — null이면 전체 매출(주방·전체 보기) */
  salesPopupId: number | null;
}

const won = (n: number) => `${Math.round(n).toLocaleString('ko-KR')}원`;
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;

/** 근무 배정 위 요약 — 보이는 기간의 예상 인건비·매출 대비·주휴 후보·시급 미입력 */
export default function LaborSummaryCard({ assignments, shifts, staffList, from, to, salesPopupId }: Props) {
  const [open, setOpen] = useState(false);

  const { data: sales } = useQuery({
    queryKey: ['laborSales', from, to, salesPopupId],
    queryFn: async () => {
      const r = await fetchDailySalesByPeriod(getKSTDateBounds(from).start, getKSTDateBounds(to).end, salesPopupId != null ? String(salesPopupId) : null);
      return r.success && r.data ? r.data.reduce((s, d) => s + d.revenue, 0) : null;
    },
    staleTime: 5 * 60_000,
  });

  const summary = useMemo(() => {
    const shiftById = new Map(shifts.map(s => [s.id, s]));
    const rows = assignments
      .filter(a => a.work_date >= from && a.work_date <= to)
      .map(a => ({ ...a, shift: shiftById.get(a.shift_id) ?? null }));
    return summarizeLabor(rows, staffList.map(s => ({ id: s.id, name: s.name, hourly_rate: s.hourly_rate ?? null })), sales ?? null);
  }, [assignments, shifts, staffList, from, to, sales]);

  if (summary.paidHours === 0) return null;

  const over15 = new Set(summary.weeklyOver15.map(w => w.staffId)).size;
  const hasDetails = summary.weeklyOver15.length > 0 || summary.missingRate.length > 0;

  return (
    <div className="mt-2 mb-2 rounded-lg border border-hairline bg-canvas-soft px-3 py-2">
      <button
        type="button" onClick={() => hasDetails && setOpen(o => !o)} aria-expanded={open}
        className={`w-full flex flex-wrap items-baseline gap-x-4 gap-y-1 bg-transparent border-none p-0 text-left ${hasDetails ? 'cursor-pointer' : 'cursor-default'}`}
      >
        <span className="text-[11px] text-ink-muted">예상 인건비 <b className="text-[14px] text-ink tabular-nums">{won(summary.cost)}</b></span>
        <span className="text-[11px] text-ink-muted tabular-nums">{summary.paidHours}시간</span>
        {summary.ratio != null && (
          <span className="text-[11px] text-ink-muted">매출 대비 <b className={`tabular-nums ${summary.ratio > 0.3 ? 'text-rose-600' : 'text-primary-700'}`}>{(summary.ratio * 100).toFixed(1)}%</b></span>
        )}
        {over15 > 0 && <span className="text-[11px] text-ink-muted">주 {WEEKLY_HOLIDAY_MIN_HOURS}시간+ <b className="text-ink">{over15}명</b></span>}
        {summary.missingRate.length > 0 && <span className="text-[11px] font-bold text-amber-700">시급 미입력 {summary.missingRate.length}명</span>}
        {hasDetails && <span className="ml-auto text-[10px] text-ink-faint">{open ? '접기' : '자세히'}</span>}
      </button>
      {open && (
        <div className="mt-2 pt-2 border-t border-hairline flex flex-col gap-1.5 text-[11px] text-ink-muted">
          {summary.weeklyOver15.length > 0 && (
            <p className="m-0">
              <span className="font-bold text-ink">주휴수당 대상 후보</span> (한 주 유급 {WEEKLY_HOLIDAY_MIN_HOURS}시간 이상):{' '}
              {summary.weeklyOver15.map(w => `${w.name} ${md(w.weekStart)}주 ${w.hours}h`).join(', ')}
            </p>
          )}
          {summary.missingRate.length > 0 && (
            <p className="m-0">
              <span className="font-bold text-amber-700">시급 미입력</span> (인건비에서 빠짐): {summary.missingRate.map(m => m.name).join(', ')}
            </p>
          )}
        </div>
      )}
      <p className="m-0 mt-1 text-[10px] text-ink-faint">
        보이는 기간 기준 · 기본급만(수당·공제 제외){sales == null ? '' : ' · 매출은 POS 주문 합계'}
      </p>
    </div>
  );
}
