'use client';

import { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, LabelList,
  LineChart, Line, Legend, ComposedChart, Area, PieChart, Pie, ReferenceLine,
} from 'recharts';
import { formatRevenueTick, formatDateLabel, formatPrice } from '@/lib/utils';
import { buildDayHourMatrix, DAY_COLORS, DAYS, WEEKDAY_ORDER, weekendAccentColor, getDayOfWeekLabel } from '@/app/(admin)/stats/_lib/dayofweek';
import { HOURS, buildHourlyDataWithDaily, mergeManualHourlyData } from '@/app/(admin)/stats/_lib/hourly';
import { CHART_GRID_STROKE, CHART_TICK_STYLE, CHART_VALUE_LABEL_STYLE, CHART_ACCENT_PRIMARY, CHART_ACCENT_PRIMARY_SOFT, CHART_ACCENT_GOLD } from '@/app/(admin)/stats/_lib/chartTheme';
import { getPopupPeriod } from '@/lib/popupPeriod';
import ChartTooltipCard from './ChartTooltipCard';
import PopupProfitCard from './PopupProfitCard';
import PopupPicker from './PopupPicker';
import type { DayLabel } from '@/app/(admin)/stats/_lib/dayofweek';
import type { MenuSalesItem, DailySalesItem, ManualHourlyEntry, ManualDailyHourlyEntry } from '@/types/api';
import type { PopupEvent } from '@/types/database';
import { DEFAULT_REPORT_CHARTS, isReportChartAvailable } from '@/components/PopupReportDocument';
import type { PopupReportData, ReportSection } from '@/components/PopupReportDocument';
import { Skeleton } from '@/components/Skeleton';

const PopupManualEntryModal = dynamic(() => import('./PopupManualEntryModal'), { ssr: false });
const PopupDaySheet = dynamic(() => import('./PopupDaySheet'), { ssr: false });
const SalesSheetPasteModal = dynamic(() => import('./SalesSheetPasteModal'), { ssr: false });
const PopupReportModal = dynamic(() => import('./PopupReportModal'), { ssr: false });

type Metric = 'revenue' | 'orderCount';

interface DailyTooltipProps {
  active?: boolean;
  payload?: Array<{ value: number; payload: DailySalesItem & { dateLabel: string } }>;
  label?: string;
}

function DailyTooltip({ active, payload, label }: DailyTooltipProps) {
  if (!active || !payload?.length) return null;
  return (
    <ChartTooltipCard>
      <p className="font-bold mb-1 text-ink-secondary">{label}</p>
      <p className="text-primary-700">₩{payload[0].value.toLocaleString('ko-KR')}</p>
      <p className="text-ink-muted m-0">주문 {payload[0].payload.orderCount}건</p>
    </ChartTooltipCard>
  );
}


interface MenuTooltipProps {
  active?: boolean;
  payload?: Array<{ value: number; payload: MenuSalesItem }>;
}

function MenuTooltip({ active, payload }: MenuTooltipProps) {
  if (!active || !payload?.length) return null;
  return (
    <ChartTooltipCard>
      <p className="font-bold mb-1 text-ink-secondary">{payload[0].payload.name}</p>
      <p className="text-ink-muted">판매량: {payload[0].value}개</p>
      <p className="text-primary-700 m-0">매출: ₩{payload[0].payload.totalRevenue.toLocaleString('ko-KR')}</p>
    </ChartTooltipCard>
  );
}

function StatTile({ label, value, sub, accent }: { label: string; value: string; sub?: string; accent?: boolean }) {
  return (
    <div className="bg-canvas rounded-xl p-2.5 md:p-3 border border-hairline text-center min-w-0">
      <div className="text-[11px] text-ink-muted font-medium mb-0.5 break-keep">{label}</div>
      {/* 금액은 절대 쪼개지지 않게 — 좁은 칸에서는 글자 크기를 줄여 한 줄로 유지 */}
      <div className={`text-[12px] md:text-[13px] font-extrabold tabular-nums whitespace-nowrap overflow-hidden text-ellipsis ${accent ? 'text-primary-700' : 'text-ink-secondary'}`}>{value}</div>
      {sub && <div className="text-[11px] text-ink-faint mt-0.5 break-keep">{sub}</div>}
    </div>
  );
}

function ChartCard({ title, children, right, className = '' }: { title: string; children: React.ReactNode; right?: React.ReactNode; className?: string }) {
  return (
    <div className={`bg-canvas rounded-xl p-3 border border-hairline min-w-0 ${className}`}>
      <div className="flex items-center justify-between gap-2 mb-3">
        <h4 className="m-0 text-sm font-bold text-ink-secondary min-w-0 break-keep">{title}</h4>
        {right && <div className="shrink-0">{right}</div>}
      </div>
      {children}
    </div>
  );
}

