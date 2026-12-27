import type { PopupEvent, RosterShift, RosterShiftRequirement } from '@/types/database'
import { buildClosedDayIndex } from '@/lib/closedDays'
import { addDays } from '@/lib/date'
import { requiredFor } from '@/lib/staffing'

/**
 * 구인 현황 — 어느 팝업의 어느 날 어느 파트에 사람이 모자라는지.
 * 부족 인원 = 필요 인원(requiredFor, 근무표 달력과 같은 기준) − 배정 인원.
 * 오늘 이후만 본다. 지난 날은 구해도 소용이 없다.
 */
export type HiringPopup = Pick<PopupEvent, 'id' | 'name' | 'start_date' | 'end_date' | 'weekend_days' | 'holidays_as_weekend'>

export interface HiringSource {
  popups: HiringPopup[]
  shifts: RosterShift[]
  assignments: { work_date: string; shift_id: number }[]
  requirements: Pick<RosterShiftRequirement, 'work_date' | 'shift_id' | 'required'>[]
  closedDays: { popup_id: number; closed_date: string; reason: string | null }[]
}

export interface ShiftOpening {
  date: string
  shiftId: number
  required: number
  assigned: number
  /** 더 구해야 하는 인원 (항상 1 이상) */
  short: number
}

export interface PopupOpenings {
  popup: HiringPopup
  /** 이 팝업의 파트 — 파트 관리에서 정한 순서 */
  shifts: RosterShift[]
  /** 날짜 → 파트 순 */
  openings: ShiftOpening[]
  /** 부족 인원 합계(하루 한 명 = 1) */
  totalShort: number
  /** 남은 기간의 필요 인원 합계 — 0이면 파트나 필요 인원이 아직 설정되지 않은 팝업이다 */
  totalRequired: number
}

export function computeOpenings(src: HiringSource, today: string): PopupOpenings[] {
  const closed = buildClosedDayIndex(src.closedDays)
  const overrides = Object.fromEntries(src.requirements.map(r => [`${r.work_date}|${r.shift_id}`, r.required]))
  const weekendCfg = new Map(src.popups.map(p => [p.id, p]))
  const assignedCount = new Map<string, number>()
  for (const a of src.assignments) {
    const key = `${a.work_date}|${a.shift_id}`
    assignedCount.set(key, (assignedCount.get(key) ?? 0) + 1)
  }

  return src.popups
    .filter(p => p.end_date >= today)
    .sort((a, b) => a.start_date.localeCompare(b.start_date) || a.id - b.id)
    .map(popup => {
      const shifts = src.shifts
        .filter(s => s.popup_id === popup.id)
        .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)
      const openings: ShiftOpening[] = []
      let totalRequired = 0
      let totalShort = 0
      for (let d = popup.start_date > today ? popup.start_date : today; d <= popup.end_date; d = addDays(d, 1)) {
        for (const shift of shifts) {
          const required = requiredFor(d, shift, overrides, closed, weekendCfg)
          const assigned = assignedCount.get(`${d}|${shift.id}`) ?? 0
          const short = Math.max(0, required - assigned)
          totalRequired += required
          totalShort += short
          if (short > 0) openings.push({ date: d, shiftId: shift.id, required, assigned, short })
        }
      }
      return { popup, shifts, openings, totalShort, totalRequired }
    })
}

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`

/** 이어진 날짜를 묶는다 — 부족 인원이 다르면 끊는다. `1/3~1/5 1명, 1/8 2명` */
export function formatOpeningDates(openings: Pick<ShiftOpening, 'date' | 'short'>[]): string {
  const runs: { from: string; to: string; short: number }[] = []
  for (const o of openings) {
    const last = runs[runs.length - 1]
    if (last && last.short === o.short && addDays(last.to, 1) === o.date) last.to = o.date
    else runs.push({ from: o.date, to: o.date, short: o.short })
  }
  return runs.map(r => `${r.from === r.to ? md(r.from) : `${md(r.from)}~${md(r.to)}`} ${r.short}명`).join(', ')
}
