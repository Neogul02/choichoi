import { describe, it, expect } from 'vitest'
import { customFlags, materializeFromShift, shiftTimesOn } from './query-helpers'

const base = { start_time: '11:00', end_time: '17:00', break_minutes: 30 }
const withWeekend = { ...base, weekend_start_time: '10:30', weekend_end_time: '16:30', weekend_break_minutes: null }

describe('파트 주말 시간', () => {
  it('주말 시간이 없으면 주말도 평일 값', () => {
    expect(shiftTimesOn(base, true)).toEqual(base)
  })
  it('주말이면 주말 시간, 주말 휴게가 비면 평일 휴게', () => {
    expect(shiftTimesOn(withWeekend, true)).toEqual({ start_time: '10:30', end_time: '16:30', break_minutes: 30 })
    expect(shiftTimesOn(withWeekend, false)).toEqual(base)
  })
  it('배정 확정값도 주말을 따른다 (휴게 0은 기본 1시간)', () => {
    expect(materializeFromShift({ ...withWeekend, weekend_break_minutes: 0 }, true)).toEqual({ start_time: '10:30', end_time: '16:30', break_minutes: 60 })
    expect(materializeFromShift(withWeekend)).toEqual({ start_time: '11:00', end_time: '17:00', break_minutes: 30 })
  })
})

describe('수정한 근무 표시', () => {
  it('배정할 때 복사된 파트 기본값(평일·주말)은 수정으로 보지 않는다', () => {
    expect(customFlags('11:00:00', '17:00:00', 30, withWeekend)).toEqual({ isCustomTime: false, isCustomBreak: false })
    expect(customFlags('10:30:00', '16:30:00', 30, withWeekend)).toEqual({ isCustomTime: false, isCustomBreak: false })
    expect(customFlags('11:00', '17:00', 60, { ...base, break_minutes: 0 }).isCustomBreak).toBe(false)
  })
  it('시간이나 휴게를 바꾼 날만 표시한다', () => {
    expect(customFlags('12:00', '17:00', 30, withWeekend)).toEqual({ isCustomTime: true, isCustomBreak: false })
    expect(customFlags('11:00', '17:00', 0, base)).toEqual({ isCustomTime: false, isCustomBreak: true })
  })
  it('파트가 지워진 근무는 비교할 기본값이 없다', () => {
    expect(customFlags('11:00', '17:00', 30, null)).toEqual({ isCustomTime: false, isCustomBreak: false })
  })
})