interface Props {
  popupEvents: PopupEvent[];
  selectedPopupId: number | null;
  popupMenuBreakdown: MenuSalesItem[];
  popupDailySales: DailySalesItem[];
  popupRawOrders: Array<{ created_at: string; total_price: number }>;
  manualHourlyEntries: ManualHourlyEntry[];
  /** 하루 단위 시간대 수기 입력 — 있는 날은 그날 POS 시간대 대신 쓴다 */
  manualDailyHourly: ManualDailyHourlyEntry[];
  isLoading: boolean;
  onSelectPopup: (id: number | null) => void;
  onRefresh: () => void;
}

export default function PopupStatsSection({
  popupEvents, selectedPopupId, popupMenuBreakdown, popupDailySales, popupRawOrders, manualHourlyEntries, manualDailyHourly, isLoading, onSelectPopup, onRefresh,
}: Props) {
  const selectedPopup = popupEvents.find((p) => p.id === selectedPopupId) ?? null;
  const [metric, setMetric] = useState<Metric>('revenue');
  const [showManualEntry, setShowManualEntry] = useState(false);
  const [showSheetPaste, setShowSheetPaste] = useState(false);
  // 일별 매출 막대를 눌러 연 하루 상세 날짜
  const [detailDate, setDetailDate] = useState<string | null>(null);
  const [showReportModal, setShowReportModal] = useState(false);

  const popupTotalRevenue = useMemo(() => popupDailySales.reduce((s, d) => s + d.revenue, 0), [popupDailySales]);
  const popupTotalOrders = useMemo(() => popupDailySales.reduce((s, d) => s + d.orderCount, 0), [popupDailySales]);

  // 운영 기간 지표 — 총 일수, 현재까지 경과한 운영 일수, 진행 상태 (팝업 선택기·비교 대시보드와 공유 로직)
  const period = useMemo(() => (selectedPopup ? getPopupPeriod(selectedPopup) : null), [selectedPopup]);

  const derived = useMemo(() => {
    const elapsed = period?.elapsedDays ?? 0;
    const salesDays = popupDailySales.filter((d) => d.revenue > 0).length;
    const avgOrderValue = popupTotalOrders > 0 ? Math.round(popupTotalRevenue / popupTotalOrders) : 0;
    const avgDailyRevenue = elapsed > 0 ? Math.round(popupTotalRevenue / elapsed) : 0;
    const avgDailyOrders = elapsed > 0 ? popupTotalOrders / elapsed : 0;
    const daysWithSales = popupDailySales.filter((d) => d.revenue > 0);
    const bestDay = daysWithSales.reduce<DailySalesItem | null>((best, d) => (!best || d.revenue > best.revenue ? d : best), null);
    const worstDay = daysWithSales.reduce<DailySalesItem | null>((worst, d) => (!worst || d.revenue < worst.revenue ? d : worst), null);
    const projectedTotal =
      period?.status === '진행중' && elapsed > 0 ? avgDailyRevenue * period.totalDays : null;
    return { salesDays, avgOrderValue, avgDailyRevenue, avgDailyOrders, bestDay, worstDay, projectedTotal };
  }, [period, popupDailySales, popupTotalRevenue, popupTotalOrders]);

  const dailyChartData = useMemo(
    () => popupDailySales.map((d) => ({ ...d, dateLabel: formatDateLabel(d.date), day: getDayOfWeekLabel(d.date) })),
    [popupDailySales]
  );

  // 누적 매출 + 일별 매출 + 평균 페이스(일평균 × 경과일) — 페이스 대비 위/아래로 변동이 읽히도록
  const cumulativeData = useMemo(() => {
    const total = popupDailySales.reduce((s, d) => s + d.revenue, 0);
    const avg = popupDailySales.length > 0 ? total / popupDailySales.length : 0;
    const cumulativeRevenues = popupDailySales.reduce<number[]>((acc, d, i) => {
      acc.push((acc[i - 1] ?? 0) + d.revenue);
      return acc;
    }, []);
    return popupDailySales.map((d, i) => {
      return {
        dateLabel: formatDateLabel(d.date),
        day: getDayOfWeekLabel(d.date),
        cumulative: cumulativeRevenues[i],
        daily: d.revenue,
        pace: Math.round(avg * (i + 1)),
      };
    });
  }, [popupDailySales]);

  const aovTrendData = useMemo(
    () =>
      popupDailySales
        .filter((d) => d.orderCount > 0)
        .map((d) => ({ dateLabel: formatDateLabel(d.date), day: getDayOfWeekLabel(d.date), aov: Math.round(d.revenue / d.orderCount) })),
    [popupDailySales]
  );

  // 요일별 평균 매출 — 같은 요일이 여러 번이면 평균으로 집계, 월요일부터 표시
  const dayOfWeekData = useMemo(() => {
    const agg: Record<string, { total: number; count: number }> = {};
    for (const d of popupDailySales) {
      const label = getDayOfWeekLabel(d.date);
      if (!agg[label]) agg[label] = { total: 0, count: 0 };
      agg[label].total += d.revenue;
      agg[label].count += 1;
    }
    return WEEKDAY_ORDER.filter((day) => agg[day]?.count).map((day) => ({
      day,
      avgRevenue: Math.round(agg[day].total / agg[day].count),
      dayCount: agg[day].count,
    }));
  }, [popupDailySales]);

  const hourlyData = useMemo(
    () => mergeManualHourlyData(buildHourlyDataWithDaily(popupRawOrders, manualDailyHourly), manualHourlyEntries.map((e) => ({ hour: e.hour, totalRevenue: e.totalRevenue, totalOrders: e.totalOrders }))),
    [popupRawOrders, manualDailyHourly, manualHourlyEntries]
  );
  const hasHourlyData = useMemo(() => hourlyData.some((h) => h.orderCount > 0 || h.revenue > 0), [hourlyData]);

  const menuShareData = useMemo(
    () => popupMenuBreakdown.filter((m) => m.totalRevenue > 0),
    [popupMenuBreakdown]
  );
  const menuShareTotal = useMemo(() => menuShareData.reduce((s, m) => s + m.totalRevenue, 0), [menuShareData]);

  const popupMenuChartHeight = useMemo(() => Math.max(180, popupMenuBreakdown.length * 38), [popupMenuBreakdown.length]);

  // 시간대별 차트는 09~21시 13칸이 고정이라 대부분이 빈 막대다 — 실제 판매가 있는 구간만 잘라
  // 막대를 넓혀 모바일에서도 읽히게 한다. (판매가 전혀 없으면 hasHourlyData가 차트 자체를 가린다)
  const hourlyChartData = useMemo(() => {
    const first = hourlyData.findIndex((h) => h.revenue > 0 || h.orderCount > 0);
    if (first === -1) return hourlyData;
    let last = first;
    hourlyData.forEach((h, i) => { if (h.revenue > 0 || h.orderCount > 0) last = i; });
    return hourlyData.slice(first, last + 1);
  }, [hourlyData]);

  // 막대 위 값 라벨은 슬롯 폭(차트 폭 ÷ 막대 개수)보다 넓어지면 서로 겹쳐 읽을 수 없다.
  // 모바일 차트 내부 폭(약 250px) ÷ 라벨 폭(약 36px) ≈ 7 — 8개를 넘으면 끄고 툴팁으로만 값을 보여준다.
  const MAX_BARS_WITH_LABEL = 8;
  const showDailyLabels = dailyChartData.length <= MAX_BARS_WITH_LABEL;
  const showHourlyLabels = hourlyChartData.length <= MAX_BARS_WITH_LABEL;

  const { matrix, activeDays } = useMemo(() => buildDayHourMatrix(popupRawOrders), [popupRawOrders]);

  const reportData: PopupReportData | null = useMemo(() => {
    if (!selectedPopup || !period) return null;
    const toRow = (d: DailySalesItem | null) =>
      d ? { date: d.date, dateLabel: formatDateLabel(d.date), day: getDayOfWeekLabel(d.date), revenue: d.revenue, orderCount: d.orderCount } : null;
    const base: PopupReportData = {
      popupName: selectedPopup.name,
      startDate: selectedPopup.start_date,
      endDate: selectedPopup.end_date,
      status: period.status,
      totalDays: period.totalDays,
      elapsedDays: period.elapsedDays,
      remainingDays: period.remainingDays,
      totalRevenue: popupTotalRevenue,
      totalOrders: popupTotalOrders,
      avgOrderValue: derived.avgOrderValue,
      avgDailyRevenue: derived.avgDailyRevenue,
      avgDailyOrders: derived.avgDailyOrders,
      salesDays: derived.salesDays,
      bestDay: toRow(derived.bestDay),
      worstDay: toRow(derived.worstDay),
      projectedTotal: derived.projectedTotal,
      dailySales: dailyChartData.map((d) => ({ date: d.date, dateLabel: d.dateLabel, day: d.day, revenue: d.revenue, orderCount: d.orderCount })),
      dayOfWeek: dayOfWeekData,
      hourly: hourlyData,
      dayHour: WEEKDAY_ORDER.filter((day) => activeDays.includes(day)).map((day) => ({
        day,
        cells: HOURS.map((h) => ({ hour: h, revenue: matrix[day][h].revenue, orderCount: matrix[day][h].orderCount })),
      })),
      menuBreakdown: [...popupMenuBreakdown].sort((a, b) => b.totalRevenue - a.totalRevenue),
      generatedAt: new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'long', timeStyle: 'short' }),
      layout: 'compact',
      showInsights: true,
      sections: [],
    };
    // 데이터가 있는 블록만 기본 구성에 넣는다 — 빈 차트가 편집 목록에 떠 있으면 헷갈린다
    return {
      ...base,
      sections: DEFAULT_REPORT_CHARTS
        .filter((type) => isReportChartAvailable(type, base))
        .map((type) => ({ id: `chart-${type}`, kind: 'chart', chartType: type }) satisfies ReportSection),
    };
  }, [selectedPopup, period, popupTotalRevenue, popupTotalOrders, derived, dailyChartData, dayOfWeekData, hourlyData, popupMenuBreakdown, matrix, activeDays]);

  const dayHourRows = useMemo(
    () =>
      HOURS.map((h) => {
        const row: Record<string, number | string> = { label: `${String(h).padStart(2, '0')}시` };
        activeDays.forEach((day) => { row[day] = matrix[day][h][metric]; });
        return row;
      }),
    [matrix, activeDays, metric]
  );

  return (
    <div className="bg-[#f4f7f5] rounded-xl p-4">
      <h3 className="m-0 mb-3 text-lg font-bold">팝업별 매출 분석</h3>
      {popupEvents.length === 0 ? (
        <p className="m-0 text-ink-faint text-sm">등록된 팝업이 없습니다. 일정 탭에서 팝업을 먼저 생성하세요.</p>
      ) : (
        <>
          <PopupPicker popupEvents={popupEvents} selectedPopupId={selectedPopupId} onSelectPopup={onSelectPopup} />

          {selectedPopup && period && (
            isLoading ? (
              <div role="status" aria-label="팝업 통계 불러오는 중" className="space-y-3 py-2"><div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-16" />)}</div><Skeleton className="h-48" /></div>
            ) : (
              <>
                {/* 운영 기간 진행률 */}
                <div className="bg-canvas rounded-xl p-3 border border-hairline mb-3">
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mb-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <h4 className="m-0 text-sm font-bold text-ink-secondary whitespace-nowrap">운영 진행률</h4>
                      <span className={`text-[11px] font-bold px-1.5 py-0.5 rounded-full border shrink-0 whitespace-nowrap ${
                        period.status === '진행중'
                          ? 'bg-primary-700/10 text-primary-700 border-primary-700/30'
                          : period.status === '종료'
                            ? 'bg-canvas-soft text-ink-muted border-hairline'
                            : 'bg-sky-50 text-sky-600 border-sky-200'
                      }`}>
                        {period.status}
                      </span>
                    </div>
                    <span className="text-[11px] text-ink-muted font-medium whitespace-nowrap tabular-nums">
                      {selectedPopup.start_date} ~ {selectedPopup.end_date}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[#e8efeb] overflow-hidden mb-1.5">
                    <div
                      className="h-full rounded-full bg-primary-700 transition-all"
                      style={{ width: `${Math.round((period.elapsedDays / period.totalDays) * 100)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-ink-muted">
                    <span className="whitespace-nowrap">현재 운영 <b className="text-ink-secondary">{period.elapsedDays}일</b> / 총 {period.totalDays}일</span>
                    <span className="whitespace-nowrap">{period.status === '종료' ? '운영 종료' : `잔여 ${period.remainingDays}일`}</span>
                  </div>
                </div>

                <div className="flex justify-end gap-2 mb-3">
                  <button
                    onClick={() => setShowSheetPaste(true)}
                    title="엑셀 매출 정산표를 복사해 붙여넣으면 날짜별 매출·건수를 한 번에 반영합니다"
                    className="shrink-0 whitespace-nowrap px-3 py-1.5 rounded-lg text-[12px] font-bold bg-canvas text-ink-secondary border border-hairline cursor-pointer hover:bg-canvas-soft transition"
                  >
                    정산표 붙여넣기
                  </button>
                  <button
                    onClick={() => setShowReportModal(true)}
                    className="shrink-0 whitespace-nowrap px-3 py-1.5 rounded-lg text-[12px] font-bold bg-primary-700 text-white border-none cursor-pointer hover:bg-primary-800 transition"
                  >
                    PDF 보고서 생성
                  </button>
                </div>

                {period.status !== '예정' && <PopupProfitCard popup={selectedPopup} dailySales={popupDailySales} />}

                {/* 핵심 지표 — 6칸을 한 그리드로 두어 모바일 2열에서 빈칸 없이 채운다 (sm 이상은 3열 2줄로 동일) */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mb-2">
                  <StatTile label="총 매출" value={`₩${formatPrice(popupTotalRevenue)}`} accent />
                  <StatTile label="총 주문" value={`${popupTotalOrders}건`} />
                  <StatTile label="평균 객단가" value={derived.avgOrderValue > 0 ? `₩${formatPrice(derived.avgOrderValue)}` : '-'} />
                  <StatTile
                    label="운영일수 평균 매출"
                    value={derived.avgDailyRevenue > 0 ? `₩${formatPrice(derived.avgDailyRevenue)}` : '-'}
                    sub={period.elapsedDays > 0 ? `운영 ${period.elapsedDays}일 기준` : undefined}
                    accent
                  />
                  <StatTile
                    label="일평균 주문"
                    value={derived.avgDailyOrders > 0 ? `${derived.avgDailyOrders.toFixed(1)}건` : '-'}
                  />
                  <StatTile label="판매 발생일" value={`${derived.salesDays}일`} sub={period.elapsedDays > 0 ? `운영 ${period.elapsedDays}일 중` : undefined} />
                </div>
                <div className={`grid grid-cols-2 gap-2 mb-4 ${derived.projectedTotal != null ? 'sm:grid-cols-3' : ''}`}>
                  <StatTile
                    label="최고 매출일"
                    value={derived.bestDay ? `₩${formatPrice(derived.bestDay.revenue)}` : '-'}
                    sub={derived.bestDay ? formatDateLabel(derived.bestDay.date) : undefined}
                  />
                  <StatTile
                    label="최저 매출일"
                    value={derived.worstDay ? `₩${formatPrice(derived.worstDay.revenue)}` : '-'}
                    sub={derived.worstDay ? formatDateLabel(derived.worstDay.date) : undefined}
                  />
                  {derived.projectedTotal != null && (
                    <div className="col-span-2 sm:col-span-1">
                      <StatTile
                        label="예상 총 매출"
                        value={`₩${formatPrice(derived.projectedTotal)}`}
                        sub="현재 일평균 기준"
                        accent
                      />
                    </div>
                  )}
                </div>

                <div className="flex flex-col gap-3 lg:grid lg:grid-cols-2 lg:gap-3 lg:items-start">
                {popupDailySales.length > 0 ? (
                  <>
                    <ChartCard title="일별 매출 추이">
                      <ResponsiveContainer width="100%" height={216}>
                        <BarChart data={dailyChartData} margin={{ top: 20, right: 8, left: 0, bottom: 4 }}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={CHART_GRID_STROKE} />
                          <XAxis dataKey="dateLabel" tick={CHART_TICK_STYLE} axisLine={false} tickLine={false} />
                          <YAxis tickFormatter={formatRevenueTick} tick={CHART_TICK_STYLE} axisLine={false} tickLine={false} width={48} />
                          <Tooltip content={<DailyTooltip />} />
                          {derived.avgDailyRevenue > 0 && (
                            <ReferenceLine y={derived.avgDailyRevenue} stroke={CHART_ACCENT_GOLD} strokeDasharray="4 4" />
                          )}
                          <Bar
                            dataKey="revenue"
                            radius={[4, 4, 0, 0]}
                            cursor="pointer"
                            onClick={(bar: { payload?: { date?: string } }) => { if (bar?.payload?.date) setDetailDate(bar.payload.date); }}
                          >
                            {dailyChartData.map((d) => (
                              <Cell key={d.dateLabel} fill={weekendAccentColor(d.day, CHART_ACCENT_PRIMARY_SOFT)} />
                            ))}
                            {showDailyLabels && (
                              <LabelList dataKey="revenue" position="top" formatter={(v: number) => formatRevenueTick(v)} style={CHART_VALUE_LABEL_STYLE} />
                            )}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                      <p className="text-[11px] text-ink-faint mt-1 m-0">
                        ※ 막대를 누르면 그날 시간대·메뉴 상세 · 파란 막대는 토요일, 빨간 막대는 일요일
                        {derived.avgDailyRevenue > 0 && ` · 주황 점선은 평균 ${formatRevenueTick(derived.avgDailyRevenue)}`}
                      </p>
                    </ChartCard>

                    <ChartCard title="누적 매출 추이">
                      <ResponsiveContainer width="100%" height={200}>
                        <ComposedChart data={cumulativeData} margin={{ top: 12, right: 8, left: 0, bottom: 4 }}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={CHART_GRID_STROKE} />
                          <XAxis dataKey="dateLabel" tick={CHART_TICK_STYLE} axisLine={false} tickLine={false} />
                          <YAxis tickFormatter={formatRevenueTick} tick={CHART_TICK_STYLE} axisLine={false} tickLine={false} width={48} />
                          <Tooltip
                            content={({ active, payload, label }) => {
                              if (!active || !payload?.length) return null;
                              const row = payload[0].payload as { cumulative: number; daily: number; pace: number };
                              const diff = row.cumulative - row.pace;
                              return (
                                <ChartTooltipCard>
                                  <p className="font-bold mb-1 text-ink-secondary">{label}</p>
                                  <p className="text-primary-700">누적 ₩{row.cumulative.toLocaleString('ko-KR')}</p>
                                  <p className="text-ink-muted">당일 ₩{row.daily.toLocaleString('ko-KR')}</p>
                                  <p className={diff >= 0 ? 'text-primary-700 m-0' : 'text-rose-500 m-0'}>
                                    평균 페이스 대비 {diff >= 0 ? '+' : '−'}₩{Math.abs(diff).toLocaleString('ko-KR')}
                                  </p>
                                </ChartTooltipCard>
                              );
                            }}
                          />
                          <Bar dataKey="daily" fillOpacity={0.25} radius={[4, 4, 0, 0]}>
                            {cumulativeData.map((d) => (
                              <Cell key={d.dateLabel} fill={weekendAccentColor(d.day, CHART_ACCENT_PRIMARY_SOFT)} />
                            ))}
                          </Bar>
                          <Line type="monotone" dataKey="pace" stroke={CHART_ACCENT_GOLD} strokeWidth={1.5} strokeDasharray="5 4" dot={false} activeDot={false} />
                          <Area type="monotone" dataKey="cumulative" stroke={CHART_ACCENT_PRIMARY_SOFT} strokeWidth={2} fill={CHART_ACCENT_PRIMARY_SOFT} fillOpacity={0.08} dot={{ r: 3, strokeWidth: 0, fill: CHART_ACCENT_PRIMARY_SOFT }} activeDot={{ r: 5, strokeWidth: 0 }} />
                        </ComposedChart>
                      </ResponsiveContainer>
                      <p className="text-[11px] text-ink-faint mt-1 m-0">※ 옅은 막대는 일별 매출, 주황 점선은 평균 페이스 — 초록 선이 점선 위면 평균보다 앞선 페이스</p>
                    </ChartCard>

                    {aovTrendData.length > 0 && (
                      <ChartCard title="일별 객단가 추이">
                        <ResponsiveContainer width="100%" height={180}>
                          <LineChart data={aovTrendData} margin={{ top: 4, right: 8, left: 0, bottom: 4 }}>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={CHART_GRID_STROKE} />
                            <XAxis dataKey="dateLabel" tick={CHART_TICK_STYLE} axisLine={false} tickLine={false} />
                            <YAxis tickFormatter={formatRevenueTick} tick={CHART_TICK_STYLE} axisLine={false} tickLine={false} width={40} />
                            <Tooltip
                              content={({ active, payload, label }) => {
                                if (!active || !payload?.length) return null;
                                return (
                                  <ChartTooltipCard>
                                    <p className="font-bold mb-1 text-ink-secondary">{label}</p>
                                    <p className="text-primary-700 m-0">객단가 ₩{Number(payload[0].value).toLocaleString('ko-KR')}</p>
                                  </ChartTooltipCard>
                                );
                              }}
                            />
                            {derived.avgOrderValue > 0 && (
                              <ReferenceLine y={derived.avgOrderValue} stroke={CHART_ACCENT_GOLD} strokeDasharray="4 4" />
                            )}
                            <Line
                              type="monotone"
                              dataKey="aov"
                              stroke={CHART_ACCENT_GOLD}
                              strokeWidth={2}
                              dot={(props: { cx?: number; cy?: number; index?: number; payload: { day: DayLabel } }) => {
                                const { cx, cy, index, payload } = props;
                                if (cx == null || cy == null) return <></>;
                                return <circle key={`aov-dot-${index}`} cx={cx} cy={cy} r={3} fill={weekendAccentColor(payload.day, CHART_ACCENT_GOLD)} />;
                              }}
                              activeDot={{ r: 5, strokeWidth: 0 }}
                            />
                          </LineChart>
                        </ResponsiveContainer>
                        <p className="text-[11px] text-ink-faint mt-1 m-0">※ 주황 점선은 전체 기간 평균 객단가</p>
                      </ChartCard>
                    )}

                    {dayOfWeekData.length > 0 && (
                      <ChartCard title="요일별 평균 매출">
                        <ResponsiveContainer width="100%" height={196}>
                          <BarChart data={dayOfWeekData} margin={{ top: 20, right: 8, left: 0, bottom: 4 }}>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={CHART_GRID_STROKE} />
                            <XAxis dataKey="day" tickFormatter={(d: string) => `${d}요일`} tick={CHART_TICK_STYLE} axisLine={false} tickLine={false} />
                            <YAxis tickFormatter={formatRevenueTick} tick={CHART_TICK_STYLE} axisLine={false} tickLine={false} width={48} />
                            <Tooltip
                              content={({ active, payload }) => {
                                if (!active || !payload?.length) return null;
                                const row = payload[0].payload as { day: string; avgRevenue: number; dayCount: number };
                                return (
                                  <ChartTooltipCard>
                                    <p className="font-bold mb-1 text-ink-secondary">{row.day}요일 ({row.dayCount}일 평균)</p>
                                    <p className="text-primary-700 m-0">₩{row.avgRevenue.toLocaleString('ko-KR')}</p>
                                  </ChartTooltipCard>
                                );
                              }}
                            />
                            <Bar dataKey="avgRevenue" radius={[4, 4, 0, 0]}>
                              {dayOfWeekData.map((row) => (
                                <Cell key={row.day} fill={DAY_COLORS[row.day as DayLabel]} />
                              ))}
                              <LabelList dataKey="avgRevenue" position="top" formatter={(v: number) => formatRevenueTick(v)} style={CHART_VALUE_LABEL_STYLE} />
                            </Bar>
                          </BarChart>
                        </ResponsiveContainer>
                      </ChartCard>
                    )}
                  </>
                ) : (
                  <p className="lg:col-span-2 text-ink-faint text-sm">해당 팝업 기간에 매출 데이터가 없습니다.</p>
                )}

                {hasHourlyData && (
                  <ChartCard title="시간대별 매출 분포">
                    <ResponsiveContainer width="100%" height={200}>
                      <BarChart data={hourlyChartData} margin={{ top: 20, right: 8, left: 0, bottom: 4 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={CHART_GRID_STROKE} />
                        <XAxis dataKey="label" tick={CHART_TICK_STYLE} axisLine={false} tickLine={false} />
                        <YAxis tickFormatter={formatRevenueTick} tick={CHART_TICK_STYLE} axisLine={false} tickLine={false} width={48} />
                        <Tooltip
                          content={({ active, payload }) => {
                            if (!active || !payload?.length) return null;
                            const row = payload[0].payload as { label: string; revenue: number; orderCount: number };
                            return (
                              <ChartTooltipCard>
                                <p className="font-bold mb-1 text-ink-secondary">{row.label}</p>
                                <p className="text-primary-700">₩{row.revenue.toLocaleString('ko-KR')}</p>
                                <p className="text-ink-muted m-0">주문 {row.orderCount}건</p>
                              </ChartTooltipCard>
                            );
                          }}
                        />
                        <Bar dataKey="revenue" fill={CHART_ACCENT_PRIMARY} radius={[4, 4, 0, 0]}>
                          {showHourlyLabels && (
                            <LabelList dataKey="revenue" position="top" formatter={(v: number) => (v > 0 ? formatRevenueTick(v) : '')} style={CHART_VALUE_LABEL_STYLE} />
                          )}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                    <p className="text-[11px] text-ink-faint mt-1 m-0">
                      ※ POS 주문 + 시간대별 수기 입력 합산 기준 · 판매가 있는 시간대만 표시
                      {!showHourlyLabels && ' · 막대가 많아 값은 막대를 눌러 확인'}
                    </p>
                  </ChartCard>
                )}

                {activeDays.length > 0 && (
                  <ChartCard
                    title="요일 × 시간대별 판매 현황"
                    className="lg:col-span-2"
                    right={
                      <div className="flex gap-1">
                        {(['revenue', 'orderCount'] as Metric[]).map((m) => (
                          <button
                            key={m}
                            onClick={() => setMetric(m)}
                            className={`shrink-0 whitespace-nowrap px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer transition-all ${metric === m ? 'bg-primary-700 text-white border-primary-700' : 'bg-canvas-soft text-ink-muted border-hairline hover:bg-canvas-soft'}`}
                          >
                            {m === 'revenue' ? '매출' : '주문수'}
                          </button>
                        ))}
                      </div>
                    }
                  >
                    <ResponsiveContainer width="100%" height={220}>
                      <LineChart data={dayHourRows} margin={{ top: 4, right: 8, left: 0, bottom: 4 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={CHART_GRID_STROKE} />
                        <XAxis dataKey="label" tick={CHART_TICK_STYLE} axisLine={false} tickLine={false} />
                        <YAxis
                          tickFormatter={metric === 'revenue' ? formatRevenueTick : String}
                          tick={CHART_TICK_STYLE}
                          axisLine={false}
                          tickLine={false}
                          width={40}
                          allowDecimals={false}
                        />
                        <Tooltip content={({ active, payload, label }) => {
                          if (!active || !payload?.length) return null;
                          const filtered = payload.filter((p) => Number(p.value) > 0);
                          if (!filtered.length) return null;
                          return (
                            <ChartTooltipCard minWidth={110}>
                              <p className="font-bold mb-1.5 text-ink-secondary">{label}</p>
                              {filtered.map((p) => (
                                <p key={String(p.dataKey)} style={{ color: p.stroke as string }} className="mb-0.5">
                                  {String(p.dataKey)}요일:{' '}
                                  {metric === 'revenue'
                                    ? `₩${Number(p.value).toLocaleString('ko-KR')}`
                                    : `${p.value}건`}
                                </p>
                              ))}
                            </ChartTooltipCard>
                          );
                        }} />
                        <Legend
                          formatter={(value: string) => <span style={{ fontSize: 11, color: 'var(--color-ink-secondary)' }}>{value}요일</span>}
                          iconType="circle"
                          iconSize={8}
                          wrapperStyle={{ paddingTop: 8 }}
                        />
                        {(activeDays as DayLabel[]).map((day) => (
                          <Line
                            key={day}
                            type="monotone"
                            dataKey={day}
                            stroke={DAY_COLORS[day]}
                            strokeWidth={2}
                            dot={{ r: 3, strokeWidth: 0 }}
                            activeDot={{ r: 5, strokeWidth: 0 }}
                          />
                        ))}
                      </LineChart>
                    </ResponsiveContainer>
                    <p className="text-[11px] text-ink-faint mt-1">
                      {DAYS.filter((d) => !activeDays.includes(d as DayLabel)).length > 0
                        ? `※ 판매 없는 요일(${DAYS.filter((d) => !activeDays.includes(d as DayLabel)).join('·')})은 표시 생략`
                        : null}
                    </p>
                  </ChartCard>
                )}

                {menuShareData.length > 0 && (
                  <ChartCard title="메뉴별 매출 비중">
                    <ResponsiveContainer width="100%" height={200}>
                      <PieChart>
                        <Pie
                          data={menuShareData}
                          dataKey="totalRevenue"
                          nameKey="name"
                          innerRadius="52%"
                          outerRadius="80%"
                          paddingAngle={2}
                          strokeWidth={0}
                        >
                          {menuShareData.map((item) => (
                            <Cell key={item.id} fill={item.color} />
                          ))}
                        </Pie>
                        <Tooltip
                          content={({ active, payload }) => {
                            if (!active || !payload?.length) return null;
                            const row = payload[0].payload as MenuSalesItem;
                            const pct = menuShareTotal > 0 ? Math.round((row.totalRevenue / menuShareTotal) * 100) : 0;
                            return (
                              <ChartTooltipCard>
                                <p className="font-bold mb-1 text-ink-secondary">{row.name}</p>
                                <p className="text-primary-700">₩{row.totalRevenue.toLocaleString('ko-KR')} ({pct}%)</p>
                                <p className="text-ink-muted m-0">판매량 {row.totalQuantity}개</p>
                              </ChartTooltipCard>
                            );
                          }}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="flex flex-col gap-1 mt-1">
                      {menuShareData.map((item) => {
                        const pct = menuShareTotal > 0 ? Math.round((item.totalRevenue / menuShareTotal) * 100) : 0;
                        return (
                          <div key={item.id} className="flex items-center gap-1.5 text-[11px]">
                            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: item.color }} />
                            <span className="text-ink-secondary flex-1 truncate">{item.name}</span>
                            <span className="text-ink-faint shrink-0">{item.totalQuantity}개</span>
                            <span className="text-ink-secondary font-semibold shrink-0 tabular-nums">₩{item.totalRevenue.toLocaleString('ko-KR')} ({pct}%)</span>
                          </div>
                        );
                      })}
                    </div>
                  </ChartCard>
                )}

                <div className="bg-canvas rounded-xl p-3 border border-hairline">
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <h4 className="m-0 text-sm font-bold text-ink-secondary whitespace-nowrap">메뉴별 판매</h4>
                    <button
                      onClick={() => setShowManualEntry(true)}
                      className="shrink-0 whitespace-nowrap px-2.5 py-1 rounded-full text-[11px] font-semibold bg-canvas-soft text-ink-muted border border-hairline hover:bg-canvas-soft cursor-pointer"
                    >
                      수기 입력
                    </button>
                  </div>
                  {popupMenuBreakdown.length > 0 ? (
                    <ResponsiveContainer width="100%" height={popupMenuChartHeight}>
                        <BarChart layout="vertical" data={popupMenuBreakdown} margin={{ top: 4, right: 16, left: 0, bottom: 4 }}>
                          <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={CHART_GRID_STROKE} />
                          <XAxis type="number" tickFormatter={String} tick={CHART_TICK_STYLE} axisLine={false} tickLine={false} />
                          <YAxis type="category" dataKey="name" width={80} tick={{ fontSize: 12, fill: 'var(--color-ink-secondary)' }} axisLine={false} tickLine={false} />
                          <Tooltip content={<MenuTooltip />} />
                          <Bar dataKey="totalQuantity" radius={[0, 4, 4, 0]}>
                            {popupMenuBreakdown.map((item) => (
                              <Cell key={item.id} fill={item.color} />
                            ))}
                            <LabelList dataKey="totalQuantity" position="right" formatter={(v: number) => `${v}개`} style={CHART_VALUE_LABEL_STYLE} />
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                  ) : (
                    <p className="m-0 text-ink-faint text-sm">메뉴 판매 내역이 없습니다.</p>
                  )}
                </div>
                </div>
              </>
            )
          )}
        </>
      )}

      {showManualEntry && selectedPopup && (
        <PopupManualEntryModal
          popupId={selectedPopup.id}
          popupName={selectedPopup.name}
          startDate={selectedPopup.start_date}
          endDate={selectedPopup.end_date}
          onClose={() => setShowManualEntry(false)}
          onSaved={() => { setShowManualEntry(false); onRefresh(); }}
        />
      )}

      {showSheetPaste && selectedPopup && (
        <SalesSheetPasteModal
          popupId={selectedPopup.id}
          popupName={selectedPopup.name}
          startDate={selectedPopup.start_date}
          endDate={selectedPopup.end_date}
          onClose={() => setShowSheetPaste(false)}
          onSaved={() => { setShowSheetPaste(false); onRefresh(); }}
        />
      )}

      {detailDate && selectedPopup && (
        <PopupDaySheet
          popupId={selectedPopup.id}
          popupName={selectedPopup.name}
          dates={dailyChartData.map((d) => d.date)}
          date={detailDate}
          onDateChange={setDetailDate}
          onClose={() => setDetailDate(null)}
          onChanged={onRefresh}
        />
      )}

      {showReportModal && reportData && (
        <PopupReportModal data={reportData} onClose={() => setShowReportModal(false)} />
      )}
    </div>
  );
}
