import { describe, it, expect } from 'vitest'
import { legalBreak, suggestShifts, suggestWeekShifts } from './shiftSuggest'

const pick = (r: ReturnType<typeof suggestShifts>) =>
  r.shifts.map(s => `${s.name} ${s.start_time}~${s.end_time} 휴게${s.break_minutes} ${s.paidHours}h${s.defaultChecked ? ' ✓' : ''}`)

describe('legalBreak', () => {
  it('4시간·8시간 경계', () => {
    expect(legalBreak(240)).toBe(0)
    expect(legalBreak(241)).toBe(30)
    expect(legalBreak(509)).toBe(30)
    expect(legalBreak(510)).toBe(60)
  })
})

describe('suggestShifts', () => {
  it('10:30~20:00 → 오전·오후·풀타임', () => {
    expect(pick(suggestShifts({ open: '10:30', close: '20:00' }))).toEqual([
      '오전 10:30~15:30 휴게30 4.5h ✓',
      '오후 15:00~20:00 휴게30 4.5h ✓',
      '풀타임 10:30~20:00 휴게60 8.5h',
    ])
    expect(suggestShifts({ open: '10:30', close: '20:00' }).shifts[2].note).toContain('초과')
  })
  it('겹침 0이면 같은 시각에 교대', () => {
    const r = suggestShifts({ open: '10:00', close: '20:00', overlapMin: 0 })
    expect(r.shifts[0].end_time).toBe('15:00')
    expect(r.shifts[1].start_time).toBe('15:00')
  })
  it('긴 영업은 세 파트', () => {
    const r = suggestShifts({ open: '06:00', close: '24:00' })
    expect(r.shifts.map(s => s.name)).toEqual(['오전', '미들', '오후', '풀타임'])
    expect(r.shifts.slice(0, 3).every(s => s.paidHours <= 8)).toBe(true)
    expect(r.shifts[2].end_time).toBe('24:00')
  })
  it('짧은 영업은 풀타임만', () => {
    const r = suggestShifts({ open: '10:00', close: '16:00' })
    expect(r.shifts.map(s => s.name)).toEqual(['풀타임'])
    expect(r.shifts[0].defaultChecked).toBe(true)
    expect(r.note).toBeTruthy()
  })
  it('자정을 넘기는 영업', () => {
    const r = suggestShifts({ open: '18:00', close: '04:00' })
    expect(pick(r)).toEqual([
      '오전 18:00~23:30 휴게30 5h ✓',
      '오후 23:00~04:00 휴게30 4.5h ✓',
      '풀타임 18:00~04:00 휴게60 9h',
    ])
  })
  it('잘못된 입력', () => {
    expect(suggestShifts({ open: '10:00', close: '10:00' }).error).toBeTruthy()
    expect(suggestShifts({ open: '10:00', close: '10:30' }).error).toBeTruthy()
  })
})

describe('suggestWeekShifts', () => {
  it('평일·주말 시간이 같으면 공통 파트 한 벌', () => {
    const r = suggestWeekShifts({ weekday: { open: '10:30', close: '20:00' }, weekend: { open: '10:30', close: '20:00' }, weekdayRequired: 1, weekendRequired: 2 })
    expect(r.shifts.map(s => `${s.name} ${s.weekday_required}/${s.weekend_required}`)).toEqual(['오전 1/2', '오후 1/2', '풀타임 1/2'])
  })
  it('다르면 한 벌에 주말 시간 (홍대: 평일 11:00, 주말 10:30 오픈 · 22시 폐점)', () => {
    const r = suggestWeekShifts({ weekday: { open: '11:00', close: '22:00' }, weekend: { open: '10:30', close: '22:00' }, weekdayRequired: 1, weekendRequired: 2 })
    expect(r.shifts.map(s => `${s.name} ${s.start_time}~${s.end_time} / ${s.weekend?.start_time}~${s.weekend?.end_time} ${s.weekday_required}/${s.weekend_required}`)).toEqual([
      '오전 11:00~17:00 / 10:30~16:30 1/2',
      '오후 16:30~22:00 / 16:00~22:00 1/2',
      '풀타임 11:00~22:00 / 10:30~22:00 1/2',
    ])
  })
  it('나눔 개수가 다르면 많은 쪽에 맞춘다', () => {
    const r = suggestWeekShifts({ weekday: { open: '10:00', close: '16:00' }, weekend: { open: '10:00', close: '20:00' }, weekdayRequired: 1, weekendRequired: 1 })
    expect(r.shifts.map(s => s.name)).toEqual(['오전', '오후', '풀타임'])
    expect(r.shifts[0].weekend?.end_time).toBe('15:30')
  })
})
