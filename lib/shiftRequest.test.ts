import { describe, expect, it } from 'vitest'
import { isMissingTable, sameShift, shiftRequestProblem, shiftRequestSummary } from './shiftRequest'

const base = { workDate: '2026-12-30', today: '2026-12-28', startTime: '10:00', endTime: '16:00' }

describe('shiftRequestProblem', () => {
  it('내일 이후 근무 빼기는 된다', () => expect(shiftRequestProblem({ ...base, kind: 'off' })).toBeNull())
  it('오늘·지난 근무는 안 된다', () => {
    expect(shiftRequestProblem({ ...base, kind: 'off', workDate: '2026-12-28' })).toMatch('직접 연락')
    expect(shiftRequestProblem({ ...base, kind: 'off', workDate: '2026-12-27' })).toMatch('직접 연락')
  })
  it('시간 변경은 지금과 다른 시간이어야 한다', () => {
    expect(shiftRequestProblem({ ...base, kind: 'time' })).toMatch('골라')
    expect(shiftRequestProblem({ ...base, kind: 'time', wantStart: '10:00', wantEnd: '16:00' })).toMatch('지금 근무')
    expect(shiftRequestProblem({ ...base, kind: 'time', wantStart: '12:00', wantEnd: '12:00' })).toMatch('같아요')
    expect(shiftRequestProblem({ ...base, kind: 'time', wantStart: '12:00', wantEnd: '18:00' })).toBeNull()
  })
})

it('요청 뒤 근무표가 바뀌었는지 본다', () => {
  const req = { staff_id: 1, work_date: '2026-12-30', start_time: '10:00', end_time: '16:00' }
  expect(sameShift(req, { ...req, start_time: '10:00:00' })).toBe(true)
  expect(sameShift(req, { ...req, end_time: '18:00' })).toBe(false)
  expect(sameShift(req, { ...req, staff_id: 2 })).toBe(false)
})

it('요약과 표 없음 판정', () => {
  const r = { start_time: '10:00', end_time: '16:00', want_start: '12:00', want_end: '18:00' }
  expect(shiftRequestSummary({ ...r, kind: 'time' })).toBe('10:00~16:00 → 12:00~18:00')
  expect(shiftRequestSummary({ ...r, kind: 'off' })).toBe('10:00~16:00 근무 빼기')
  expect(isMissingTable({ code: 'PGRST205' })).toBe(true)
  expect(isMissingTable({ code: '23505' })).toBe(false)
  expect(isMissingTable(null)).toBe(false)
})
