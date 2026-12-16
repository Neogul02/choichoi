import { describe, it, expect } from 'vitest'
import { buildRosterImageModel } from './rosterImage'

const shifts = [
  { id: 1, start_time: '11:00', end_time: '17:00', weekend_start_time: '10:30', weekend_end_time: '16:30', name: '오전' },
  { id: 2, start_time: '16:30', end_time: '22:00', name: '오후' },
  { id: 3, start_time: '09:00', end_time: '10:00', name: '빈 파트' },
]
const dates = ['2026-12-17', '2026-12-18', '2026-12-25']

describe('근무표 이미지 모델', () => {
  const model = buildRosterImageModel({
    title: '홍대',
    dates,
    shifts,
    getAssigned: (d, id) => (id === 1 && d === '2026-12-18'
      ? [{ staff_id: 9, start_time: '10:30', end_time: '16:30', staff_profiles: { name: '가나' } }]
      : id === 2 && d === '2026-12-17'
        ? [{ staff_id: 8, start_time: '18:00', end_time: '22:00', staff_profiles: { name: '다라' } }]
        : []),
    getShiftOn: (d, s) => (d !== '2026-12-17' && 'weekend_start_time' in s ? { ...s, start_time: s.weekend_start_time!, end_time: s.weekend_end_time! } : s),
    getShiftLabel: s => s.name,
    getClosedLabel: d => (d === '2026-12-25' ? '휴무' : null),
    weekendCfg: { weekend_days: [0, 5, 6] },
  })
  it('헤더: 요일·주말·공휴일·휴무', () => {
    expect(model.subtitle).toBe('12/17 ~ 12/25 근무표')
    expect(model.columns.map(c => [c.label, c.weekend, c.holiday, c.closed])).toEqual([
      ['12/17 (목)', false, false, null],
      ['12/18 (금)', true, false, null],
      ['12/25 (금)', true, true, '휴무'],
    ])
  })
  it('배정 없는 파트 줄은 빼고, 그날 시간과 다른 배정만 시간 표시', () => {
    expect(model.rows.map(r => r.label)).toEqual(['오전', '오후'])
    expect(model.rows[0].cells[1]).toEqual({ time: '10:30~16:30', names: [{ name: '가나' }] })
    expect(model.rows[1].cells[0]).toEqual({ time: '16:30~22:00', names: [{ name: '다라', time: '18:00~22:00' }] })
  })
})
