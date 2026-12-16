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

/** 영업시간을 오전·오후(·미들)와 풀타임 파트로 나눠 제안한다. parts를 주면 그 개수로 나눈다(평일·주말 맞추기용) */
export function suggestShifts(
  { open, close, overlapMin = 30, maxPaidHours = 8 }: ShiftSuggestOptions,
  parts?: 1 | 2 | 3,
): ShiftSuggestResult & { parts: 1 | 2 | 3 } {
  const o = hhmmToMinutes(open)
  let c = hhmmToMinutes(close)
  if (c === o) return { shifts: [], error: '영업 시작과 종료가 같아요', parts: 1 }
  if (c < o) c += MINUTES_IN_DAY
  const span = c - o
  if (span < 60) return { shifts: [], error: '영업시간이 1시간보다 짧아요', parts: 1 }
  const ov = Math.max(0, roundSlot(overlapMin))

  const full = makeShift('풀타임', o, c, maxPaidHours, false)

  // 두 파트 — 가운데 지점에서 겹침만큼 앞뒤로 벌린다
  const e1 = Math.min(c, roundSlot(o + span / 2 + ov / 2))
  const s2 = Math.max(o, e1 - ov)
  const tooShort = e1 - o <= 240 || c - s2 <= 240
  const halves = [makeShift('오전', o, e1, maxPaidHours, true), makeShift('오후', s2, c, maxPaidHours, true)]
  const auto: 1 | 2 | 3 = tooShort ? 1 : halves.every(h => h.paidHours <= maxPaidHours) ? 2 : 3
  const n = parts ?? auto

  if (n === 1) {
    return { shifts: [{ ...full, defaultChecked: true }], note: tooShort ? '영업시간이 짧아 나누면 4시간 이하가 되어 풀타임만 제안해요' : undefined, parts: 1 }
  }
  if (n === 2) return { shifts: [...halves, full], parts: 2 }

  // 반으로 나눠도 상한을 넘으면 세 파트
  const f1 = Math.min(c, roundSlot(o + span / 3 + ov / 2))
  const f2 = Math.min(c, roundSlot(o + (span * 2) / 3 + ov / 2))
  const thirds = [
    makeShift('오전', o, f1, maxPaidHours, true),
    makeShift('미들', Math.max(o, f1 - ov), f2, maxPaidHours, true),
    makeShift('오후', Math.max(o, f2 - ov), c, maxPaidHours, true),
  ]
  return { shifts: [...thirds, full], parts: 3 }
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
  /** 주말 시간 — 평일과 같으면 null */
  weekend?: { start_time: string; end_time: string; break_minutes: number; paidHours: number; note?: string } | null
}

export interface WeekSuggestResult {
  shifts: SuggestedWeekShift[]
  errors: string[]
  notes: string[]
}

/**
 * 오전·오후(·미들)·풀타임 한 벌만 만든다. 주말(팝업 설정 요일·공휴일) 영업시간이 다르면
 * 같은 파트에 주말 시간을 함께 넣는다 — 배정할 때 근무일이 주말이면 주말 시간이 들어간다.
 * 평일·주말의 나눔 개수가 다르면 많은 쪽에 맞춰 이름(오전/미들/오후)이 짝지어지게 한다.
 */
export function suggestWeekShifts({ weekday, weekend, overlapMin, maxPaidHours, weekdayRequired, weekendRequired }: WeekHours): WeekSuggestResult {
  const opts = { overlapMin, maxPaidHours }
  const same = weekday.open === weekend.open && weekday.close === weekend.close
  const withCounts = (s: SuggestedShift) => ({ ...s, weekday_required: weekdayRequired, weekend_required: weekendRequired })
  if (same) {
    const r = suggestShifts({ ...weekday, ...opts })
    return { shifts: r.shifts.map(s => ({ ...withCounts(s), weekend: null })), errors: r.error ? [r.error] : [], notes: r.note ? [r.note] : [] }
  }
  const wdAuto = suggestShifts({ ...weekday, ...opts })
  const weAuto = suggestShifts({ ...weekend, ...opts })
  const errors = [...(wdAuto.error ? [`평일: ${wdAuto.error}`] : []), ...(weAuto.error ? [`주말: ${weAuto.error}`] : [])]
  if (errors.length > 0) return { shifts: [], errors, notes: [] }
  const n = Math.max(wdAuto.parts, weAuto.parts) as 1 | 2 | 3
  const wd = suggestShifts({ ...weekday, ...opts }, n)
  const we = suggestShifts({ ...weekend, ...opts }, n)
  return {
    shifts: wd.shifts.map((s, i) => {
      const w = we.shifts[i]
      return {
        ...withCounts(s),
        note: s.note,
        weekend: { start_time: w.start_time, end_time: w.end_time, break_minutes: w.break_minutes, paidHours: w.paidHours, note: w.note },
      }
    }),
    errors: [],
    notes: [...(wd.note ? [`평일: ${wd.note}`] : []), ...(we.note ? [`주말: ${we.note}`] : [])],
  }
}
