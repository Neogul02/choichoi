'use client';

// 날짜별 매출 프리뷰의 '월별·연도별' 탭 — 첫 판매일부터 지금까지를 한 화면에.
// 숫자 규칙은 달력과 같다(get_day_sales: 수기 정정이 POS를 대체). 묶기는 lib/salesRollup.
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchSalesHistory, type SalesHistory } from '@/app/actions/stats';
import { rollupSales, rollupTotal, type RollupUnit } from '@/lib/salesRollup';
import { formatPrice } from '@/lib/utils';
import { ListSkeleton } from '@/components/Skeleton';

interface Props {
  unit: RollupUnit;
  todayStr: string;
  /** 월 줄을 누르면 그 달 달력으로 — 'YYYY-MM' */
  onOpenMonth: (ym: string) => void;
}

const labelOf = (key: string, unit: RollupUnit) =>
  unit === 'year' ? `${key}년` : `${key.slice(0, 4)}년 ${Number(key.slice(5, 7))}월`;

export default function SalesRollupView({ unit, todayStr, onOpenMonth }: Props) {
  const { data, isPending, isError } = useQuery<SalesHistory | null>({
    queryKey: ['sales-history'],
    queryFn: async () => {
      const res = await fetchSalesHistory();
      if (!res.success) throw new Error(res.error || '매출 기록 조회 실패');
      return res.data ?? null;
    },
    staleTime: 5 * 60_000,
  });

  const rows = useMemo(() => {
    if (!data) return [];
    const fees = new Map(data.fees.map(f => [f.id, f.fee] as const));
    return rollupSales(data.days, data.popupDays, fees, unit);
  }, [data, unit]);
  const total = useMemo(() => rollupTotal(rows), [rows]);
  const max = rows.reduce((m, r) => Math.max(m, r.revenue), 0);
  const currentKey = unit === 'month' ? todayStr.slice(0, 7) : todayStr.slice(0, 4);
  const first = rows[0]?.key;
  const last = rows[rows.length - 1]?.key;

  if (isPending) return <div className="py-2"><ListSkeleton rows={6} label="전체 매출 불러오는 중" /></div>;
  if (isError || !data) return <div className="py-10 text-center text-rose-600 text-sm">매출 기록을 불러오지 못했습니다. 새로고침해 주세요.</div>;
  if (rows.length === 0) return <div className="py-10 text-center text-ink-faint text-sm">아직 매출 기록이 없습니다.</div>;

  return (
    <div className="flex flex-col gap-3">
      {/* 전체 누적 — 이 탭에서 가장 먼저 읽는 숫자 */}
      <div className="rounded-xl border border-primary-700 bg-primary-50 px-4 py-3">
        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-ink-muted">
              전체 매출 · {first && last ? `${labelOf(first, unit)} ~ ${labelOf(last, unit)}` : ''}
            </div>
            <div className="mt-0.5 text-[24px] md:text-[26px] font-black leading-tight text-primary-700 tabular-nums">₩{formatPrice(total.revenue)}</div>
          </div>
          <div className="shrink-0 text-right text-[11px] text-ink-muted tabular-nums leading-relaxed">
            <div>{total.orders.toLocaleString('ko-KR')}건 · 영업 {total.days}일</div>
            <div>정산 예상 <b className="text-ink">₩{formatPrice(total.settlement)}</b></div>
          </div>
        </div>
      </div>

      {/* 기간별 — 최근 것이 위. 막대는 가장 많이 판 기간 대비 */}
      <div className="rounded-xl border border-hairline bg-canvas overflow-hidden">
        {[...rows].reverse().map(r => {
          const isCurrent = r.key === currentKey;
          const clickable = unit === 'month';
          const Tag = clickable ? 'button' : 'div';
          return (
            <Tag
              key={r.key}
              type={clickable ? 'button' : undefined}
              onClick={clickable ? () => onOpenMonth(r.key) : undefined}
              title={clickable ? '이 달 달력 보기' : undefined}
              className={`block w-full text-left border-0 border-b border-hairline last:border-b-0 px-3 py-2.5 bg-canvas ${clickable ? 'cursor-pointer hover:bg-canvas-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-700' : ''}`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className={`text-[13px] font-bold ${isCurrent ? 'text-primary-700' : 'text-ink'}`}>
                  {labelOf(r.key, unit)}{isCurrent && <span className="ml-1 text-[10px] font-semibold">진행 중</span>}
                </span>
                <span className="text-[14px] font-extrabold text-primary-700 tabular-nums whitespace-nowrap">₩{formatPrice(r.revenue)}</span>
              </div>
              <div className="mt-1.5 h-[6px] rounded-full bg-canvas-soft overflow-hidden">
                <div className="h-full rounded-full bg-primary-700" style={{ width: `${max > 0 ? Math.max(2, (r.revenue / max) * 100) : 0}%`, opacity: isCurrent ? 0.55 : 1 }} />
              </div>
              <div className="mt-1 flex flex-wrap justify-between gap-x-2 text-[10px] text-ink-faint tabular-nums">
                <span>{r.orders.toLocaleString('ko-KR')}건 · 영업 {r.days}일 · 팝업 {r.popups}곳</span>
                <span>정산 <b className="font-bold text-ink-secondary">₩{formatPrice(r.settlement)}</b>{r.noFeeRevenue > 0 && ` (수수료 미설정 ₩${formatPrice(r.noFeeRevenue)} 제외)`}</span>
              </div>
            </Tag>
          );
        })}
      </div>
      <p className="m-0 text-[10px] leading-relaxed text-ink-faint">
        매출·건수는 달력과 같은 기준(수동 정정 반영)입니다. 정산 예상은 팝업별 매출에서 각 팝업 수수료를 뺀 금액이며, 수수료를 정하지 않은 팝업·팝업 미지정 매출은 빠집니다.
      </p>
    </div>
  );
}
