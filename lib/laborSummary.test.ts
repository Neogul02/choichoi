import { describe, it, expect } from 'vitest'
import { summarizeLabor } from './laborSummary'

const a = (staff_id: number, work_date: string, start = '10:00', end = '18:00', break_minutes: number | null = 60) =>
  ({ staff_id, work_date, start_time: start, end_time: end, break_minutes })

describe('summarizeLabor', () => {
  const staff = [
    { id: 1, name: '가나', hourly_rate: 12_500 },
    { id: 2, name: '다라', hourly_rate: null },
  ]
  it('유급 시간 × 시급, 시급 없는 사람은 따로', () => {
    const r = summarizeLabor([a(1, '2026-12-14'), a(1, '2026-12-15'), a(2, '2026-12-14')], staff, 1_000_000)
    expect(r.paidHours).toBe(21)
    expect(r.cost).toBe(14 * 12_500)
    expect(r.ratio).toBeCloseTo(0.175)
    expect(r.missingRate.map(m => m.name)).toEqual(['다라'])
  })
  it('한 주 15시간 이상만 주휴 후보 (주는 일~토)', () => {
    const days = ['2026-12-13', '2026-12-14', '2026-12-15'] // 일·월·화 → 21h
    const r = summarizeLabor([...days.map(d => a(1, d)), a(1, '2026-12-20')], staff, null)
    expect(r.weeklyOver15).toEqual([{ staffId: 1, name: '가나', weekStart: '2026-12-13', hours: 21 }])
    expect(r.ratio).toBeNull()
  })
  it('배정 시간이 비면 파트 시간·휴게로', () => {
    const r = summarizeLabor([{ staff_id: 1, work_date: '2026-12-14', start_time: null, end_time: null, break_minutes: null, shift: { start_time: '11:00', end_time: '17:00', break_minutes: 30 } }], staff, null)
    expect(r.paidHours).toBe(5.5)
  })
})
