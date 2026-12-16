import { minutesToHours } from '@/lib/workhours'
import { addDays } from '@/lib/date'

/** MY 페이지 "내 기록" — 누적 근무 데이터에서 뽑는 작은 기록들. 근무 등급(누적 시간)은 lib/tiers.ts가 따로 맡는다 */
export interface WorkDay {
  date: string
  paidMinutes: number
  popupId: number | null
  popupName: string | null
}

export interface MyRecords {
  totalDays: number
  firstDate: string | null
  /** 첫 근무일부터 오늘까지 며칠째(첫날 = 1) */
  daysSinceFirst: number | null
  popups: { id: number; name: string; days: number }[]
  thisMonthHours: number
  lastMonthHours: number
  longestStreak: number
}

export function buildMyRecords(days: WorkDay[], today: string): MyRecords {
  const past = days.filter(d => d.date <= today)
  const dates = [...new Set(past.map(d => d.date))].sort()
  const firstDate = dates[0] ?? null

  const popupMap = new Map<number, { id: number; name: string; dates: Set<string> }>()
  for (const d of past) {
    if (d.popupId == null) continue
    const p = popupMap.get(d.popupId) ?? { id: d.popupId, name: d.popupName ?? '팝업', dates: new Set<string>() }
    p.dates.add(d.date)
    popupMap.set(d.popupId, p)
  }
  const popups = [...popupMap.values()]
    .map(p => ({ id: p.id, name: p.name, days: p.dates.size, first: [...p.dates].sort()[0] }))
    .sort((a, b) => a.first.localeCompare(b.first))
    .map(({ id, name, days: n }) => ({ id, name, days: n }))

  const thisMonth = today.slice(0, 7)
  const [y, m] = thisMonth.split('-').map(Number)
  const lastMonth = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
  const sumMonth = (prefix: string) => minutesToHours(past.filter(d => d.date.startsWith(prefix)).reduce((s, d) => s + d.paidMinutes, 0))

  let longest = 0
  let run = 0
  let prev: string | null = null
  for (const d of dates) {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1
    longest = Math.max(longest, run)
    prev = d
  }

  const daysSinceFirst = firstDate
    ? Math.round((Date.parse(today + 'T00:00:00Z') - Date.parse(firstDate + 'T00:00:00Z')) / 86_400_000) + 1
    : null

  return {
    totalDays: dates.length,
    firstDate,
    daysSinceFirst,
    popups,
    thisMonthHours: sumMonth(thisMonth),
    lastMonthHours: sumMonth(lastMonth),
    longestStreak: longest,
  }
}

export interface Milestone {
  key: string
  label: string
  /** 달성 전이면 "3/10일"처럼 진행 */
  progress: string | null
  achieved: boolean
}

/** 근무 시간 등급과 겹치지 않는 횟수·경험 기록 — 주문 수는 캐셔만(받은 주문이 있을 때) */
export function buildMilestones(r: MyRecords, totalOrders: number): Milestone[] {
  const count = (key: string, label: string, value: number, goal: number, unit: string): Milestone => ({
    key, label, achieved: value >= goal, progress: value >= goal ? null : `${value.toLocaleString('ko-KR')}/${goal.toLocaleString('ko-KR')}${unit}`,
  })
  const list = [
    count('first', '첫 근무', r.totalDays, 1, '일'),
    count('days10', '근무 10일', r.totalDays, 10, '일'),
    count('days30', '근무 30일', r.totalDays, 30, '일'),
    count('days100', '근무 100일', r.totalDays, 100, '일'),
    count('streak5', '5일 연속', r.longestStreak, 5, '일'),
    count('popups3', '팝업 3곳', r.popups.length, 3, '곳'),
  ]
  if (totalOrders > 0) {
    list.push(count('orders1000', '주문 1,000건', totalOrders, 1000, '건'))
    list.push(count('orders5000', '주문 5,000건', totalOrders, 5000, '건'))
  }
  return list
}
