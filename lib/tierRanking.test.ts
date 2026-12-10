import { describe, expect, it } from 'vitest'
import { buildTierRanking } from './tierRanking'

const staff = [
  { id: 1, name: '가', user_profile_id: 'u1', staff_role: 'kitchen' },
  { id: 2, name: '가', user_profile_id: 'u1', staff_role: 'cashier' },
  { id: 3, name: '나', user_profile_id: 'u2', staff_role: 'cashier' },
  { id: 4, name: '다', user_profile_id: null, staff_role: 'kitchen' },
]
const minutes = new Map([[1, 600], [2, 300], [3, 720], [4, 0]])

describe('buildTierRanking', () => {
  it('전체는 주방·캐셔를 한 사람으로 합산한다', () => {
    expect(buildTierRanking(staff, minutes, 'all')).toEqual([{ name: '가', userId: 'u1', hours: 15 }, { name: '나', userId: 'u2', hours: 12 }])
  })
  it('부문별은 그 부문 시간만', () => {
    expect(buildTierRanking(staff, minutes, 'kitchen')).toEqual([{ name: '가', userId: 'u1', hours: 10 }])
    expect(buildTierRanking(staff, minutes, 'cashier')).toEqual([{ name: '나', userId: 'u2', hours: 12 }, { name: '가', userId: 'u1', hours: 5 }])
  })
})
