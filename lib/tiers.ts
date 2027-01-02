export type Tier = {
  threshold: number;
  lv: number;
  name: string;
  ko: string;
  bg: string;
  accent: string;
  shadow: string;
  labelText: string;
  mute: string;
  /** 진행바 색 — 최고 등급대만 특별 그라데이션. 없으면 흰색.
   *  예전엔 화면에서 `tier.lv === 7`로 하드코딩해, 등급을 하나 늘리면 조용히 어긋났다. */
  bar?: string;
};

export const TIERS: Tier[] = [
  { threshold:       0, lv: 1, name: 'BRONZE',     ko: '브론즈',
    bg: 'linear-gradient(135deg,#5c2d10 0%,#a0531f 45%,#cd7f32 80%,#e0a36b 100%)',
    accent: '#f4d4b0', shadow: '0 8px 32px rgba(160,83,31,0.40)',
    labelText: '#f4d4b0', mute: 'rgba(255,255,255,0.7)' },
  { threshold: 100_000, lv: 2, name: 'SILVER',     ko: '실버',
    bg: 'linear-gradient(135deg,#3f4b5b 0%,#6b7785 45%,#a8b1bd 80%,#cfd5dd 100%)',
    accent: '#f3f4f6', shadow: '0 8px 32px rgba(75,85,99,0.40)',
    labelText: '#e5e7eb', mute: 'rgba(255,255,255,0.75)' },
  { threshold: 500_000, lv: 3, name: 'GOLD',       ko: '골드',
    bg: 'linear-gradient(135deg,#7c2d12 0%,#c2410c 25%,#f59e0b 60%,#fcd34d 90%,#fef3c7 100%)',
    accent: '#fef3c7', shadow: '0 10px 36px rgba(217,119,6,0.45)',
    labelText: '#fef3c7', mute: 'rgba(255,255,255,0.80)' },
  { threshold: 1_000_000, lv: 4, name: 'PLATINUM', ko: '플래티넘',
    bg: 'linear-gradient(135deg,#064e3b 0%,#0d9488 40%,#2dd4bf 70%,#99f6e4 100%)',
    accent: '#ccfbf1', shadow: '0 10px 36px rgba(15,118,110,0.45)',
    labelText: '#ccfbf1', mute: 'rgba(255,255,255,0.85)' },
  { threshold: 2_000_000, lv: 5, name: 'DIAMOND',  ko: '다이아',
    bg: 'linear-gradient(135deg,#1e3a8a 0%,#2563eb 35%,#60a5fa 70%,#bfdbfe 100%)',
    accent: '#dbeafe', shadow: '0 12px 40px rgba(59,130,246,0.50)',
    labelText: '#dbeafe', mute: 'rgba(255,255,255,0.85)' },
  { threshold: 3_000_000, lv: 6, name: 'MASTER',   ko: '마스터',
    bg: 'linear-gradient(135deg,#3b0764 0%,#7c3aed 35%,#a78bfa 70%,#ede9fe 100%)',
    accent: '#ede9fe', shadow: '0 12px 40px rgba(124,58,237,0.50)',
    labelText: '#ede9fe', mute: 'rgba(255,255,255,0.88)' },
  { threshold: 5_000_000, lv: 7, name: 'CHALLENGER', ko: '챌린저',
    bg: 'linear-gradient(135deg,#0f172a 0%,#475569 18%,#fbbf24 45%,#fde68a 60%,#f59e0b 78%,#dc2626 100%)',
    accent: '#fde68a', shadow: '0 14px 48px rgba(220,38,38,0.45), 0 0 60px rgba(251,191,36,0.30)',
    labelText: '#fde68a', mute: 'rgba(255,255,255,0.92)',
    bar: 'linear-gradient(90deg,#fde68a,#f59e0b)' },
  { threshold: 10_000_000, lv: 8, name: 'LEGEND', ko: '레전드',
    bg: 'linear-gradient(135deg,#1a0033 0%,#4c1d95 22%,#db2777 48%,#f472b6 66%,#fbbf24 86%,#fff7ed 100%)',
    accent: '#fce7f3', shadow: '0 16px 56px rgba(219,39,119,0.50), 0 0 72px rgba(251,191,36,0.35)',
    labelText: '#fce7f3', mute: 'rgba(255,255,255,0.94)',
    bar: 'linear-gradient(90deg,#fce7f3,#f472b6,#fbbf24)' },
];

