import { addDays, dayOfWeek } from '@/lib/date'
import { shiftStartPriority } from './query-helpers'
import type { AvailabilityRange } from '@/types/database'

type ShiftLike = { id: number; start_time: string; active_from?: string | null; active_to?: string | null }

/** 파트를 따로 정하지 않은 주방 근무의 파트 — 주방 출근은 10시로 일정하므로 10:00 시작 파트를 우선한다 */
export function pickDefaultKitchenShift<S extends ShiftLike>(shifts: S[], date: string): S | null {
  const active = shifts.filter(s => isActiveOn(s, date))
  const pool = active.length > 0 ? active : shifts
  return pool.find(s => s.start_time.slice(0, 5) === '10:00')
    ?? [...pool].sort((a, b) => shiftStartPriority(a.start_time) - shiftStartPriority(b.start_time))[0]
    ?? null
}

const isActiveOn = (s: ShiftLike, date: string) =>
  (!s.active_from || s.active_from <= date) && (!s.active_to || s.active_to >= date)

export interface FixedDayStaff {
  id: number
  name: string
  status: string
  preferred_days: number[]
  preferred_shift_ids: number[]
  available_ranges: AvailabilityRange[] | null
}

export interface FixedDayPlan { work_date: string; staff_id: number; shift_id: number }

/**
 * 고정 요일로 근무표 채우기 — 요일을 정해 둔 확정 직원을 오늘 이후의 그 요일에 넣는다.
 * 그날 이미 근무가 있는 사람은 건너뛴다(손으로 바꾼 배정·출근 기록을 건드리지 않는다).
 */
export function planFixedDays(
  staff: FixedDayStaff[],
  shifts: ShiftLike[],
  existing: { staff_id: number; work_date: string }[],
  range: { from: string; to: string },
  today: string,
): FixedDayPlan[] {
  const taken = new Set(existing.map(a => `${a.staff_id}|${a.work_date}`))
  const plan: FixedDayPlan[] = []
  for (let d = range.from > today ? range.from : today; d <= range.to; d = addDays(d, 1)) {
    const dow = dayOfWeek(d)
    for (const s of staff) {
      if (s.status !== 'confirmed' || !s.preferred_days.includes(dow) || taken.has(`${s.id}|${d}`)) continue
      const ranges = s.available_ranges ?? []
      if (ranges.length > 0 && !ranges.some(r => r.from <= d && d <= r.to)) continue
      const preferred = shifts.find(x => s.preferred_shift_ids.includes(x.id) && isActiveOn(x, d))
      const shift = preferred ?? pickDefaultKitchenShift(shifts, d)
      if (shift) plan.push({ work_date: d, staff_id: s.id, shift_id: shift.id })
    }
  }
  return plan
}
