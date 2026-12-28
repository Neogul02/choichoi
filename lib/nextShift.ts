import { dayOfWeek } from '@/lib/date'
import { DAY_NAMES } from '@/lib/staffing'
import { hhmmToMinutes } from '@/lib/workhours'

/** '내 근무' 맨 위 다음 근무 카드. 같이 일하는 사람은 이름만 — 전화번호·시급은 서버에서 아예 조회하지 않는다 */
export interface NextShift {
  date: string
  startTime: string
  endTime: string
  /** 팝업 이름, 주방이면 '주방' */
  place: string
  shiftName: string
  coworkers: string[]
}

export interface ShiftTime { work_date: string; start_time: string; end_time: string }

/** 끝난 근무인지. 자정을 넘기는 근무(끝 ≤ 시작)는 그날 안에는 끝나지 않은 것으로 본다 */
export function isShiftEnded(date: string, startTime: string, endTime: string, today: string, nowMinutes: number): boolean {
  if (date !== today) return date < today
  const start = hhmmToMinutes(startTime), end = hhmmToMinutes(endTime)
  return end > start && end <= nowMinutes
}

/** 아직 끝나지 않은 가장 빠른 근무 */
export function pickNextShift<T extends ShiftTime>(rows: T[], today: string, nowMinutes: number): T | null {
  return rows.filter(r => !isShiftEnded(r.work_date, r.start_time, r.end_time, today, nowMinutes))
    .sort((a, b) => a.work_date.localeCompare(b.work_date) || a.start_time.localeCompare(b.start_time))[0] ?? null
}

/** 오늘 · 내일 · 3일 뒤 — 날짜 글자 앞에 붙인다 */
export function daysUntilLabel(date: string, today: string): string {
  const diff = Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000)
  return diff <= 0 ? '오늘' : diff === 1 ? '내일' : `${diff}일 뒤`
}

export const monthDayLabel = (date: string) => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일 (${DAY_NAMES[dayOfWeek(date)]})`