// 누적 유급 근무시간(시간 단위) 기준 — 주방/캐셔 모두 roster_assignments로 공평하게 쌓인다.
// 실사용 분포를 보고 조정할 값이므로 이 배열만 바꾸면 됨.
export const WORKER_TIER_HOUR_THRESHOLDS = [0, 40, 100, 200, 400, 800, 1500]
// 시간 기준 배열을 축으로 map한다 — TIERS를 map하면 매출 등급을 하나 늘릴 때마다
// 근무자 등급이 threshold: undefined로 딸려 생긴다(아래 색 배열과도 길이가 어긋난다).
export const WORKER_TIERS = WORKER_TIER_HOUR_THRESHOLDS.map((threshold, i) => ({ ...TIERS[i], threshold }))

// 흰 바탕 위 등급 이름 글자색 — 메달 색 그대로면 실버·플래티넘이 흐려 읽기 힘들어 한 단계 진하게(대비 4.5:1 이상)
export const TIER_TEXT_COLORS = ['#9a4d1a', '#5f6b79', '#b45309', '#0f766e', '#1d4ed8', '#6d28d9', '#b45309']

export const TIER_DOT_COLORS = ['#cd7f32','#a8b1bd','#f59e0b','#2dd4bf','#60a5fa','#a78bfa','#fbbf24']
const TIER_BG_COLORS    = ['#f4d4b020','#f3f4f620','#fef3c720','#ccfbf120','#dbeafe20','#ede9fe20','#fde68a20']
const TIER_BORDER_COLORS= ['#cd7f3260','#a8b1bd60','#f59e0b60','#2dd4bf60','#60a5fa60','#a78bfa60','#fbbf2460']

// 근무자 티어 — 누적 유급 근무시간(hours) 기준. 매장 매출 티어는 getTier() 참고(별개).
export function getWorkerTier(hours: number) {
  let idx = 0
  for (let i = 0; i < WORKER_TIER_HOUR_THRESHOLDS.length; i++) {
    if (hours >= WORKER_TIER_HOUR_THRESHOLDS[i]) idx = i
  }
  return {
    current: WORKER_TIERS[idx],
    next: WORKER_TIERS[idx + 1] ?? null,
    idx,
    dot: TIER_DOT_COLORS[idx],
    bg: TIER_BG_COLORS[idx],
    border: TIER_BORDER_COLORS[idx],
  }
}

/** 근무 등급 막대를 채울 비율(%). 아래 등급 단계는 같은 너비 칸의 가운데에 메달이 놓이므로,
 *  현재 메달과 다음 메달 사이를 등급 안 진행률만큼 채운다 — 막대 끝이 메달 위치와 어긋나지 않게. */
export function getWorkerTierBarPercent(hours: number) {
  const { current, next, idx } = getWorkerTier(hours)
  if (!next) return 100
  const inTier = Math.max(0, (hours - current.threshold) / (next.threshold - current.threshold))
  return ((idx + 0.5 + inTier) / WORKER_TIERS.length) * 100
}

export function getTier(revenue: number): { tier: Tier | null; next: Tier | null } {
  let current: Tier | null = null;
  let next: Tier | null = null;
  for (let i = 0; i < TIERS.length; i++) {
    if (revenue >= TIERS[i].threshold) current = TIERS[i];
    else { next = TIERS[i]; break; }
  }
  return { tier: current, next };
}
