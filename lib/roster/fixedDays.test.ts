import { describe, expect, it } from 'vitest'
import { pickDefaultKitchenShift, planFixedDays, type FixedDayStaff } from './fixedDays'

const shifts = [
  { id: 1, start_time: '07:00' }, { id: 2, start_time: '10:00' }, { id: 3, start_time: '10:00', active_from: '2027-01-05', active_to: '2027-01-31' },
]
const staff = (over: Partial<FixedDayStaff>): FixedDayStaff => ({ id: 1, name: '주방', status: 'confirmed', preferred_days: [1, 3], preferred_shift_ids: [], available_ranges: [], ...over })
const range = { from: '2026-12-01', to: '2027-01-06' }
const today = '2026-12-28' // 월요일

describe('planFixedDays', () => {
  it('오늘 이후 정해 둔 요일만 채운다', () => {
    expect(planFixedDays([staff({})], shifts, [], range, today)).toEqual([
      { work_date: '2026-12-28', staff_id: 1, shift_id: 2 },
      { work_date: '2026-12-30', staff_id: 1, shift_id: 2 },
      { work_date: '2027-01-04', staff_id: 1, shift_id: 2 },
      { work_date: '2027-01-06', staff_id: 1, shift_id: 2 },
    ])
  })
  it('그날 근무가 이미 있으면 파트가 달라도 건너뛴다', () => {
    const plan = planFixedDays([staff({})], shifts, [{ staff_id: 1, work_date: '2026-12-28' }], range, today)
    expect(plan.map(p => p.work_date)).toEqual(['2026-12-30', '2027-01-04', '2027-01-06'])
  })
  it('요일을 안 정했거나 퇴사·후보면 채우지 않는다', () => {
    expect(planFixedDays([staff({ preferred_days: [] }), staff({ id: 2, status: 'inactive' }), staff({ id: 3, status: 'candidate' })], shifts, [], range, today)).toEqual([])
  })
  it('선호 파트가 그날 운영 중이면 그 파트로, 일할 수 있는 기간 밖은 뺀다', () => {
    const plan = planFixedDays([staff({ preferred_shift_ids: [3], available_ranges: [{ from: '2027-01-01', to: '2027-01-31' }] })], shifts, [], range, today)
    expect(plan).toEqual([{ work_date: '2027-01-04', staff_id: 1, shift_id: 2 }, { work_date: '2027-01-06', staff_id: 1, shift_id: 3 }])
  })
})

it('10시 파트가 없으면 가장 이른 파트', () => {
  expect(pickDefaultKitchenShift([{ id: 5, start_time: '13:00' }, { id: 4, start_time: '08:00' }], today)?.id).toBe(4)
  expect(pickDefaultKitchenShift([], today)).toBeNull()
})
