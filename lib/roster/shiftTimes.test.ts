import { describe, it, expect } from 'vitest'
import { materializeFromShift, shiftTimesOn } from './query-helpers'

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
