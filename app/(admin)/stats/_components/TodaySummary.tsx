'use client';

import { getTier } from '@/lib/tiers';
import type { TodaysSales } from '@/types/api';

interface Props {
  summary: TodaysSales;
  isLoading: boolean;
  onRefresh: () => void;
}

function TierEmblem({ lv, size = 14 }: { lv: number; size?: number }) {
  const common = {
    width: size, height: size, viewBox: '0 0 24 24',
    fill: 'none', stroke: 'currentColor', strokeWidth: 2,
    strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const,
  };
  if (lv === 1) return <svg {...common}><path d="M12 2l8 3v6c0 5-3.5 9-8 11-4.5-2-8-6-8-11V5l8-3z"/></svg>;
  if (lv === 2) return <svg {...common}><rect x="4" y="4" width="16" height="16" rx="2" transform="rotate(45 12 12)"/></svg>;
  if (lv === 3) return <svg {...common}><polygon points="12,3 21,9 17.5,20 6.5,20 3,9"/></svg>;
  if (lv === 4) return <svg {...common}><polygon points="12,3 20,7.5 20,16.5 12,21 4,16.5 4,7.5"/></svg>;
  if (lv === 5) return <svg {...common}><polygon points="12,2 22,12 12,22 2,12"/></svg>;
  if (lv === 6) return <svg {...common}><path d="M12 2l2.5 7.5H22l-6.2 4.5 2.4 7.5L12 17l-6.2 4.5 2.4-7.5L2 9.5h7.5z"/></svg>;
  if (lv === 7) return <svg {...common}><path d="M3 18l2-10 5 5 2-9 2 9 5-5 2 10z"/></svg>;
  // LEGEND(lv 8) — 왕관 위에 광채를 얹어 챌린저와 구분한다
  return (
    <svg {...common}>
      <path d="M3 19l2-9 5 4.5L12 5l2 9.5L19 10l2 9z"/>
      <path d="M12 2v1.5M5.5 4l.9 1.2M18.5 4l-.9 1.2"/>
    </svg>
  );
}

export default function TodaySummary({ summary, isLoading, onRefresh }: Props) {
  const { tier, next } = getTier(summary.totalRevenue);
  const prevThreshold = tier ? tier.threshold : 0;
  const nextThreshold = next ? next.threshold : prevThreshold;
  const progressPct = next
    ? Math.min(100, ((summary.totalRevenue - prevThreshold) / (nextThreshold - prevThreshold)) * 100)
    : 100;

  if (!tier) {
    return (
      <div className="rounded-xl p-5 md:p-6 bg-canvas border border-hairline flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <p className="m-0 text-[11px] font-bold tracking-[0.12em] uppercase text-primary-600">오늘 매출 · {summary.corrected ? '전산 입력 포함' : 'POS 대략'}</p>
          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading}
            className="text-[11px] text-ink-muted hover:text-primary-700 font-semibold disabled:opacity-50"
          >
            {isLoading ? '...' : '새로고침'}
          </button>
        </div>
        <div className="text-[clamp(34px,9vw,64px)] font-black leading-none text-primary-700 tabular-nums">
          ₩{summary.totalRevenue.toLocaleString('ko-KR')}
        </div>
        <div className="flex items-center justify-between">
          <span className="text-sm text-ink-muted font-semibold">{summary.totalOrders}건</span>
          <span className="text-xs text-ink-faint">₩50,000 달성 시 BRONZE 랭크</span>
        </div>
      </div>
    );
  }

  return (
    <div
      className="relative rounded-xl p-5 md:p-6 overflow-hidden text-white transition-all duration-500"
      style={{ background: tier.bg, boxShadow: tier.shadow }}
    >
      <div className="absolute inset-0 bg-gradient-to-br from-white/10 to-transparent pointer-events-none" />
      <div className="absolute -bottom-8 -right-8 w-40 h-40 rounded-full bg-canvas/5 pointer-events-none" />

      <div className="relative">
        <div className="flex items-center justify-between mb-3 md:mb-4">
          <div
            className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-canvas/20 backdrop-blur-sm border border-white/25"
            style={{ color: tier.accent }}
          >
            <TierEmblem lv={tier.lv} size={14} />
            <span className="text-[11px] font-black tracking-[0.12em]">
              {tier.name} · LV {tier.lv}
            </span>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading}
            className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-canvas/15 hover:bg-canvas/25 backdrop-blur-sm border border-white/20 disabled:opacity-50 transition"
            style={{ color: tier.accent }}
          >
            {isLoading ? '...' : '새로고침'}
          </button>
        </div>

        <p className="m-0 text-[11px] font-bold tracking-[0.12em] uppercase mb-1.5" style={{ color: tier.labelText }}>
          오늘 매출 · {summary.corrected ? '전산 입력 포함' : 'POS 대략'}
        </p>
        <div className="text-[clamp(36px,9.5vw,68px)] font-black leading-none tabular-nums">
          ₩{summary.totalRevenue.toLocaleString('ko-KR')}
        </div>

        <div className="mt-4 md:mt-5 grid grid-cols-[auto_1fr] gap-x-5 gap-y-3 items-center">
          <div>
            <div className="text-[11px] md:text-[11px] font-bold tracking-wider uppercase mb-0.5" style={{ color: tier.labelText }}>주문 수</div>
            <div className="text-base md:text-lg font-black tabular-nums">{summary.totalOrders}건</div>
          </div>
          <div className="min-w-0">
            <div className="flex items-baseline justify-between mb-1.5">
              <span className="text-[11px] md:text-[11px] font-bold tracking-wider uppercase" style={{ color: tier.labelText }}>
                {next ? `${next.name}까지` : '최고 랭크'}
              </span>
              <span className="text-[11px] md:text-xs font-bold tabular-nums" style={{ color: tier.mute }}>
                {next
                  ? `₩${(next.threshold - summary.totalRevenue).toLocaleString('ko-KR')} 남음`
                  : '도달 ✨'}
              </span>
            </div>
            <div className="h-2 rounded-full overflow-hidden bg-canvas/20">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${progressPct}%`,
                  background: tier.bar ?? '#fff',
                }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
