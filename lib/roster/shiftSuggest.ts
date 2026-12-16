import { hhmmToMinutes, minutesToHHMM, MINUTES_IN_DAY, shiftPaidHours } from '@/lib/workhours'

export interface ShiftSuggestOptions {
  /** 영업 시작 "HH:MM" */
  open: string
  /** 영업 종료 "HH:MM" — 시작보다 이르면 자정을 넘긴 것 */
  close: string
  /** 교대 때 겹치는 분 (인수인계) — 30분 단위 */
  overlapMin?: number
  /** 한 파트 유급 시간 상한(h). 넘으면 더 잘게 나눈다 */
  maxPaidHours?: number
}

export interface SuggestedShift {
  name: string
  start_time: string
  end_time: string
  break_minutes: number
  paidHours: number
  note?: string
  /** 기본 체크 여부 — 풀타임은 나눈 파트와 같이 고르면 인원이 두 배가 되어 기본 해제 */
  defaultChecked: boolean
}

export interface ShiftSuggestResult {
  shifts: SuggestedShift[]
  error?: string
  /** 나누지 않은 이유 등 전체 안내 */
  note?: string
}

const SLOT = 30
const roundSlot = (min: number) => Math.round(min / SLOT) * SLOT

/**
 * 근로기준법 §54 — 근로 4시간이면 30분, 8시간이면 1시간 이상 휴게.
 * 파트 길이(span) 안에 휴게가 들어가므로, 휴게를 뺀 근로시간 기준으로 맞춘다.
 */
export function legalBreak(spanMin: number): number {
  if (spanMin <= 240) return 0
  if (spanMin - 30 < 480) return 30
  return 60
}

// 시작 시각은 24:00을 넘기면 다음 날 00:00 기준으로, 종료는 1440을 "24:00"으로 남긴다
const startStr = (abs: number) => minutesToHHMM(abs >= MINUTES_IN_DAY ? abs - MINUTES_IN_DAY : abs)
const endStr = (abs: number) => minutesToHHMM(abs)

function makeShift(name: string, from: number, to: number, maxPaidHours: number, defaultChecked: boolean): SuggestedShift {
  const span = to - from
  const brk = legalBreak(span)
  const shift = { start_time: startStr(from), end_time: endStr(to), break_minutes: brk }
  const paidHours = shiftPaidHours(shift)
  let note: string | undefined
  if (brk === 0) note = '4시간 이하라 휴게가 필요 없지만, 휴게 0은 기본 1시간으로 계산돼요 — 근무일별로 "휴게 없음"을 지정하세요'
  else if (paidHours > maxPaidHours) note = `하루 ${maxPaidHours}시간 초과 (연장근로)`
  return { name, ...shift, paidHours, note, defaultChecked }
}

/** 영업시간을 오전·오후(·미들)와 풀타임 파트로 나눠 제안한다 */
export function suggestShifts({ open, close, overlapMin = 30, maxPaidHours = 8 }: ShiftSuggestOptions): ShiftSuggestResult {
  const o = hhmmToMinutes(open)
  let c = hhmmToMinutes(close)
  if (c === o) return { shifts: [], error: '영업 시작과 종료가 같아요' }
  if (c < o) c += MINUTES_IN_DAY
  const span = c - o
  if (span < 60) return { shifts: [], error: '영업시간이 1시간보다 짧아요' }
  const ov = Math.max(0, roundSlot(overlapMin))

  const full = makeShift('풀타임', o, c, maxPaidHours, false)

  // 두 파트 — 가운데 지점에서 겹침만큼 앞뒤로 벌린다
  const e1 = Math.min(c, roundSlot(o + span / 2 + ov / 2))
  const s2 = Math.max(o, e1 - ov)
  if (e1 - o <= 240 || c - s2 <= 240) {
    return { shifts: [{ ...full, defaultChecked: true }], note: '영업시간이 짧아 나누면 4시간 이하가 되어 풀타임만 제안해요' }
  }
  const halves = [makeShift('오전', o, e1, maxPaidHours, true), makeShift('오후', s2, c, maxPaidHours, true)]
  if (halves.every(h => h.paidHours <= maxPaidHours)) return { shifts: [...halves, full] }

  // 반으로 나눠도 상한을 넘으면 세 파트
  const f1 = Math.min(c, roundSlot(o + span / 3 + ov / 2))
  const f2 = Math.min(c, roundSlot(o + (span * 2) / 3 + ov / 2))
  const thirds = [
    makeShift('오전', o, f1, maxPaidHours, true),
    makeShift('미들', Math.max(o, f1 - ov), f2, maxPaidHours, true),
    makeShift('오후', Math.max(o, f2 - ov), c, maxPaidHours, true),
  ]
  return { shifts: [...thirds, full] }
}

export interface WeekHours {
  weekday: { open: string; close: string }
  weekend: { open: string; close: string }
  overlapMin?: number
  maxPaidHours?: number
  weekdayRequired: number
  weekendRequired: number
}

export interface SuggestedWeekShift extends SuggestedShift {
  weekday_required: number
  weekend_required: number
  /** 평일 전용 / 주말 전용 / 공통 — 미리보기에서 묶어 보여준다 */
  group: 'all' | 'weekday' | 'weekend'
}

export interface WeekSuggestResult {
  shifts: SuggestedWeekShift[]
  errors: string[]
  notes: string[]
}

/**
 * 평일·주말 영업시간이 같으면 공통 파트 한 벌(평일/주말 인원 둘 다),
 * 다르면 "평일 오전"(주말 인원 0)과 "주말 오전"(평일 인원 0)처럼 두 벌로 나눠 제안한다.
 * 달력은 파트의 평일/주말 인원으로 그날 필요 인원을 정하므로(lib/staffing.ts requiredFor),
 * 시간대가 다른 날은 다른 파트여야 한다.
 */
export function suggestWeekShifts({ weekday, weekend, overlapMin, maxPaidHours, weekdayRequired, weekendRequired }: WeekHours): WeekSuggestResult {
  const same = weekday.open === weekend.open && weekday.close === weekend.close
  if (same) {
    const r = suggestShifts({ ...weekday, overlapMin, maxPaidHours })
    return {
      shifts: r.shifts.map(s => ({ ...s, weekday_required: weekdayRequired, weekend_required: weekendRequired, group: 'all' as const })),
      errors: r.error ? [r.error] : [],
      notes: r.note ? [r.note] : [],
    }
  }
  const wd = suggestShifts({ ...weekday, overlapMin, maxPaidHours })
  const we = suggestShifts({ ...weekend, overlapMin, maxPaidHours })
  return {
    shifts: [
      ...wd.shifts.map(s => ({ ...s, name: `평일 ${s.name}`, weekday_required: weekdayRequired, weekend_required: 0, group: 'weekday' as const })),
      ...we.shifts.map(s => ({ ...s, name: `주말 ${s.name}`, weekday_required: 0, weekend_required: weekendRequired, group: 'weekend' as const })),
    ],
    errors: [...(wd.error ? [`평일: ${wd.error}`] : []), ...(we.error ? [`주말: ${we.error}`] : [])],
    notes: [...(wd.note ? [`평일: ${wd.note}`] : []), ...(we.note ? [`주말: ${we.note}`] : [])],
  }
}
