import { describe, expect, it } from 'vitest'
import { daysUntilLabel, monthDayLabel, pickNextShift } from './nextShift'

const s = (work_date: string, start_time: string, end_time: string) => ({ work_date, start_time, end_time })

describe('pickNextShift', () => {
  const today = '2026-12-28'
  it('오늘 근무가 끝나기 전이면 오늘을 고른다', () => {
    const rows = [s('2026-12-29', '10:00', '20:00'), s(today, '10:00', '18:00')]
    expect(pickNextShift(rows, today, 17 * 60)?.work_date).toBe(today)
  })
  it('오늘 근무가 끝났으면 다음 근무로 넘어간다', () => {
    const rows = [s(today, '10:00', '18:00'), s('2026-12-29', '10:00', '20:00')]
    expect(pickNextShift(rows, today, 18 * 60)?.work_date).toBe('2026-12-29')
  })
  it('같은 날 두 파트면 안 끝난 이른 파트를 고른다', () => {
    const rows = [s(today, '15:00', '20:00'), s(today, '09:00', '14:00')]
    expect(pickNextShift(rows, today, 8 * 60)?.start_time).toBe('09:00')
    expect(pickNextShift(rows, today, 14 * 60)?.start_time).toBe('15:00')
  })
  it('자정을 넘기는 근무는 그날 밤에도 남아 있다', () => {
    expect(pickNextShift([s(today, '20:00', '02:00')], today, 23 * 60)).not.toBeNull()
  })
  it('지난 근무만 있으면 없음', () => {
    expect(pickNextShift([s('2026-12-27', '10:00', '20:00')], today, 0)).toBeNull()
  })
})

it('날짜 글자', () => {
  expect(daysUntilLabel('2026-12-28', '2026-12-28')).toBe('오늘')
  expect(daysUntilLabel('2026-12-29', '2026-12-28')).toBe('내일')
  expect(daysUntilLabel('2027-01-02', '2026-12-28')).toBe('5일 뒤')
  expect(monthDayLabel('2026-12-28')).toBe('12월 28일 (월)')
})
