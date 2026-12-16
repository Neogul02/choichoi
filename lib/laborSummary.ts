import { paidMinutes, minutesToHours } from '@/lib/workhours'
import { basePayByDate } from '@/lib/wagePolicy'
import { getWeekStart } from '@/lib/staffing'

export interface LaborAssignment {
  staff_id: number
  work_date: string
  start_time: string | null
  end_time: string | null
  break_minutes: number | null
  shift?: { start_time: string; end_time: string; break_minutes: number } | null
}

export interface LaborStaff {
  id: number
  name: string
  hourly_rate: number | null
}

export interface LaborSummary {
  /** 시급이 있는 사람만 더한 예상 인건비 */
  cost: number
  paidHours: number
  /** 매출 대비 인건비 비율(0~1) — 매출이 없으면 null */
  ratio: number | null
  /** 한 주(일~토) 유급 15시간 이상 — 주휴수당 대상 후보 */
  weeklyOver15: { staffId: number; name: string; weekStart: string; hours: number }[]
  /** 배정은 있는데 시급이 없어 인건비에서 빠진 사람 */
  missingRate: { staffId: number; name: string }[]
}

export const WEEKLY_HOLIDAY_MIN_HOURS = 15

/**
 * 근무표에 보이는 배정으로 예상 인건비를 낸다 — 급여 탭과 같은 규칙
 * (유급 분 = paidMinutes, 기본급 = basePayByDate로 날짜별 적용 시급).
 * 조정 항목(수당·공제)은 넣지 않은 "기본급 기준"이다.
 */
export function summarizeLabor(assignments: LaborAssignment[], staff: LaborStaff[], sales: number | null): LaborSummary {
  const staffById = new Map(staff.map(s => [s.id, s]))
  const byStaff = new Map<number, { date: string; paidMinutes: number }[]>()
  for (const a of assignments) {
    const start = a.start_time ?? a.shift?.start_time
    const end = a.end_time ?? a.shift?.end_time
    if (!start || !end) continue
    const min = paidMinutes(start, end, a.break_minutes, a.shift?.break_minutes)
    const list = byStaff.get(a.staff_id) ?? []
    list.push({ date: a.work_date, paidMinutes: min })
    byStaff.set(a.staff_id, list)
  }

  let cost = 0
  let totalMinutes = 0
  const missingRate: LaborSummary['missingRate'] = []
  const weeklyOver15: LaborSummary['weeklyOver15'] = []
  for (const [staffId, days] of byStaff) {
    const s = staffById.get(staffId)
    const name = s?.name ?? `#${staffId}`
    totalMinutes += days.reduce((sum, d) => sum + d.paidMinutes, 0)
    const { pay } = basePayByDate(days, s?.hourly_rate ?? null)
    if (pay == null) missingRate.push({ staffId, name })
    else cost += pay

    const byWeek = new Map<string, number>()
    for (const d of days) {
      const w = getWeekStart(d.date)
      byWeek.set(w, (byWeek.get(w) ?? 0) + d.paidMinutes)
    }
    for (const [weekStart, minutes] of byWeek) {
      const hours = minutesToHours(minutes)
      if (hours >= WEEKLY_HOLIDAY_MIN_HOURS) weeklyOver15.push({ staffId, name, weekStart, hours })
    }
  }
  weeklyOver15.sort((a, b) => a.weekStart.localeCompare(b.weekStart) || b.hours - a.hours)
  missingRate.sort((a, b) => a.name.localeCompare(b.name, 'ko'))

  return {
    cost,
    paidHours: minutesToHours(totalMinutes),
    ratio: sales && sales > 0 ? cost / sales : null,
    weeklyOver15,
    missingRate,
  }
}
